#!/usr/bin/env bash
# Shree Deshik Infra HRMS — one-command installer for a fresh Ubuntu VPS (Hostinger KVM etc.)
# Usage (as root):  bash /opt/sdi-hrms/deployment/install.sh
set -euo pipefail
APP=/opt/sdi-hrms
cd "$(dirname "$0")"
say() { echo -e "\n\033[1;33m==> $*\033[0m"; }

[ "$(id -u)" = 0 ] || { echo "Run as root"; exit 1; }

CLOUDPANEL=0; command -v clpctl >/dev/null && CLOUDPANEL=1
[ $CLOUDPANEL = 1 ] && echo "CloudPanel detected – it will handle Nginx + SSL."
read -rp "Domain for HRMS (example: hrms.shreedeshik.com): " DOMAIN
read -rp "Your email (for SSL certificate notices): " EMAIL
[ -n "$DOMAIN" ] && [ -n "$EMAIL" ] || { echo "Domain and email are required"; exit 1; }

say "1/6 Installing Docker, Git, Certbot"
export DEBIAN_FRONTEND=noninteractive
apt-get update -y
if ! command -v docker >/dev/null; then apt-get install -y docker.io || curl -fsSL https://get.docker.com | sh; fi
docker compose version >/dev/null 2>&1 || apt-get install -y docker-compose-v2 || apt-get install -y docker-compose-plugin
apt-get install -y git certbot openssl dnsutils ufw
systemctl enable --now docker

say "2/6 Checking that $DOMAIN points to this server"
MYIP=$(curl -fsS https://api.ipify.org || hostname -I | awk '{print $1}')
DNSIP=$(dig +short "$DOMAIN" A | tail -1)
echo "This server: $MYIP   |   $DOMAIN → ${DNSIP:-not found}"
if [ "$MYIP" != "$DNSIP" ] && [ $CLOUDPANEL = 1 ]; then
  echo "WARNING: DNS not pointing here yet. Continuing; fix DNS before issuing SSL in CloudPanel."
elif [ "$MYIP" != "$DNSIP" ]; then
  echo "DNS is not pointing here yet. Add an A record: $DOMAIN → $MYIP (in your domain's DNS), wait 10-30 min, then run this again."
  exit 1
fi

say "3/6 Creating secrets (.env)"
if [ ! -f .env ]; then
  cat > .env <<EOF
DOMAIN=$DOMAIN
POSTGRES_PASSWORD=$(openssl rand -hex 24)
JWT_SECRET=$(openssl rand -base64 48 | tr -d '\n')
DATA_ENCRYPTION_KEY=$(openssl rand -base64 32 | tr -d '\n')
BACKUP_RETENTION_DAYS=30
EOF
  chmod 600 .env
  echo "Created deployment/.env  — keep a safe copy of DATA_ENCRYPTION_KEY (needed to read bank/PAN/Aadhaar data)."
else echo ".env already exists – keeping it"; fi

if [ $CLOUDPANEL = 1 ]; then
  say "6/6 Building and starting (first time takes 5-10 minutes)"
  docker compose up -d --build
  for i in $(seq 1 90); do curl -fsS http://127.0.0.1:4000/api/health >/dev/null 2>&1 && break; sleep 5; done
  if curl -fsS http://127.0.0.1:4000/api/health >/dev/null 2>&1; then
    echo -e "\n\033[1;32m✔ HRMS IS RUNNING.\033[0m  Last step in CloudPanel (https://$MYIP:8443):"
    echo "  1) Add Site → Create a Reverse Proxy → Domain: $DOMAIN → Reverse Proxy Url: http://127.0.0.1:4000 → Create"
    echo "  2) Open the site → SSL/TLS → Actions → New Let's Encrypt Certificate → Create and Install"
    echo "  3) Open https://$DOMAIN/setup/ to create the Super Admin"
  else
    echo "Started, but not responding yet. Check: cd $PWD && docker compose logs --tail=80 api"
  fi
  exit 0
fi

say "4/6 Firewall"
ufw allow 22/tcp; ufw allow 80/tcp; ufw allow 443/tcp; ufw --force enable

say "5/6 SSL certificate (Let's Encrypt)"
if [ ! -f "/etc/letsencrypt/live/$DOMAIN/fullchain.pem" ]; then
  docker compose --profile proxy stop nginx 2>/dev/null || true
  certbot certonly --standalone --non-interactive --agree-tos -m "$EMAIL" -d "$DOMAIN"
fi
# auto-renew monthly
( crontab -l 2>/dev/null | grep -v sdi-hrms-renew; echo "0 3 1 * * cd $PWD && docker compose stop nginx && certbot renew --quiet; docker compose start nginx # sdi-hrms-renew" ) | crontab -

say "6/6 Building and starting (first time takes 5-10 minutes)"
docker compose --profile proxy up -d --build

echo "Waiting for the API..."
for i in $(seq 1 60); do
  if curl -fsS "https://$DOMAIN/api/health" >/dev/null 2>&1; then
    echo -e "\n\033[1;32m✔ DONE.\033[0m  Open  https://$DOMAIN/setup/  to create the Super Admin."
    echo "Employee app (browser): https://$DOMAIN/m/   ·   APK / Windows app server URL: https://$DOMAIN"
    exit 0
  fi; sleep 5
done
echo "Started, but health check did not respond yet. Check logs:  cd $PWD && docker compose logs --tail=80 api"
