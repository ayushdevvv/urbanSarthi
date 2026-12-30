#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
[[ -f backend/.env && -x backend/.venv/bin/python ]] || { echo 'Existing native deployment required'; exit 1; }
chmod 600 backend/.env
sudo systemctl start postgresql
backup="$HOME/urbansaarthi-db-$(date +%Y%m%d-%H%M%S).dump"
(umask 077; sudo -u postgres pg_dump -Fc urbansaarthi > "$backup")
sudo -u postgres pg_restore --list < "$backup" >/dev/null
echo "Database backup: $backup"
cd backend
.venv/bin/python -m pip install -r requirements.txt
# Parse dotenv as data, never execute it as shell commands.
.venv/bin/python - <<'PY'
from dotenv import dotenv_values, load_dotenv
from dotenv.parser import parse_stream
import os, subprocess, sys
with open('.env', encoding='utf-8') as f:
    invalid = [str(x.original.line) for x in parse_stream(f) if x.error]
if invalid:
    sys.exit('Invalid .env syntax on line(s): ' + ', '.join(invalid))
values = dotenv_values('.env')
password = values.get('AUTHORITY_PASSWORD') or ''
if not password.isalnum() or len(password) < 12:
    sys.exit('Set AUTHORITY_PASSWORD to at least 12 letters/numbers in backend/.env (no spaces around =).')
load_dotenv('.env', override=True)
from app.db import engine
from sqlalchemy import text
with engine.connect() as connection:
    connection.execute(text('SELECT 1'))
print('Database connection verified.', flush=True)
for args in [('current',), ('upgrade', 'heads'), ('current',)]:
    subprocess.run([sys.executable, '-m', 'alembic', *args], check=True)
PY
sudo systemctl restart urbansaarthi
for i in $(seq 1 30); do
  if curl -fsS --max-time 5 https://urbansaarthi-api.duckdns.org/readyz && curl -fsS --max-time 5 https://urbansaarthi-api.duckdns.org/api/v1/access/status; then
    printf '\nBackend readiness and access endpoint verified.\n'; exit 0
  fi
  sleep 3
done
 echo 'Readiness/access check failed. Inspect: sudo journalctl -u urbansaarthi -n 80 --no-pager' >&2
exit 1
