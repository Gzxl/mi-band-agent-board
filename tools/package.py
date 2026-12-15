"""Build the wristkit folder ZIP without any local runtime directories."""
import hashlib
import json
from pathlib import Path
from zipfile import ZipFile, ZipInfo, ZIP_DEFLATED
import re

root = Path(__file__).resolve().parents[1]
app = root / 'agent-board'
version = json.loads((app / 'manifest.json').read_text())['version']
if not re.fullmatch(r'\d+\.\d+\.\d+', version):
    raise ValueError('Invalid version')
out = root / 'dist'
out.mkdir(exist_ok=True)
files = [app / name for name in ('manifest.json', 'core.js', 'server.js', 'index.ux')]
for kind in ('clock', 'detail', 'status'):
    parts = list((app / 'assets' / kind).glob('*.png'))
    if not parts:
        raise ValueError(kind)
    files.extend(parts)
target = out / f'agent-board-v{version}.zip'
with ZipFile(target, 'w') as archive:
    for file in sorted(files):
        if file.resolve() != file or not file.is_file():
            raise ValueError(file)
        entry = ZipInfo(file.relative_to(root).as_posix())
        entry.external_attr = 0o100644 << 16
        archive.writestr(entry, file.read_bytes(), compress_type=ZIP_DEFLATED, compresslevel=9)
helper = out / f'agent-board-labels-v{version}.zip'
with ZipFile(helper, 'w') as archive:
    for name in ['hub/sync-labels.py', 'hub/label-service.py', 'docs/labels.md', 'docs/hooks.md']:
        entry = ZipInfo(name)
        entry.external_attr = 0o100644 << 16
        archive.writestr(entry, (root / name).read_bytes(), compress_type=ZIP_DEFLATED, compresslevel=9)
companion = out / f'agent-board-agy-v{version}.zip'
with ZipFile(companion, 'w') as archive:
    names = ['hub/agy-usage.mjs', 'hub/check-cloud.mjs', 'hub/cloud-feed.mjs', 'hub/cloud-native.mjs',
             'hub/config.mjs', 'hub/emit.mjs', 'agent-board/core.js', 'package.json',
             'docs/antigravity.md', 'docs/hooks.md']
    names += ['hub/cloud-extension/' + n for n in ('manifest.json', 'observe.js', 'rows.js', 'worker.js')]
    for name in sorted(names):
        entry = ZipInfo(name)
        entry.external_attr = 0o100644 << 16
        archive.writestr(entry, (root / name).read_bytes(), compress_type=ZIP_DEFLATED, compresslevel=9)
with (out / 'SHA256SUMS').open('w') as sums:
    for artifact in (target, helper, companion):
        digest = hashlib.sha256(artifact.read_bytes()).hexdigest()
        sums.write(f'{digest}  {artifact.name}\n')
        print(artifact.name, digest)
