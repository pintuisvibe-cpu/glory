# Deployment Guide — NEXVO Web API

This guide deploys the **complete package**: the signed REST Web API plus the multi-page Web Dashboard (`web/*.html`) that mirrors the Android client's screens and buttons.

## 0. Package scope

- `src/**` — backend REST API (engine state machine, guest registration/session, farm-status, middleware validation).
- `web/**` — separate HTML page for every APK screen: `index.html` (Home/Dashboard, the main hub where all buttons are clickable), `login.html`, `accounts.html`, `guild.html`, `logs.html`, `tune.html`, `generate.html`, `glory.html`, `import.html`, `reset.html`, `support.html`, `announcement.html`, `settings.html`.

The Express server serves `web/` statically at `/` **and** `/api/*` on the same origin. Opening the deployed URL shows the Dashboard immediately and it **auto-connects to its own backend** with zero configuration: on load the browser calls `GET /api/client/bootstrap`, receives a short-lived scoped signing key, and signs all subsequent `/api/*` requests using relative URLs. The server's master `SIGNING_SECRET` is never exposed to the browser. Demo mode applies only if the HTML files are opened standalone (outside the Node server). A separate-host override is available under `settings.html → Advanced`, but is not needed when hosting together.

## 1. Local deployment

Requirements: Node.js 18+ (for built-in `fetch` used by the reference client).

```bash
cd nexvo-web-api
cp .env.example .env
npm install
npm test          # smoke + HTTP end-to-end tests
npm start         # listens on 0.0.0.0:3000
curl http://localhost:3000/health
```

Environment variables (all optional except `SIGNING_SECRET` in production):

| Name | Default | Meaning |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port (Render/Railway inject their own) |
| `HOST` | `0.0.0.0` | Bind address |
| `SIGNING_SECRET` | `dev-only-change-me` | HMAC-SHA256 key for `Signature` header |
| `SESSION_TTL_SEC` | `3600` | Session lifetime |
| `CHALLENGE_TTL_SEC` | `300` | Validation cookie lifetime |
| `RATE_LIMIT_PER_MIN` | `60` | Per-fingerprint request budget |
| `MAX_WORKERS` | `250` | Worker cap |
| `LOG_RING_SIZE` | `250` | Log ring buffer |
| `REDIS_URL` | empty | Set when running >1 replica (see §6) |

## 2. Render (Blueprint — fastest)

The included `render.yaml` creates a Web Service automatically:

1. Push this folder to a GitHub/GitLab repo.
2. Render Dashboard → **New → Blueprint** → connect the repo → apply.
3. In the service's **Environment**, set `SIGNING_SECRET` to a long random string.
4. Health check path: `/health`.

Manual variant: **New → Web Service** → Runtime `Node`, Build Command `npm install`, Start Command `npm start`, Health Check Path `/health`, add env `SIGNING_SECRET`.

Free-tier instances sleep after inactivity; use a paid instance for continuous background workers.

## 3. Railway

Included `railway.json` + `Procfile`:

```bash
# Option A: CLI from inside nexvo-web-api/
npm i -g @railway/cli
railway login
railway init
railway variables set SIGNING_SECRET="$(openssl rand -hex 32)"
railway up
```

Option B: Railway Dashboard → **New Project → Deploy from GitHub repo** → select repo → add variable `SIGNING_SECRET`. Railway sets `PORT` automatically; `HOST=0.0.0.0` is already the default.

## 4. VPS (Ubuntu 22/24.04, plain Node + Nginx + TLS)

```bash
sudo apt update && sudo apt install -y nodejs npm nginx certbot python3-certbot-nginx
sudo useradd -r -s /usr/sbin/nologin nexvoapi
sudo mkdir -p /opt/nexvo-web-api && sudo chown nexvoapi:nexvoapi /opt/nexvo-web-api
# upload the folder contents to /opt/nexvo-web-api
cd /opt/nexvo-web-api
sudo -u nexvoapi npm install --omit=dev
sudo -u nexvoapi bash -c 'echo "SIGNING_SECRET=$(openssl rand -hex 32)" > .env'
```

Systemd unit `/etc/systemd/system/nexvo-api.service`:

```ini
[Unit]
Description=NEXVO Web API
After=network.target

[Service]
Type=simple
User=nexvoapi
WorkingDirectory=/opt/nexvo-web-api
EnvironmentFile=/opt/nexvo-web-api/.env
ExecStart=/usr/bin/node src/index.js
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now nexvo-api
sudo systemctl status nexvo-api
```

Nginx reverse proxy `/etc/nginx/sites-available/nexvo-api`:

```nginx
server {
    listen 80;
    server_name api.example.com;
    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_buffering off;          # required for GET /api/engine/events (SSE)
        proxy_read_timeout 3600s;
    }
}
```

```bash
sudo ln -s /etc/nginx/sites-available/nexvo-api /etc/nginx/sites-enabled/
sudo nginx -t && sudo systemctl reload nginx
sudo certbot --nginx -d api.example.com
sudo ufw allow 'Nginx Full'
```

## 5. Docker (any VPS / container host)

```bash
cd nexvo-web-api
docker compose up -d --build
curl http://localhost:3000/health
```

`Dockerfile` runs as non-root and exposes `3000`. `docker-compose.yml` includes a Redis service and passes `REDIS_URL` for cross-replica coordination.

## 6. Production notes

- **Always set a strong `SIGNING_SECRET`**; rotate with a dual-key grace window.
- **TLS is mandatory**: the validation cookie is `Secure; HttpOnly; SameSite=Strict`.
- **Multiple replicas**: the shipped `MemoryStore` is per-process. Set `REDIS_URL` and swap `src/store/memoryStore.js` for a `RedisStore` implementing the same interface (`withLock`, `transitionAgent`, `saveSession`, `getSession`, `saveChallenge`, `getIdempotentResult`, `setIdempotentResult`, `appendLog`, `listLogs`, `addObserver`) before scaling horizontally.
- **SSE endpoint** `GET /api/engine/events` needs `proxy_buffering off` in Nginx and no response caching at the CDN.
- **Firewall**: allow only 80/443 publicly; keep port 3000 bound to loopback behind Nginx.

## 7. Calling the deployed API

The dashboard bootstraps automatically via `GET /api/client/bootstrap` (no manual URL or secret entry). For external clients, every `/api/*` request must be signed (`Authorization: Signature <HMAC-SHA256(rawBody, secret)>`, `X-Request-Timestamp`, `X-Request-Nonce`, `X-Device-Fingerprint`) using either the server `SIGNING_SECRET` or a key issued by `/api/client/bootstrap`. Use `src/clients/signingClient.js` as the reference implementation. Full route table and JSON schemas are in `docs/API_SPEC.md`.
