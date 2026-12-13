"""Explicit opt-in per-user macOS label refresh. No background network traffic."""
import argparse
import os
from pathlib import Path
import plistlib
import subprocess
import sys
import tempfile

parser = argparse.ArgumentParser()
parser.add_argument('action', choices=['install', 'remove'])
args = parser.parse_args()
name = 'local.mi-band-agent-board.labels'
home = Path.home()
folder = home / 'Library/Application Support/mi-band-agent-board'
script = folder / 'sync-labels.py'
plist = home / 'Library/LaunchAgents' / (name + '.plist')
domain = f'gui/{os.getuid()}'
target = domain + '/' + name

def active():
    return subprocess.run(['launchctl','print',target], stdout=subprocess.DEVNULL,
                          stderr=subprocess.DEVNULL).returncode == 0

def unload():
    if active():
        subprocess.run(['launchctl','bootout',target], check=True)


if sys.platform != 'darwin':
    parser.error('macOS required')
if args.action == 'install':
    source = Path(__file__).with_name('sync-labels.py')
    subprocess.run([sys.executable, str(source)],check=True)
    folder.mkdir(parents=True, exist_ok=True, mode=0o700)
    plist.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=folder, delete=False) as f:
        f.write(source.read_bytes())
    os.replace(f.name, script)
    config = dict(Label=name, ProgramArguments=[sys.executable, str(script)],
                  StartInterval=30, RunAtLoad=True, ProcessType='Background')
    unload()
    with tempfile.NamedTemporaryFile(dir=plist.parent, delete=False) as f:
        plistlib.dump(config, f)
    os.replace(f.name, plist)
    subprocess.run(['launchctl','bootstrap',domain,str(plist)],check=True)
    print('Enabled', name)
else:
    unload()
    plist.unlink(missing_ok=True)
    script.unlink(missing_ok=True)
    print('Disabled', name)
