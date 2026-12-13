"""Extract only time, event type, anonymous turn number and file index for an in-memory replay."""
import json
from pathlib import Path

for index,path in enumerate(sorted((Path.home()/'.codex/sessions').rglob('*.jsonl'))):
    with path.open('rb') as f:
        head=json.loads(f.readline())['payload']
        if isinstance(head.get('source'),dict) and 'subagent' in head['source']:
            continue
        turns={}
        for line in f:
            if b'"event_msg"' not in line[:140] or not any(t in line[:200] for t in
                (b'task_started',b'task_complete',b'turn_aborted',b'turn_failed',b'approval_request',b'request_user_input')):
                continue
            try:
                row=json.loads(line)
                p=row['payload']
                kind=p['type']
                if row['type']!='event_msg' or kind not in ('task_started','task_complete','turn_aborted',
                    'turn_failed','exec_approval_request','apply_patch_approval_request','request_user_input'):
                    continue
                tid=turns.setdefault(p.get('turn_id'),len(turns)+1)
                print(json.dumps([row['timestamp'],index,tid,kind]))
            except (ValueError, KeyError,TypeError):
                continue
