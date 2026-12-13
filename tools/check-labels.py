"""Synthetic local Codex schema. Never access the real profile in these tests."""
import json
from pathlib import Path
import runpy
import sqlite3
import tempfile
import time

sync = runpy.run_path('hub/sync-labels.py')['sync']
with tempfile.TemporaryDirectory() as tmp:
    base = Path(tmp)
    target = base / 'hub'
    codex = base/'.codex'
    codex.mkdir()
    output = target / 'board-labels.json'
    db = sqlite3.connect(codex / 'state_5.sqlite')
    db.executescript("""
        CREATE TABLE projects(id TEXT,name TEXT);
        CREATE TABLE project_roots(project_id TEXT,path TEXT);
        CREATE TABLE threads(id TEXT, project_id TEXT,cwd TEXT, updated_at INTEGER, archived INTEGER,
          name TEXT, title TEXT DEFAULT 'PRIVATE_PROMPT', git_origin_url TEXT);
        INSERT INTO projects VALUES ('a','Parent'), ('b','手环');
        INSERT INTO project_roots VALUES ('a','/work'),('b','/work/child');
    """)
    now = int(time.time())
    for sid, pid, cwd, age, archived, name in [
            ('01', None, '/work/child/subdir', 0, 0, 'Agent 看板'),
            ('02', 'b', '/work/else', 0, 0, None),
            ('03', None, '/workplace/foo', 0, 0, '/private/secret'),
            ('04', None, '/work/child', 86410, 0, 'stale'),
            ('05', None, '/work/child', 0, 1, 'archived')]:
        db.execute('INSERT INTO threads(id,project_id,cwd,updated_at,archived,name,git_origin_url) VALUES(?,?,?,?,?,?,?)',
                   (sid,pid,cwd,now-age,archived,name,'https://user:pass@example.org/team/demo.git'))
    db.commit()
    (codex/'session_index.jsonl').write_text('{"id":"02","thread_name":"Index Name"}\n{')
    sync(base/'.codex', target)
    rows = json.loads(output.read_bytes())
    assert rows == {
        'codex:01': {'project':'手环','title':'Agent 看板','repo':'demo'},
        'codex:02': {'project':'手环','title':'Index Name','repo':'demo'},
        'codex:03': {'repo':'demo'}
    }, rows
    assert output.stat().st_mode & 0o077 == 0
    db.execute("UPDATE projects SET name='Renamed' WHERE id='b'")
    db.commit()
    sync(base/'.codex', target)
    assert json.loads(output.read_bytes())['codex:01']['project']=='Renamed'
    db.close()
    ag = base/'.gemini/antigravity'
    ag.mkdir(parents=True)
    with sqlite3.connect(ag/'conversation_summaries.db') as c:
        c.executescript('''
            CREATE TABLE conversation_summaries(conversation_id TEXT,title TEXT,preview TEXT);
            INSERT INTO conversation_summaries VALUES ('a','Design','NOT_ALLOWED'),('b','Hidden','secret');
        ''')
    (target/'state.json').write_text(json.dumps({'sessions':{'antigravity:a':{'lastTs':now}}}))
    sync(codex, target)
    assert json.loads(output.read_bytes())['antigravity:a']=={'title':'Design'}
    assert 'antigravity:b' not in output.read_text()
print('OK: metadata priority, nested roots, index fallback, redaction, expiry and renames')
