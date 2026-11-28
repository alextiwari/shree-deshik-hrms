# VPS Deployment Guide (Ubuntu 22.04/24.04, Docker)

1. VPS: 2 vCPU / 4 GB RAM / 40 GB SSD minimum. Point DNS `hrms.yourdomain.com` → VPS IP.
2. Install: `curl -fsSL https://get.docker.com | sh` ; `apt install -y certbot`; firewall: `ufw allow 22,80,443/tcp && ufw enable`.
3. Copy project to `/opt/sdi-hrms`. `cd /opt/sdi-hrms/deployment && cp .env.example .env` and fill `DOMAIN`, `POSTGRES_PASSWORD`, `JWT_SECRET` (`openssl rand -base64 48`), `DATA_ENCRYPTION_KEY` (`openssl rand -base64 32`).
4. Certificate (first time): `certbot certonly --standalone -d $DOMAIN` (before starting nginx). Renewal: cron `certbot renew --webroot -w /var/lib/docker/volumes/deployment_certbot-www/_data && docker compose restart nginx`.
5. Start: `docker compose up -d --build` → `docker compose logs -f api` (migrations run automatically).
6. Open `https://$DOMAIN/setup/` and create the Super Admin.
7. Backups: the `backup` service writes daily `hrms-*.dump` + `storage-*.tar.gz` to volume `backups` (30-day retention). **Copy off-server** (rclone to S3/Drive). Restore: `pg_restore --clean -d hrms file.dump`, untar storage.
8. Updates: `git pull && docker compose up -d --build` (migrations are versioned in `schema_migrations`).
9. Hardening: keep `.env` private, enable unattended-upgrades, restrict SSH to keys, monitor `/api/health`.
