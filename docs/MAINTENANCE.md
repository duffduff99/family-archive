# Maintaining Family Archive

This is custom software with one owner: you. This page explains what that involves,
what to do regularly, and what to do when something goes wrong.

## The honest summary

- **Size:** about 10,000 lines of TypeScript (4,000 server, 6,000 web app) plus tests,
  with 11 runtime libraries. Small enough to understand and to hand to an AI assistant
  or a developer with the code.
- **Effort while it runs on your home network:** roughly an hour or two, a few times a
  year: rebuild for security updates, glance at the CI result, check a backup.
- **Bigger tasks, every few years:** move to a newer Node.js version before the current
  one loses support (Node 26 is supported until **April 2029**), and occasionally a
  library's major version needs small code changes. Budget an afternoon each time.
- **If you stop maintaining it,** nothing is lost: the trees are standard GEDCOM files and
  the photos never left the share. The *Download archive copy* export
  ([DATA.md](DATA.md)) gives you browsable HTML pages that need no software at all, and
  Gramps or webtrees can import the GEDCOM files if you want another app later.
- **Not built for the open internet.** It has solid basics (below), but no two-factor
  sign-in or audit log. Keep it on your home network, and use a VPN such as WireGuard or
  Tailscale to reach it from outside.

## Backups

**What to back up:** the `/data` volume. Everything in it except `cache/` matters, and
`trees/` matters most. `faces.sqlite` can be left out: running facial
recognition again rebuilds it, except for your "no, not them" answers. The share is backed up however you already back it up.

Find where Docker keeps the named volume:

```bash
docker volume inspect family-archive_family-archive-data --format '{{ .Mountpoint }}'
```

A simple nightly copy (run as root, for example from cron):

```bash
tar -czf /backups/family-archive-$(date +%F).tar.gz \
  -C "$(docker volume inspect family-archive_family-archive-data --format '{{ .Mountpoint }}')" \
  --exclude=./cache .
```

Copying while the app runs is safe for the trees, which are only ever replaced whole.
The accounts database might be caught mid-write, but it holds only accounts and can be
recreated (see "Locked out" below).

Also, after a round of edits, use **Settings → Trees & backups → Download archive copy**
and unzip it into the top of the share. That puts the GEDCOM files and a browsable copy
of the tree next to the photos, so the share on its own is a complete record.

**Test a restore** once: unpack a backup into a scratch folder and open `tree.ged` in a
text editor or another genealogy program.

## Restoring

- **One tree to an earlier state:** *Settings → Trees & backups → History → Restore.*
- **Everything:** stop the app, put the backed-up files back into the volume, start it:

  ```bash
  docker compose down
  # copy the backup contents into the volume's Mountpoint (see above)
  docker compose up -d
  ```

- **A single tree file by hand:** stop the app, replace `trees/<tree>/tree.ged`
  (any GEDCOM 7 or 5.5.1 file works; 5.5.1 is converted on start), start it again.

## Updating

To update the app after pulling new code, or monthly to pick up security fixes in the
operating system layer:

```bash
cd family-archive
git pull
docker compose build --pull
docker compose up -d
```

`--pull` fetches the newest Node.js and Debian base image. Your data volume is untouched
by rebuilds.

Every push to GitHub runs the checks in `.github/workflows/ci.yml`: type checks, tests,
a production build, building the Docker image and starting it. Look for the green tick
on the commit before deploying.

## Keeping the code healthy

**Library updates** (from the repository folder, with Node.js 22 or newer installed):

```bash
npm outdated              # what is behind
npm update                # safe updates within the same major versions
npm audit                 # known vulnerabilities
npm test && npm run build # make sure nothing broke
```

Commit the updated `package-lock.json` and push; CI checks the rest. Major-version
updates (the first number changes) can need code changes: do them one library at a
time.

**Node.js versions.** The Docker image uses Node.js 26, supported until 30 April 2029.
Around October 2028, change `ARG NODE_VERSION=26` in the `Dockerfile` (and
`node-version` in the CI file) to the next even-numbered version, then rebuild and test.
The libraries that contain compiled code (`sharp` for images, `onnxruntime-node` for facial recognition, `better-sqlite3` for
accounts) are the ones most likely to need updating at the same time.

**Install scripts are disabled** (`.npmrc`, and `--ignore-scripts` in the Dockerfile):
no library can run code when it is installed. Every current dependency ships ready-made
binaries, so nothing needs compiling. If a future library needs an install script,
you'll see an error mentioning `node-gyp` or a missing binary; it's better to pick a
library that doesn't need one.

## When something goes wrong

**Locked out (forgot the password).** Another admin can set a new password in *Settings →
Users*. If there is no other admin:

```bash
docker compose down
# delete app.sqlite (and app.sqlite-wal / app.sqlite-shm) from the data volume
docker compose up -d
docker compose logs | grep "Setup code"
```

This removes all user accounts and nothing else. Trees, history and links are untouched.
Create the admin again with the new setup code, then re-add the other users.

**Files moved or renamed on the share.** Links are paths, so a moved file shows as
missing. *Settings → Trees & backups* shows a warning with a **Review** button. Pick the
file's new location there and every link to it is updated. Bulk moves are easier to fix
in the GEDCOM file itself: stop the app, use find-and-replace on the `FILE` lines in
`tree.ged` (remember `%20` for spaces), and start it again.

**The archive is empty or shows an error.** The container can't read the share. Check
with:

```bash
docker exec family-archive ls /library
```

If that fails, the mount path in `docker-compose.yml` is wrong or uid 1000 can't read the
files (see Permissions in [INSTALL.md](INSTALL.md)).

**New files don't appear.** The share is rescanned every 15 minutes; press the refresh
button in the Archive to rescan now.

**PDF thumbnails are missing.** They're rendered with `pdftoppm` (poppler), which is in
the Docker image. Outside Docker, install `poppler-utils`. PDFs still open in the viewer
without it.

**The app looks broken right after an update.** The installed app may still be showing
the previous version from its cache. Reload the page (or close and reopen the app);
it picks up the new version automatically.

**"Install app" isn't offered on a phone.** The site must be served over HTTPS (see
[INSTALL.md](INSTALL.md#3-reverse-proxy-and-https)).

## Security notes

What it does:

- Passwords are stored as scrypt hashes; sign-in is rate-limited (10 attempts per 5
  minutes per address) and doesn't reveal whether a username exists.
- Sign-in cookies are `HttpOnly`, `SameSite=Lax`, and `Secure` over HTTPS. Changing a
  password or disabling a user signs them out everywhere.
- Every change request must carry a custom header and come from the same site, which
  blocks cross-site request forgery. A strict Content-Security-Policy blocks injected
  scripts.
- The share is mounted read-only and every file path is checked to stay inside it
  (symbolic links are not followed). The container runs as a non-root user with a
  read-only file system and no extra privileges (see `docker-compose.yml`).
- The service worker caches only the app's own code, never family data or files.

What it doesn't do: two-factor sign-in, email password reset, an audit log of who
changed what (the version history shows *what* changed, not *who*), or per-tree
permissions (every user sees every tree).

## Facial recognition

*Faces → Run facial recognition* looks at every photo (JPG, PNG and other image types, not
PDFs) that is new or changed since the last run. It runs on this server only; no photo or
face data is sent anywhere.

**How it decides.** It learns what someone looks like from their face tags, and from photos
with a single face that are linked to a single person. It then compares every other face with
those. Several tagged photos of a person at different ages help a lot. It only ever
*suggests*: nothing is written to a tree until someone says yes.

**What it gets wrong.** Brothers, sisters, parents and children can look alike to it, and a
child is often not matched to the same person as an adult. Faded, blurry, tiny or side-on
faces are often missed; drawing a box by hand always works. "Strong match" means a similarity
of 0.55 or more and "possible match" 0.40 or more. The limits are at the top of
`server/src/faces/matching.ts` if you find it too eager or too shy.

**What it stores.** `faces.sqlite` in the data volume holds where faces are, a "face print"
(128 numbers) for each, and your "no, not them" answers. Face prints are biometric data about
your relatives, so treat backups accordingly. *Settings → Archive → Delete face data* erases
it all; confirmed tags stay in the trees.

**What it needs.** Roughly 0.1-0.5 seconds per photo on a typical PC, and a few hundred MB of
memory while it works (released a few minutes later). Scanning runs on its own thread with at
most half of the processor cores, so the site stays usable.

**The models** are two files in `models/`, part of this repository so that builds never depend
on a download: YuNet (finds faces, MIT) and SFace (face prints, Apache 2.0), both from
[OpenCV's model collection](https://github.com/opencv/opencv_zoo). If you replace one, change
`ENGINE_VERSION` in `server/src/faces/engine.ts` so that every photo is looked at again.

## Working on the code

```bash
npm ci
npm run sample-data   # fictional tree and files in sample/ and .dev-data/ (done automatically by dev)
npm run dev           # API on http://localhost:3000, app on http://localhost:5173
npm test              # server tests (vitest)
npm run typecheck
npm run build && npm start
```

`npm run dev` starts with an empty data folder in `.dev-data/data`. It prints a setup
code; then import `sample/sample-ancestry-export.ged`.

| Folder | What's in it |
|---|---|
| `server/src/gedcom/` | GEDCOM reading, writing, 5.5.1 ↔ 7 conversion, the in-memory model and all tree edits |
| `server/src/trees.ts` | Saving trees safely, history, import |
| `server/src/library.ts` | Scanning the share, file listing, "who is linked" |
| `server/src/media.ts` | Thumbnails and previews (sharp, pdftoppm) |
| `server/src/faces/` | Facial recognition: engine, worker thread, matching, storage |
| `server/src/export.ts` | The archive copy zip and its HTML pages |
| `server/src/routes/` | The HTTP API |
| `server/test/` | Tests, including the full API against fictional sample data |
| `web/src/pages/` | One file per screen |
| `web/src/tree/` | Family tree layout and chart |
| `web/src/viewer/` | Photo viewer, PDF viewer |
| `scripts/` | Dev runner, sample data and icon generators |

All sample people, places and files are invented. Keep real family data out of the
repository: it belongs in the data volume and on the share.
