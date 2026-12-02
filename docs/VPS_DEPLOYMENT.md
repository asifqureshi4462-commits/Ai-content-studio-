# Cloud VPS Deployment Guide

## Prerequisites

- Ubuntu 22.04+ / Debian 12+ Cloud VPS
- Docker & Docker Compose v2
- Domain pointed to your VPS IP with TLS certificates (e.g. Certbot / Let's Encrypt)
- `ffmpeg` installed (included automatically in `deploy/Dockerfile`)

## 1. Configure Environment

Copy `.env.example` to `.env` in the project root and populate strong random secrets:

```bash
cp .env.example .env
openssl rand -hex 32 # Use for ENCRYPTION_KEY and SESSION_SECRET
```

Set `PUBLIC_BASE_URL=https://your-domain.example` and `TIMEZONE=Asia/Kolkata`.

## 2. Launch with Docker Compose

```bash
cd deploy
docker compose up -d --build
```

Verify health:

```bash
curl -fsS https://your-domain.example/api/v1/health
```

## 3. Backups & Restore

Run an online SQLite backup:

```bash
bash deploy/backup.sh ./backups
```

To restore from a backup archive:

```bash
gunzip -c ./backups/studio_TIMESTAMP.db.gz > ./data/studio.db
docker compose -f deploy/docker-compose.yml restart studio
```
