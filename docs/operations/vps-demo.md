# The product on your own server (VPS)

How to run the whole product on one Linux server that already runs other things, for the internal team. Jira: RMS-330.

This is **not production**; production goes to AWS when every sprint is done. It is a real, always-on copy for the team: the database and uploaded photos are kept across updates.

## What it adds to the server, and what it leaves alone

Five containers in a Docker project named `rms-app`:

| Container | Reachable from |
|---|---|
| `web` (the screens) | This server only, on `127.0.0.1:3100` |
| `api` | The `web` container only |
| `postgres` (PostgreSQL 17) | The `api` container only |
| `redis` | The `api` container only |
| `migrate` | Runs once at each update, then stops |

- It uses **none** of the server's ports 80, 443, 5432 or 6379, so a database or web server already there is not touched.
- It has its own private network and two named volumes: `rms-app_db` (the database) and `rms-app_uploads` (menu photos).
- Each application is limited to 768 MB of memory, so it cannot starve the other services.
- Visitors reach it through the web server the machine already has, with one small block of configuration.

## Before you start: look at the server

Copy `infra/vps/inspect.sh` to the server and run it. It changes nothing and prints the memory, disk, Docker version, running containers, ports in use and which web server is running:

```bash
bash inspect.sh
```

You need about 3 GB of free disk and 2 GB of free memory, and Docker with the Compose plugin. If Docker is missing: `curl -fsSL https://get.docker.com | sh`.

## Install

On the server, as a user who may run Docker:

```bash
# 1. The code
git clone https://github.com/<owner>/<repository>.git /opt/rms
cd /opt/rms && git checkout develop
cd infra/vps

# 2. Settings
cp .env.example .env
nano .env        # set PUBLIC_URL, and three passwords from: openssl rand -hex 24
chmod 600 .env

# 3. Build and start (the first build takes several minutes)
docker compose --env-file .env up -d --build

# 4. Check
docker compose ps                                  # api: healthy, web: running
curl -s http://127.0.0.1:3100/api/v1/health        # "database":"up","redis":"up"
```

`PUBLIC_URL` must be the exact `https://` address people will open. It is built into the web app; after changing it, run step 3 again.

## Let visitors in

You need a name that points to the server. Either add an `A` record for a subdomain you own (for example `rms.yourdomain.in`) to the server's address, or use the host name the hosting company gave the server.

### If nginx already runs on the server

Create `/etc/nginx/sites-available/rms`:

```nginx
server {
    listen 80;
    server_name rms.yourdomain.in;

    # Menu photos are up to 10 MB.
    client_max_body_size 12m;

    location / {
        proxy_pass http://127.0.0.1:3100;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        # The visitor's real address, for sign-in limits and the activity log.
        proxy_set_header X-Forwarded-For $remote_addr;
        proxy_set_header X-Forwarded-Proto $scheme;
        # Live updates on the kitchen and order screens stay connected.
        proxy_buffering off;
        proxy_read_timeout 1h;
    }
}
```

```bash
sudo ln -s /etc/nginx/sites-available/rms /etc/nginx/sites-enabled/rms
sudo nginx -t && sudo systemctl reload nginx      # -t checks every site first; reload does not drop connections
sudo certbot --nginx -d rms.yourdomain.in         # adds HTTPS and renews it by itself
```

This adds one site. It does not change the sites nginx already serves.

### If another web server runs there (Apache, Caddy, Traefik, a panel)

The rule is the same in each: pass the name to `http://127.0.0.1:3100`, keep the `Host` header, set `X-Forwarded-For` to the visitor's address, and do not buffer responses. With Caddy it is two lines:

```
rms.yourdomain.in {
    reverse_proxy 127.0.0.1:3100
}
```

### If nothing uses ports 80 and 443

Install Caddy (`sudo apt install caddy`) and use the two lines above in `/etc/caddy/Caddyfile`. It gets the HTTPS certificate by itself.

### Only to try it, without a name or HTTPS

In `.env` set `WEB_BIND=0.0.0.0`, `APP_ENV=development` and `PUBLIC_URL=http://<server address>:3100`, rebuild, and open that address. Anyone can then reach it and nothing is encrypted, so do not leave it like this.

## Update to the newest code

```bash
/opt/rms/infra/vps/deploy.sh          # the newest code of develop
```

**Once, before the update that brings Connections (payment gateway, SMS and delivery app keys):** add a line `CREDENTIALS_KEY=` to `/opt/rms/infra/vps/.env` with the output of `openssl rand -base64 32`. It encrypts the keys restaurants enter. Without it a built-in key is used, which is only fit for test keys, and changing it later means entering every stored key again.

The database is migrated first; the applications restart only if that succeeds. Then the health check is tried for two minutes; if it fails, the script says so and exits with an error. The database and the photos are kept. Every update is written to `/var/log/rms-deploy-history.log` with the versions, the time taken and who ran it.

## Go back to the version before

```bash
/opt/rms/infra/vps/rollback.sh
```

Puts back the images that ran before the last update, in seconds and without building. The database is not touched. See [rollback.md](rollback.md) for when to use it.

## Back up

One command, as root, switches on a nightly encrypted backup of the database and the photos, with a check that reports a missing one:

```bash
/opt/rms/infra/backup/install-schedule.sh
```

Details, and how to restore: [backup-and-restore.md](backup-and-restore.md).

## Update from GitHub instead of by hand

The workflow **Update the team server** (GitHub → Actions) runs `deploy.sh` or `rollback.sh` on the server when a person starts it. It never runs by itself. It needs four repository secrets, listed at the top of `.github/workflows/deploy-team-server.yml`; make a key for it alone, add its public half to the server's `authorized_keys`, and save the server's host key line from `ssh-keyscan`.

## The platform administrator area

The team that runs RMS signs in at `/platform/login`. Create the first owner once, as root, from `/opt/rms/infra/vps`:

```bash
docker compose --env-file .env run --rm api node dist/platform/create-owner.js --name "Your Name" --email you@example.com
```

It prints a link, valid for 48 hours, to choose the password. Sign-in then also asks for a code sent by email. On a team server with no mail server (`SMTP_URL` empty) the code and the invitation links are written to the API's log instead: `docker compose logs api | grep "No mail server"`. In production that is refused: email must be set up. Guide: [platform-admin.md](../guides/platform-admin.md).

## Day to day

| To | Run, in `/opt/rms/infra/vps` |
|---|---|
| See what is running | `docker compose ps` |
| Read the API's log | `docker compose logs -f --tail 100 api` |
| Restart everything | `docker compose --env-file .env restart` |
| Stop it (data kept) | `docker compose down` |
| Remove it **and all its data** | `docker compose down -v` |

## If something goes wrong

| Seen | Cause |
|---|---|
| `Set DB_OWNER_PASSWORD in .env` | A value is missing in `.env`, or the command was run without `--env-file .env` |
| `port is already allocated` | Something else uses the port; choose another `WEB_PORT` and use it in the web server's block too |
| The page opens but sign-in does nothing | `PUBLIC_URL` is not the address in the browser, or it is `https://` while the site is still plain `http` |
| "Too many attempts" for everyone at once | The web server does not send `X-Forwarded-For`, or `TRUST_PROXY` is not 1 |
| Kitchen screen does not update by itself | The web server buffers responses: `proxy_buffering off` is missing |
| A password was changed in `.env` after the first start and the API cannot connect | The database keeps the passwords it was created with. Put the old ones back |

## Checked before this was written

The same files were run on a developer machine: the images built, all 21 migrations ran on a new database, sign-up and sign-in worked through the single web address, live updates stayed connected, and a menu photo uploaded before an update was still served after the containers were replaced. It has **not** yet been run on the server itself, and the web server block was not tested there.
