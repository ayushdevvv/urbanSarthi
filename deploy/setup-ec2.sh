#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$PWD"
read -rp 'API hostname (e.g. api.example.com): ' DOMAIN
[[ "$DOMAIN" =~ ^[a-zA-Z0-9][a-zA-Z0-9.-]+\.[a-zA-Z]+$ ]] || { echo 'Invalid hostname'; exit 1; }
read -rsp 'Password for the authority pages (letters and numbers, 8 or more): ' AUTHPASS; echo
[[ "$AUTHPASS" =~ ^[A-Za-z0-9]{8,}$ ]] || { echo 'Use 8 or more letters and numbers'; exit 1; }
if [[ -e backend/.env ]]; then echo 'backend/.env already exists; refusing to overwrite'; exit 1; fi
sudo apt-get update
sudo apt-get install -y python3-venv python3-pip postgresql nginx certbot python3-certbot-nginx libgl1 libglib2.0-0t64 ffmpeg unzip
sudo systemctl enable --now postgresql nginx
DBPASS=$(openssl rand -hex 24)
ADMIN=$(openssl rand -hex 32)
KEY=$(openssl rand -hex 32)
sudo -u postgres psql -v ON_ERROR_STOP=1 -c "CREATE USER urbansaarthi WITH PASSWORD '$DBPASS';"
sudo -u postgres createdb -O urbansaarthi urbansaarthi
umask 077
cat > backend/.env <<ENV
APP_ENV=production
DATABASE_URL=postgresql+psycopg://urbansaarthi:$DBPASS@127.0.0.1:5432/urbansaarthi
CORS_ORIGINS=https://urbansarthi.vercel.app
IOT_ADMIN_KEY=$ADMIN
IOT_DEMO_KEY=$KEY
IOT_SHARE_GPS=false
AUTHORITY_PASSWORD=$AUTHPASS
ENABLE_API_DOCS=true
ENV
cd backend
python3 -m venv .venv
.venv/bin/pip install --upgrade pip
.venv/bin/pip install -r requirements.txt
set -a; source .env; set +a
.venv/bin/alembic upgrade heads
sudo tee /etc/systemd/system/urbansaarthi.service >/dev/null <<UNIT
[Unit]
Description=UrbanSaarthi API
After=network.target postgresql.service
[Service]
User=$(id -un)
WorkingDirectory=$ROOT/backend
EnvironmentFile=$ROOT/backend/.env
ExecStart=$ROOT/backend/.venv/bin/uvicorn app.main:app --host 127.0.0.1 --port 8000
Restart=on-failure
RestartSec=5
[Install]
WantedBy=multi-user.target
UNIT
sudo systemctl daemon-reload
sudo systemctl enable --now urbansaarthi
sudo tee /etc/nginx/sites-available/urbansaarthi >/dev/null <<NGINX
server {
 listen 80;
 server_name $DOMAIN;
 client_max_body_size 50m;
 location / {
  proxy_pass http://127.0.0.1:8000;
  proxy_set_header Host \$host;
  proxy_set_header X-Forwarded-Proto \$scheme;
  proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
  proxy_read_timeout 180s;
 }
}
NGINX
sudo ln -sfn /etc/nginx/sites-available/urbansaarthi /etc/nginx/sites-enabled/urbansaarthi
sudo nginx -t
sudo systemctl reload nginx
sudo certbot --nginx -d "$DOMAIN" --redirect
curl --retry 12 --retry-delay 5 --retry-connrefused -fsS "https://$DOMAIN/readyz"
printf '\nVITE_API_URL=https://%s/api/v1\n' "$DOMAIN"
printf 'Private ingestion key: read IOT_DEMO_KEY from %s/backend/.env\n' "$ROOT"
