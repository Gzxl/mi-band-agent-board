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
digest = hashlib.sha256(target.read_bytes()).hexdigest()
(out / 'SHA256SUMS').write_text(f'{digest}  {target.name}\n')
print(target.name, len(files), 'files', digest)
