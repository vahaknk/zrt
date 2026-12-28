"""Nightly encrypted backup of Zartsants: the Directus database and every file in the bucket.

Everything is encrypted here with the public key AGE_RECIPIENT before it leaves; the Hetzner server never
has the private key. A file's name there is a hash, so names stay private too. Only new files are sent.
Other side: receive-zartsants.py. See README.md.
"""
import concurrent.futures as F, hashlib, io, json, os, subprocess, sys, tarfile, tempfile
E = os.environ; os.umask(0o077)
W = tempfile.mkdtemp(); KEY, HOSTS = f'{W}/k', f'{W}/h'
def stop(m): print('FAILED:', m); sys.exit(1)
def run(cmd, **k):
    r = subprocess.run(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE, **k)
    if r.returncode:
        err = r.stderr.decode(errors='replace')
        for s in ('BACKUP_DB_URL', 'DB_PASSWORD', 'S3_SECRET', 'S3_KEY'):
            if E.get(s): err = err.replace(E[s], '…')
        stop(f'{cmd[0]}: {err[-400:]}')
    return r.stdout
open(KEY, 'w').write(E['SSH_KEY'].replace('\\n', '\n').strip() + '\n'); open(HOSTS, 'w').write(E['SSH_KNOWN_HOSTS'].strip() + '\n')
SSH = ['ssh', '-i', KEY, '-o', f'UserKnownHostsFile={HOSTS}', '-o', 'StrictHostKeyChecking=yes', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=30', '-o', 'ServerAliveInterval=30', E['SSH_TARGET']]
def lock(src, dst): run(['age', '-r', E['AGE_RECIPIENT'], '-o', dst, src])

# --- database
env = {**E}
for a, b in (('PGHOST', 'DB_HOST'), ('PGPORT', 'DB_PORT'), ('PGDATABASE', 'DB_DATABASE'), ('PGUSER', 'DB_USER'), ('PGPASSWORD', 'DB_PASSWORD')):
    if E.get(b): env[a] = E[b]
url = E.get('BACKUP_DB_URL')
if not url and not E.get('DB_HOST'): stop('no database address')
run(['pg_dump', '-Fc', '--no-owner', '-f', f'{W}/db'] + (['-d', url] if url else []), env=env)
tables = run(['pg_restore', '-l', f'{W}/db']).decode().count(' TABLE DATA ')
if tables < 40: stop(f'only {tables} tables in the dump')
print(f'database: {os.path.getsize(W + "/db") / 1e6:.1f} MB, {tables} tables')
lock(f'{W}/db', f'{W}/db.age'); os.remove(f'{W}/db')

# --- files
R = {**E, 'RCLONE_CONFIG_B_TYPE': 's3', 'RCLONE_CONFIG_B_PROVIDER': 'Other', 'RCLONE_CONFIG_B_ENDPOINT': E['S3_ENDPOINT'], 'RCLONE_CONFIG_B_REGION': E.get('S3_REGION', 'auto'),
     'RCLONE_CONFIG_B_ACCESS_KEY_ID': E['S3_KEY'], 'RCLONE_CONFIG_B_SECRET_ACCESS_KEY': E['S3_SECRET'], 'RCLONE_CONFIG': '/dev/null', 'RCLONE_S3_NO_CHECK_BUCKET': 'true'}
B = 'b:' + E['S3_BUCKET']
L = json.loads(run(['rclone', 'lsjson', '-R', '--files-only', '--use-server-modtime', B], env=R))
if not L: stop('the bucket is empty')
index = {hashlib.sha256(f"{o['Path']}|{o['Size']}|{o['ModTime']}".encode()).hexdigest(): o for o in L}
have = set(run(SSH + ['have']).decode().split())
new = [h for h in index if h not in have]
print(f'files: {len(index)}, {sum(o["Size"] for o in L) / 1e6:.0f} MB; new: {len(new)}, {sum(index[h]["Size"] for h in new) / 1e6:.0f} MB')
def fetch(group):
    """Download a group of files together, check their sizes and encrypt them."""
    open(f'{W}/list', 'w').write('\n'.join(index[h]['Path'] for h in group) + '\n')
    run(['rclone', 'copy', '--files-from-raw', f'{W}/list', '--no-traverse', '--transfers', '12', B, f'{W}/in'], env=R)
    def one(h):
        p = f"{W}/in/{index[h]['Path']}"
        if not os.path.exists(p) or os.path.getsize(p) != index[h]['Size']: stop('a file is missing or came with a wrong size')
        lock(p, f'{W}/{h}.age'); os.remove(p); return h
    with F.ThreadPoolExecutor(4) as x: return list(x.map(one, group))
def groups(names):   # at most 150 files or about 200 MB, so the disk here never fills up
    g, size = [], 0
    for h in names:
        if g and (len(g) == 150 or size + index[h]['Size'] > 2e8): yield g; g, size = [], 0
        g.append(h); size += index[h]['Size']
    if g: yield g
open(f'{W}/index', 'w').write(json.dumps({h: {'path': o['Path'], 'size': o['Size'], 'modified': o['ModTime']} for h, o in index.items()}, ensure_ascii=False))
lock(f'{W}/index', f'{W}/index.age')

# --- send
p = subprocess.Popen(SSH + ['put'], stdin=subprocess.PIPE, stdout=subprocess.PIPE)
try:
    with tarfile.open(fileobj=p.stdin, mode='w|') as t:
        def text(name, s): i = tarfile.TarInfo(name); i.size = len(s); t.addfile(i, io.BytesIO(s))
        t.add(f'{W}/db.age', 'db.age'); t.add(f'{W}/index.age', 'index.age'); text('names', '\n'.join(index).encode())
        for g in groups(new):
            for h in fetch(g): t.add(f'{W}/{h}.age', f'blobs/{h}'); os.remove(f'{W}/{h}.age')
        text('end', b'end')
    p.stdin.close()
except BrokenPipeError: pass
out = p.stdout.read().decode().strip(); code = p.wait(); print('server:', out)
if code or not out.endswith('ok'): stop('the server did not accept the backup')
print('done')
