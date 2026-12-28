#!/usr/bin/env python3
"""Forced command of the "zartsants-backup@railway" key, on the Hetzner server. That key can only do this:
  have  print the names (hashes) of the files already here
  put   take one night's backup as a tar on stdin, check it, file it, delete what is too old
Everything arrives encrypted; the private key is not on this server. `check` (from cron) mails if a night is missing.
"""
import datetime, fcntl, os, re, shutil, subprocess, sys, tarfile, tempfile
os.umask(0o077)
BASE = os.environ.get('ZBASE', '/opt/stacks/backups/zartsants'); BLOBS = f'{BASE}/blobs'
KEEP_DAILY, KEEP_WEEKLY, MIN_FREE = 14, 8, 8e9
NOW = datetime.datetime.now(datetime.timezone.utc); TODAY = NOW.strftime('%F')
for d in ('daily', 'weekly', 'blobs'): os.makedirs(f'{BASE}/{d}', exist_ok=True)
def log(m): open(f'{BASE}/backup.log', 'a').write(f'{NOW:%F %T} {m}\n')
def stop(m): log('FAILED: ' + m); print(m); sys.exit(1)
HASH = re.compile(r'[0-9a-f]{64}\Z')

def put():
    lock = open(f'{BASE}/.lock', 'w')
    try: fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
    except OSError: stop('another backup is running')
    for d in os.listdir(BASE):
        if d.startswith('incoming.'): shutil.rmtree(f'{BASE}/{d}')
    tmp = tempfile.mkdtemp(prefix='incoming.', dir=BASE); os.mkdir(f'{tmp}/blobs'); seen = set()
    try:
        with tarfile.open(fileobj=sys.stdin.buffer, mode='r|') as t:
            for m in t:
                ok = m.name in ('db.age', 'index.age', 'names', 'end') or (m.name.startswith('blobs/') and HASH.match(m.name[6:]))
                if not m.isreg() or not ok or m.name in seen: stop('unexpected content')
                if shutil.disk_usage(BASE).free - m.size < MIN_FREE: stop('not enough free disk space')
                seen.add(m.name)
                with t.extractfile(m) as s, open(f'{tmp}/{m.name}', 'wb') as f: shutil.copyfileobj(s, f, 1 << 20)
        if not {'db.age', 'index.age', 'names', 'end'} <= seen: stop('the backup is cut off')
        for f in ['db.age', 'index.age'] + [n for n in seen if n.startswith('blobs/')]:
            if open(f'{tmp}/{f}', 'rb').read(21) != b'age-encryption.org/v1': stop('something is not encrypted')
        names = open(f'{tmp}/names').read().split()
        if not names or not all(HASH.match(n) for n in names): stop('bad list of files')
        missing = [n for n in names if f'blobs/{n}' not in seen and not os.path.exists(f'{BLOBS}/{n}')]
        if missing: stop(f'{len(missing)} files are missing')
        for n in os.listdir(f'{tmp}/blobs'): os.replace(f'{tmp}/blobs/{n}', f'{BLOBS}/{n}')
        def store(kind):
            d = f'{BASE}/{kind}/{TODAY}'; shutil.rmtree(d, ignore_errors=True); os.mkdir(d)
            for f in ('db.age', 'index.age', 'names'): os.link(f'{tmp}/{f}', f'{d}/{f}')
        store('daily')
        if NOW.isoweekday() == 7: store('weekly')
    except tarfile.TarError: stop('the backup is cut off')
    finally: shutil.rmtree(tmp, ignore_errors=True)
    # rotate, then delete the files that no kept day needs any more
    for kind, keep in (('daily', KEEP_DAILY), ('weekly', KEEP_WEEKLY)):
        for d in sorted(os.listdir(f'{BASE}/{kind}'))[:-keep]: shutil.rmtree(f'{BASE}/{kind}/{d}')
    used = {n for k in ('daily', 'weekly') for d in os.listdir(f'{BASE}/{k}') for n in open(f'{BASE}/{k}/{d}/names').read().split()}
    old = [n for n in os.listdir(BLOBS) if n not in used]
    for n in old: os.remove(f'{BLOBS}/{n}')
    open(f'{BASE}/last-success', 'w').write(TODAY + '\n')
    log(f'ok: {len(names)} files, {len(seen) - 4} new, {len(old)} old ones deleted'); print('ok')

def check():
    last = open(f'{BASE}/last-success').read().strip() if os.path.exists(f'{BASE}/last-success') else 'yok'
    if last == TODAY: return
    log('no backup tonight, mailing')
    to = re.search(r'^ALERT_TO=(.*)$', open('/opt/stacks/backups/.env').read(), re.M)
    php = '''$to = getenv("ALERT_TO"); $body = stream_get_contents(STDIN);
      \\Drupal::service("plugin.manager.mail")->mail("system", "action_send_email", $to, "tr",
      ["context" => ["subject" => "[Yedekleme] Zartsants yedeği başarısız", "message" => $body]]);'''
    r = subprocess.run(['docker', 'exec', '-i', '-e', 'ALERT_TO', '-w', '/var/www/html', 'yesayan-php', 'vendor/bin/drush', 'php:eval', php],
        input=f'Zartsants yedeği bu gece gelmedi ({TODAY}).\n\nSon başarılı yedek: {last}\nGünlük: {BASE}/backup.log (yesayan@188.34.192.229) ve Railway, "backup" servisi.'.encode(),
        env={**os.environ, 'ALERT_TO': to[1].strip('"\' ') if to else ''}, capture_output=True)
    if r.returncode: log('alert mail could not be sent')

what = sys.argv[1] if len(sys.argv) > 1 else os.environ.get('SSH_ORIGINAL_COMMAND', '')
if what == 'have': print('\n'.join(n for n in os.listdir(BLOBS) if HASH.match(n)))
elif what == 'put': put()
elif what == 'check': check()
else: print('no'); sys.exit(1)
