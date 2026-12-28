# Nightly encrypted backup

Railway cron service `backup` (project zonal-learning), 01.15 UTC: dumps the Directus database, encrypts it and every
new file in the bucket with the public key `AGE_RECIPIENT`, and sends them to the Hetzner server
(`/opt/stacks/backups/zartsants`, `receive-zartsants.py`). Kept: 14 daily and 8 weekly copies; a file that no kept
copy needs is deleted there. At 04.00 UTC the server mails if a night is missing.

The private key is NOT on Railway, Hetzner or in this repository. Without it the backup cannot be opened.

Deploy: `railway up workers/backup --path-as-root --project <id> --environment production --service backup`
Schedule: a setting of the service on Railway (cron `15 1 * * *`, restart never). A railway.json in this folder was
ignored, so check "next run" on Railway after changing anything.
Server script: copy `receive-zartsants.py` to `/opt/stacks/backups/`.

## Restore

    docker build -t zbackup workers/backup
    scp -r yesayan@188.34.192.229:/opt/stacks/backups/zartsants/daily/<date> copy/
    scp -r yesayan@188.34.192.229:/opt/stacks/backups/zartsants/blobs copy/blobs      # all files
    docker run --rm -v "$PWD/copy:/c" -v "/path/to/zartsants-backup-key.txt:/k:ro" zbackup python3 -c "$(cat workers/backup/restore.py)"

That gives `copy/restored/db` (a pg_dump archive: `pg_restore --no-owner -d <url>` into an empty Postgres with
PostGIS) and `copy/restored/files/` with the original names, to upload to the bucket.
