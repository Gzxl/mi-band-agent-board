"""Export only recent project labels and named threads. No prompt or transcript reads."""
import json
from contextlib import closing
import os
from pathlib import Path
import re
import sqlite3
import tempfile
import time

def text(value, limit=48):
    if not isinstance(value, str):
        return ''
    value = ' '.join(value.split())
    if re.search(r'[/\\]|@|(?:sk-|ghp_|github_pat_|Bearer\s+)\S{8,}|[0-9a-fA-F]{24,}', value):
        return ''
    return value[:limit]


def project_for(cwd, roots):
    path = (cwd or '').rstrip('/')
    matches = [(len(root), name) for root, name in roots
               if root and (root == path or path.startswith(root + '/'))]
    if not matches:
        return ''
    length = max(size for size, _ in matches)
    choices = {n for size, n in matches if size == length}
    return next(iter(choices)) if len(choices) == 1 else ''


def readonly(file):
    # A read-only WAL database may lack sidecar files after a clean shutdown.
    uri = file.as_uri() + '?mode=ro'
    try:
        conn = sqlite3.connect(uri, uri=True, timeout=2)
        try:
            conn.execute('PRAGMA schema_version')
            return conn
        except sqlite3.Error:
            conn.close()
            raise
    except sqlite3.OperationalError:
        if Path(str(file) + '-wal').exists():
            raise
        return sqlite3.connect(uri + '&immutable=1', uri=True, timeout=2)


def antigravity(file, hub, cutoff):
    if not file.is_file() or not (hub/'state.json').is_file():
        return {}
    state = json.loads((hub/'state.json').read_bytes())
    rows = {}
    with closing(readonly(file)) as db:
        for key, item in state.get('sessions', {}).items():
            if not key.startswith('antigravity:') or item.get('lastTs', 0) < cutoff:
                continue
            match = db.execute('SELECT title FROM conversation_summaries WHERE conversation_id=?',
                               (key.split(':', 1)[1],)).fetchone()
            if match and text(match[0]):
                rows[key] = {'title': text(match[0])}
    return rows


def collect(codex, cutoff):
    # Only the name field and session index are display metadata. In some
    # versions threads.title contains the first user message instead.
    databases = [(int(m[1]), f) for f in codex.glob('state_*.sqlite')
                 if (m := re.fullmatch(r'state_(\d+)\.sqlite', f.name))]
    index = codex / 'session_index.jsonl'
    indexed = {}
    if index.exists():
        with index.open('rb') as handle:
            for line in handle:
                try:
                    item = json.loads(line)
                    indexed[item['id']] = text(item.get('thread_name'))
                except (ValueError, KeyError, TypeError):
                    continue
    if not databases:
        # Export only IDs with recent activity, including reopened old sessions.
        if not index.exists():
            raise FileNotFoundError('Codex metadata unavailable')
        rows = {}
        for file in (codex / 'sessions').glob('*/*/*/rollout-*.jsonl'):
            sid = file.stem[-36:]
            if indexed.get(sid) and file.stat().st_mtime >= cutoff:
                rows['codex:' + sid] = {'title': indexed[sid]}
        return rows
    db = readonly(max(databases)[1])
    try:
        db.execute('PRAGMA query_only = ON')
        roots, projects = [], {}
        tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        if {'projects', 'project_roots'} <= tables:
            projects = {i: text(n, 32) for i, n in db.execute('SELECT id,name FROM projects')}
            roots = [(base.rstrip('/'), projects[i]) for i, base in
                     db.execute('SELECT project_id,path FROM project_roots')
                     if base and projects.get(i)]
        columns = {r[1] for r in db.execute('PRAGMA table_info(threads)')}
        fields = ['id', 'cwd', 'project_id', 'name', 'git_origin_url']
        names = ','.join(k if k in columns else 'NULL' for k in fields)
        sql = 'SELECT ' + names + ' FROM threads WHERE updated_at >= ?'
        if 'archived' in columns:
            sql += ' AND archived=0'
        rows = {}
        for sid, cwd, pid, name, origin in db.execute(sql, (cutoff,)):
            project = projects.get(pid) or project_for(cwd, roots)
            repo = re.split(r'[:/]', (origin or '').rstrip('/'))[-1].removesuffix('.git')
            repo = text(repo, 32) if re.fullmatch(r'[\w.-]+', repo) else ''
            title = text(name) or indexed.get(sid, '')
            item = dict(project=project, repo=repo, title=title)
            rows['codex:' + sid] = {k: v for k, v in item.items() if v}
        return rows
    finally:
        db.close()


def sync(codex, hub):
    cutoff = int(time.time()) - 86400
    rows = {}
    ag = codex.parent/'.gemini/antigravity/conversation_summaries.db'
    for source, get in [('Codex', lambda: collect(codex, cutoff)),
                        ('Antigravity', lambda: antigravity(ag, hub, cutoff))]:
        try:
            rows.update(get())
        except (OSError, ValueError, sqlite3.Error, TypeError, AttributeError):
            print(source + ' labels unavailable, using folder names')
    dest = hub / 'board-labels.json'
    hub.mkdir(parents=True, exist_ok=True, mode=0o700)
    raw = json.dumps(rows, ensure_ascii=False, sort_keys=True).encode('utf-8')
    if dest.exists() and dest.read_bytes() == raw:
        return
    with tempfile.NamedTemporaryFile(dir=hub, delete=False) as f:
        f.write(raw)
    os.replace(f.name, dest)


if __name__ == '__main__':
    home = Path.home()
    sync(home / '.codex', home / '.agent-hub')
