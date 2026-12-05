# Hostinger VPS deployment (Ubuntu)

This guide deploys the complete CRM to one Ubuntu VPS at
`https://lpilot.appmyr.com`. It runs the Next.js web app, NestJS core API,
notification service, and API gateway as one systemd-managed application.
Nginx provides HTTPS and proxies public traffic to Next.js.

The CRM uses **PostgreSQL with Prisma**, not MongoDB. An existing MERN/MongoDB
installation can remain in place, but it is not the CRM database. Use a
PostgreSQL provider that supports TLS (a managed database such as Supabase is
the simplest option); production refuses PostgreSQL URLs without TLS.

Production deployment is configured to run from `main`, after the existing
`LeadPilot CI` workflow succeeds. The in-place build stops the CRM while
dependencies/build/migrations are updated, so each deployment has a short
maintenance window. The existing website at `appmyr.com` is not changed; only
the `lpilot` subdomain is configured below.

## 1. DNS and Hostinger firewall

At the DNS provider authoritative for `appmyr.com`, add:

| Type | Name | Value |
| --- | --- | --- |
| A | `lpilot` | Hostinger VPS public IPv4 |
| AAAA | `lpilot` | VPS IPv6, only if IPv6 is configured and reachable |

Do not edit the existing apex (`@`) or `www` records. If DNS is managed by
Cloudflare, proxying may be enabled after the first certificate is issued;
set its origin TLS mode to **Full (strict)**.

In the Hostinger firewall, allow inbound SSH (port 22, or your custom SSH port),
HTTP (80), and HTTPS (443). Do not expose ports 3000, 4000, 4100, or 8080.
Wait for the DNS A record to resolve to the VPS before requesting TLS.

## 2. Create and prepare the `deploy` user

Connect as the VPS administrator, then create a non-root application account:

```bash
sudo adduser --disabled-password --gecos "" deploy
sudo install -d -o deploy -g deploy -m 700 /home/deploy/.ssh
sudo install -o deploy -g deploy -m 600 /dev/null /home/deploy/.ssh/authorized_keys
```

Add your workstation public SSH key and the separate GitHub Actions public key
to `/home/deploy/.ssh/authorized_keys`; keep those two private keys off the
VPS. The separate read-only GitHub deploy key created in section 3 is the only
private key stored under the `deploy` account. Keep `deploy` out of the general
`sudo` group; the limited systemd permission is configured in section 7.

Install Node.js 24.x (the repository requires Node `^24.15.0`), Nginx, Git,
and Certbot. Do not rely on an interactive `nvm` installation for systemd;
systemd needs a stable Node binary path such as `/usr/bin/node`.

```bash
sudo apt update
sudo apt install -y ca-certificates curl git nginx
curl -fsSL https://deb.nodesource.com/setup_24.x | sudo -E bash -
sudo apt install -y nodejs
node --version
npm --version
```

Confirm Node reports at least `v24.15.0` and still within major version 24.
Check for port conflicts before deployment:

```bash
sudo ss -ltnp
```

If UFW is in use, allow your actual SSH port before enabling/changing rules,
then allow Nginx. Keep the Hostinger firewall rules in sync:

```bash
sudo ufw allow OpenSSH
sudo ufw allow 'Nginx Full'
sudo ufw status
```

Only run `sudo ufw enable` after confirming SSH is allowed, to avoid locking
yourself out.

## 3. Give the VPS read-only access to the GitHub repository

As `deploy`, create a key used only by the VPS to fetch the repository:

```bash
sudo -iu deploy
ssh-keygen -t ed25519 -C "hostinger-crm-readonly" -f ~/.ssh/crm_github -N ""
cat ~/.ssh/crm_github.pub
```

Add that public key under the GitHub repository's **Settings → Deploy keys**
with read-only access (do not enable write access). Configure `~/.ssh/config`:

```sshconfig
Host github.com
  HostName github.com
  User git
  IdentityFile ~/.ssh/crm_github
  IdentitiesOnly yes
```

Then set permissions and verify GitHub's SSH host key against its published
fingerprint before adding it:

```bash
chmod 600 ~/.ssh/config
ssh-keyscan -H github.com >> ~/.ssh/known_hosts
chmod 600 ~/.ssh/known_hosts
ssh -T git@github.com
```

Exit the `deploy` shell when finished. Clone the canonical SSH URL shown by
the repository's GitHub **Code** button; the previously configured origin
redirected to `dev25112006/CRM`:

```bash
sudo -iu deploy
git clone --branch main --single-branch git@github.com:dev25112006/CRM.git /home/deploy/CRM
cd /home/deploy/CRM
cp .env.example .env
chmod 600 .env
nano .env
```

If GitHub shows a different canonical owner in the repository page, use that
SSH URL instead. Keep `.env` on the VPS only; never commit it or paste its
values into GitHub Actions.

## 4. Configure production environment

Edit `/home/deploy/CRM/.env` and set at least:

```dotenv
NODE_ENV=production
PORT=3000
API_PORT=4000
GATEWAY_PORT=8080
NOTIFICATION_SERVICE_PORT=4100

API_PROXY_URL=http://127.0.0.1:8080/api/v1
WEB_ORIGIN=https://lpilot.appmyr.com
TRUST_PROXY_HOPS=3

DATABASE_URL=postgresql://USER:PASSWORD@DB_HOST:5432/DATABASE?sslmode=require
DIRECT_URL=postgresql://USER:PASSWORD@DB_HOST:5432/DATABASE?sslmode=require
PLATFORM_ADMIN_EMAIL=admin@your-company.example
```

- Use the exact HTTPS origin for `WEB_ORIGIN` (no path or trailing slash).
- `DATABASE_URL` must be a PostgreSQL connection string with
  `sslmode=require`, `verify-ca`, or `verify-full`. Percent-encode special
  characters in database credentials. Use the provider's recommended
  application/pooler URL and a direct/session-pooler URL for `DIRECT_URL` when
  needed by migrations.
- Do not use the example local Docker PostgreSQL configuration in
  `docker-compose.yml` for production: it has no TLS. Check the PostgreSQL
  provider's connection limits; the API and notification service each use a
  connection pool.
- `TRUST_PROXY_HOPS=3` matches Nginx → Next.js → gateway → core API. Keep the
  backend ports private and do not bypass Nginx.
- `API_PROXY_URL` is used when building Next.js and must target the local
  gateway. Leave `NEXT_PUBLIC_API_URL` unset so browser requests stay on the
  same HTTPS origin.
- Set a unique active platform-admin email. Production does not seed a demo
  admin account.

Keep other service ports at their defaults unless they conflict with something
already on the VPS. For example, set `CRM_PROVISIONING_TOKEN` only if a trusted
central service will call the internal provisioning API. Keep
`PARTNER_SECRET_ENCRYPTION_KEY` stable if partner integrations are used; create
one with `openssl rand -hex 32`.

For signup/onboarding email, configure `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`,
`SMTP_PASSWORD`, and `SMTP_FROM`. If using PayU, configure the live credentials
server-side and set:

```dotenv
PAYU_MODE=production
PAYU_CALLBACK_URL=https://lpilot.appmyr.com/api/v1/billing/payu/return
```

Do not set real PayU values until the merchant account is approved. Never put
secrets in a `NEXT_PUBLIC_*` variable.

## 5. Add the systemd service

As the VPS administrator, create `/etc/systemd/system/myr-crm.service`:

```ini
[Unit]
Description=LeadPilot CRM
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=deploy
Group=deploy
WorkingDirectory=/home/deploy/CRM
EnvironmentFile=/home/deploy/CRM/.env
Environment=NODE_ENV=production
ExecStart=/usr/bin/node /home/deploy/CRM/scripts/start-all.mjs
Restart=on-failure
RestartSec=5
KillSignal=SIGTERM
TimeoutStopSec=15
UMask=0077
NoNewPrivileges=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

Confirm Node is actually at `/usr/bin/node` with `command -v node`; update
`ExecStart` if it differs. The API, gateway, and notification service bind to
loopback; only the Next.js web process is reverse-proxied by Nginx.

## 6. Configure Nginx and HTTPS for the subdomain

Create `/etc/nginx/sites-available/lpilot.appmyr.com`:

```nginx
server {
    listen 80;
    listen [::]:80;
    server_name lpilot.appmyr.com;

    client_max_body_size 20m;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_read_timeout 120s;
    }
}
```

Enable only this new site; do not replace the existing `appmyr.com` website
configuration:

```bash
sudo ln -s /etc/nginx/sites-available/lpilot.appmyr.com /etc/nginx/sites-enabled/lpilot.appmyr.com
sudo nginx -t
sudo systemctl reload nginx
```

After DNS resolves and inbound 80/443 are open, install Certbot and issue the
subdomain certificate:

```bash
sudo apt install -y certbot python3-certbot-nginx
sudo certbot --nginx -d lpilot.appmyr.com
sudo certbot renew --dry-run
```

Certbot will add HTTPS and can redirect HTTP to HTTPS. The existing root
website's DNS and Nginx server block remain separate.

## 7. Allow only the deployment service commands

Check the systemctl path with `command -v systemctl`, then create a sudoers
file using `sudo visudo -f /etc/sudoers.d/myr-crm-deploy`. For the usual Ubuntu
path, add:

```sudoers
deploy ALL=(root) NOPASSWD: /usr/bin/systemctl stop myr-crm.service, /usr/bin/systemctl start myr-crm.service, /usr/bin/systemctl restart myr-crm.service
```

Save and verify it:

```bash
sudo chmod 440 /etc/sudoers.d/myr-crm-deploy
sudo visudo -c
sudo systemctl daemon-reload
```

The deployment script uses only those three systemd operations. Do not grant
the deploy user unrestricted `sudo`.

Run the first deployment from the VPS:

```bash
sudo -iu deploy
cd /home/deploy/CRM
git fetch origin main
bash scripts/deploy-vps.sh "$(git rev-parse origin/main)"
```

The script installs dependencies, generates Prisma, builds all workspaces,
applies committed Prisma migrations, restarts the service, and waits for
gateway readiness. Enable automatic startup and inspect it:

```bash
sudo systemctl enable myr-crm.service
sudo systemctl status myr-crm.service --no-pager
sudo journalctl -u myr-crm.service -n 100 --no-pager
```

Create the first platform administrator once, using the same address as
`PLATFORM_ADMIN_EMAIL`:

```bash
cd /home/deploy/CRM
read -r -p "Platform admin email: " BOOTSTRAP_ADMIN_EMAIL
read -r -p "Platform admin name: " BOOTSTRAP_ADMIN_NAME
read -r -s -p "Choose a strong password: " BOOTSTRAP_ADMIN_PASSWORD
echo
export BOOTSTRAP_ADMIN_EMAIL BOOTSTRAP_ADMIN_NAME BOOTSTRAP_ADMIN_PASSWORD
npm run bootstrap:admin --workspace @myr-crm/core-api
unset BOOTSTRAP_ADMIN_EMAIL BOOTSTRAP_ADMIN_NAME BOOTSTRAP_ADMIN_PASSWORD
```

This command creates/resets the configured platform-admin account and removes
workspace memberships from that account. Do not run `db:seed` in production.

## 8. Enable automatic deployment from GitHub

Create a second Ed25519 key pair on your workstation for GitHub Actions → VPS.
On Windows PowerShell:

```powershell
ssh-keygen -t ed25519 -C "github-actions-to-hostinger" -f "$HOME\.ssh\crm-hostinger-actions" -N ""
Get-Content "$HOME\.ssh\crm-hostinger-actions.pub"
```

This key is separate from the VPS → GitHub read-only deploy key from section 3.
Add the displayed **public** key as a new line in
`/home/deploy/.ssh/authorized_keys` on the VPS and keep the private key file
only on your workstation long enough to store its full contents as a GitHub
Actions secret.

Add these repository secrets under **GitHub → Settings → Secrets and variables
→ Actions**:

| Secret | Value |
| --- | --- |
| `VPS_HOST` | VPS public IPv4 address |
| `VPS_SSH_PRIVATE_KEY` | Private key for GitHub Actions → VPS |
| `VPS_KNOWN_HOSTS` | Verified SSH host-key line(s) for the VPS |

If SSH uses a non-standard port, add the Actions variable `VPS_SSH_PORT`; it
defaults to `22`.

Also add the Actions repository variable `VPS_DEPLOY_ENABLED=true` only after
the VPS, DNS, Nginx/TLS, service, and SSH secrets are ready. The workflow stays
disabled until this explicit opt-in is set.

Get the VPS host-key line from a trusted network with
`ssh-keyscan -p 22 -H VPS_IP` (replace `22` if using a custom SSH port), and
verify its fingerprint against the VPS SSH host key before saving it. The
workflow pins `known_hosts` and refuses unverified server keys.

`.github/workflows/deploy-hostinger.yml` deploys the tested commit only after
the `LeadPilot CI` workflow succeeds on `main`. It skips stale runs if a newer
commit has already reached `main`. You can also use **Actions → Deploy to
Hostinger VPS → Run workflow** to deploy the current `main` commit manually.

## 9. Verify and operate

Check the public health endpoint and sign-in:

```bash
curl -fsS https://lpilot.appmyr.com/api/v1/health
curl -fsS http://127.0.0.1:8080/health/ready
```

Also verify login, email delivery if configured, and the payment callback if
PayU is enabled. Useful VPS commands:

```bash
sudo systemctl restart myr-crm.service
sudo systemctl status myr-crm.service --no-pager
sudo journalctl -u myr-crm.service -f
sudo nginx -t
sudo certbot renew --dry-run
```

Back up PostgreSQL and test restoration regularly. Back up the VPS environment
file securely; do not include it in Git, public logs, or CI output.
