#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
[[ -f backend/.env && -x backend/.venv/bin/python ]] || { echo 'Existing native deployment required'; exit 1; }
backup="$HOME/urbansaarthi-db-$(date +%Y%m%d-%H%M%S).dump"
(umask 077; sudo -u postgres pg_dump -Fc urbansaarthi > "$backup")
echo "Database backup: $backup"
cd backend
.venv/bin/pip install -r requirements.txt
set -a; source .env; set +a
.venv/bin/alembic upgrade heads
sudo systemctl restart urbansaarthi
curl --retry 15 --retry-delay 3 --retry-connrefused -fsS https://urbansaarthi-api.duckdns.org/readyz
