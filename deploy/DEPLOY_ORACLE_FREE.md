# Oracle Always Free Deployment (No Custom Domain)

This runbook deploys your existing app with minimal changes:
- frontend served by Caddy
- backend on Node/PM2
- HTTPS enabled automatically
- no custom domain purchase (uses `sslip.io`)

## 1) Create VM

- Oracle Cloud -> Compute -> Create instance
- OS: Ubuntu 22.04
- Shape: Always Free (Ampere A1 or Micro)
- Allow inbound ports: `22`, `80`, `443`

After VM is ready, note:
- `PUBLIC_IP`
- SSH private key path

## 2) SSH to server

```bash
ssh -i /path/to/key ubuntu@PUBLIC_IP
```

## 3) Install runtime

```bash
sudo apt update
sudo apt install -y curl git build-essential gettext-base
curl -fsSL https://deb.nodesource.com/setup_20.x | sudo -E bash -
sudo apt install -y nodejs
sudo npm i -g pm2
sudo apt install -y caddy
```

## 4) Upload/clone project

```bash
sudo mkdir -p /opt/isa-lab
sudo chown -R $USER:$USER /opt/isa-lab
cd /opt/isa-lab
# Either git clone or copy your project folder here
```

Expected layout:
- `/opt/isa-lab/backend`
- `/opt/isa-lab/frontend`
- `/opt/isa-lab/deploy`

## 5) Install dependencies + build frontend

```bash
cd /opt/isa-lab/backend
npm ci

cd /opt/isa-lab/frontend
npm ci
npm run build
```

## 6) Configure backend environment

Edit `deploy/ecosystem.config.cjs` and set:
- `CLIENT_URL` -> `https://PUBLIC_IP.sslip.io`
- `JWT_SECRET` -> long random string

Copy file into place (or keep in `deploy/` and run from there):

```bash
cd /opt/isa-lab
pm2 start deploy/ecosystem.config.cjs
pm2 save
pm2 startup
```

Run the `pm2 startup` command output once (it requires sudo).

## 7) Configure Caddy (HTTPS + reverse proxy)

Set vars and install config:

```bash
export APP_DOMAIN=PUBLIC_IP.sslip.io
export FRONTEND_DIST=/opt/isa-lab/frontend/dist

envsubst < /opt/isa-lab/deploy/Caddyfile | sudo tee /etc/caddy/Caddyfile >/dev/null
sudo systemctl restart caddy
sudo systemctl enable caddy
```

Open in browser:

```text
https://PUBLIC_IP.sslip.io
```

## 8) Post-deploy checks

```bash
pm2 status
pm2 logs isa-backend --lines 100
curl -I https://PUBLIC_IP.sslip.io
curl https://PUBLIC_IP.sslip.io/api
```

## 9) Backups (SQLite)

Create backup folder and cron:

```bash
mkdir -p /opt/isa-lab/backups
```

Add cron (`crontab -e`):

```cron
0 2 * * * cp /opt/isa-lab/backend/lab_queue.db /opt/isa-lab/backups/lab_queue_$(date +\%F).db
```

## 10) Minimal-maintenance update flow

When needed:

```bash
cd /opt/isa-lab/backend && npm ci
cd /opt/isa-lab/frontend && npm ci && npm run build
cd /opt/isa-lab && pm2 restart isa-backend
sudo systemctl reload caddy
```

## Notes

- This setup supports your current scale (>=12 laptops).
- WebSocket updates are proxied through Caddy via `/socket.io/*`.
- No custom domain is needed.
