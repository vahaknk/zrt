"""Opens one downloaded backup in /c with the private key /k. See README.md."""
import json, os, subprocess
os.umask(0o077); C, R = '/c', '/c/restored'; os.makedirs(R + '/files', exist_ok=True)
def unlock(src, dst): subprocess.run(['age', '-d', '-i', '/k', '-o', dst, src], check=True)
unlock(C + '/db.age', R + '/db'); unlock(C + '/index.age', R + '/index.json')
index = json.load(open(R + '/index.json')); done = missing = 0
for h, o in index.items():
    if not os.path.exists(f'{C}/blobs/{h}'): missing += 1; continue
    p = os.path.normpath(f"{R}/files/{o['path']}"); assert p.startswith(R + '/files/')
    os.makedirs(os.path.dirname(p), exist_ok=True); unlock(f'{C}/blobs/{h}', p)
    assert os.path.getsize(p) == o['size'], o['path']; done += 1
print(f'{done} files opened, {missing} not in this copy, {len(index)} in the list')
