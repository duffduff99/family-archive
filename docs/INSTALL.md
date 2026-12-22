# Installing Family Archive

You need a Linux machine (x86-64 or ARM64) with Docker and Docker Compose, the family
file share mounted on that machine, and ideally a reverse proxy that provides HTTPS.

## 1. Get the code and point it at your share

```bash
git clone https://github.com/<you>/family-archive.git
cd family-archive
```

The compose file reads its settings from environment variables, so you don't need to
edit it. Create a `.env` file next to `docker-compose.yml` (or enter the same variables
in your stack manager, such as Dockhand or Portainer):

```bash
# Required: the folder on the host that contains your top-level family folders
# (the one with "Dad's Side", "Mom's Side" and so on in it).
LIBRARY_PATH=/mnt/family-share/Ancestors

# Optional: the port on the host (default 8080). "127.0.0.1:8080" makes the app
# reachable only from this machine, e.g. by a reverse proxy running here.
HOST_PORT=8080

# Optional: a host folder for app data instead of a Docker named volume.
# Run `sudo chown -R 1000:1000 <folder>` once first.
# DATA_PATH=/srv/family-archive
```

If `LIBRARY_PATH` is missing, `docker compose` stops with an error instead of quietly
mounting an empty folder.

Everything the app records about a file is a path **relative to this folder**, such as
`Dad's Side/Hartley/Portraits/wedding-1951.jpg`. Mount the same folder every time,
and don't rename or move files once they are linked (if you do, see
"Files moved or renamed" in [MAINTENANCE.md](MAINTENANCE.md)).

### Permissions

The container runs as user id **1000** (the `node` user), not as root.

- **The share** only needs to be *readable* by uid 1000. If it is an SMB/CIFS or NFS
  mount on the host, mount it with options that let uid 1000 read it (for CIFS, for
  example `uid=1000,gid=1000,file_mode=0444,dir_mode=0555`). The `:ro` in the compose
  file makes it read-only inside the container regardless.
- **The data volume** (`/data`) must be writable by uid 1000. The named volume in the
  example compose file is set up correctly automatically. If you use a host folder
  instead (`DATA_PATH=/srv/family-archive`), run `sudo chown -R 1000:1000 /srv/family-archive`
  once. Alternatively add `user: "<uid>:<gid>"` to the service to run as another user
  that owns both.

## 2. Start it

```bash
docker compose up -d --build
docker compose logs -f
```

The first start prints a **setup code**:

```
  No accounts exist yet. Open the app in your browser and create the first admin account.
  Setup code: 3f9a1c0b2e7d
```

Open the app (see the next step for the address), enter the setup code, and choose the
admin username and password. The code is only shown until the first account exists, and
only someone who can read the server logs can see it.

If you prefer, set `INITIAL_ADMIN_USERNAME` and `INITIAL_ADMIN_PASSWORD` in the compose
file for the first start instead, then remove them.

## 3. Reverse proxy and HTTPS

The app listens on port 8080 over plain HTTP. Put your reverse proxy in front of it.
**HTTPS matters here**: browsers only allow installing the app on a phone's home screen
(PWA) over HTTPS, and sign-in cookies are marked `Secure` automatically when the proxy
says the request came over HTTPS.

The proxy must pass the original `Host` and `X-Forwarded-Proto` headers. Most do this by
default.

Caddy:

```
family.example.home {
    reverse_proxy 127.0.0.1:8080
}
```

nginx:

```nginx
server {
    listen 443 ssl;
    server_name family.example.home;
    # ssl_certificate ...; ssl_certificate_key ...;
    client_max_body_size 200m;   # GEDCOM imports

    location / {
        proxy_pass http://127.0.0.1:8080;
        proxy_set_header Host $host;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
    }
}
```

Traefik and Nginx Proxy Manager work the same way: forward to port 8080.

If the proxy runs on the same machine, set `HOST_PORT=127.0.0.1:8080` so the app can
only be reached through the proxy. If the proxy
is on another machine, set `TRUST_PROXY` to that machine's IP address (see below; the compose file passes
`TRUST_PROXY` through from your `.env`) so
nobody else on the network can pretend to be the proxy.

For an internal-only address with no public certificate, you can use your own
certificate authority (Caddy's `tls internal`, step-ca, or your NAS's built-in one) and
install its root certificate on the family's devices. Without HTTPS everything still
works in a browser; only "install as app" and the `Secure` cookie flag are lost.

## 4. Import your tree

Go to **Settings → Trees & backups → Import a GEDCOM file**, pick the `.ged` file
(Ancestry: *Trees → Tree settings → Export tree*), and give the tree a name. Repeat for
each tree.

What happens on import:

- The file is converted to GEDCOM 7. Dates, notes and media are normalised, and
  anything the converter doesn't recognise (for example Ancestry's `_APID` tags) is kept
  as-is rather than dropped. A list of conversion notes is shown afterwards.
- The original file is kept unchanged as `original-import.ged` next to the tree.
- Ancestry's media links point to ancestry.com, or to paths on the computer that made
  the export, so they can't be shown here. They're kept as references, and you link
  the real files from your share instead (Archive → Unlinked).

## 5. Add people

**Settings → Users → Add user.** Viewers can browse everything; editors can also edit
trees, link files and tag faces; admins can also import and delete trees, restore
history and manage users. Every user can see every tree.

## 6. Install on phones and computers

Once it is served over HTTPS:

- **iPhone/iPad (Safari):** Share → *Add to Home Screen*.
- **Android (Chrome):** menu → *Install app*.
- **Desktop Chrome/Edge:** the install icon in the address bar.

The installed app caches only the app itself, never family data or files. It needs the
server to be reachable (at home, or through your VPN) to show anything.

## Configuration reference

All settings are environment variables on the container. The defaults suit the Docker
image.

| Variable | Default | What it does |
|---|---|---|
| `DATA_DIR` | `/data` | Where trees, history, accounts and the thumbnail cache live. |
| `LIBRARY_DIR` | `/library` | The archive folder (your share). Only ever read. |
| `PORT` | `8080` | Port to listen on inside the container. |
| `HOST` | `0.0.0.0` | Interface to listen on. |
| `TRUST_PROXY` | `true` | Trust `X-Forwarded-*` headers. `true` trusts any proxy; set an IP address or subnet (e.g. `192.168.1.10` or `172.16.0.0/12`) to trust only your proxy; `false` if there is no proxy. |
| `SECURE_COOKIES` | `auto` | `auto` marks the sign-in cookie `Secure` when the request came over HTTPS. `true`/`false` forces it. |
| `SESSION_DAYS` | `30` | How long a sign-in lasts without use. Each visit extends it. |
| `RESCAN_MINUTES` | `15` | How often to look for new files on the share. `0` turns it off (there is also a rescan button). |
| `INITIAL_ADMIN_USERNAME` / `INITIAL_ADMIN_PASSWORD` | – | Creates the first admin on first start, instead of the setup code. Remove afterwards. |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error` or `silent`. |
