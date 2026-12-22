# Family Archive

A private, self-hosted family tree that sits on top of your own file share.

- **Family tree** you can pan, zoom and pinch, with photo, name and dates on every card.
- **Profiles** with life events, a free-text "About" section, family links and every
  photo and document linked to the person.
- **Archive browser** over the share: every file, who is linked to it, and an
  **Unlinked** filter so you can work through what is left. Folder cards show how many
  files in each folder are still unlinked.
- **Viewer** for photos (zoom, face tags), PDFs and short videos, with previous/next
  through the folder you came from.
- **Face tags and facial recognition**: say who someone is in one photo, and the app looks
  for them in all the others. You confirm every match. Runs entirely on your server.
- **Several trees** (for example yours and a relative's), all visible to every user.
- **Users** with admin, editor and viewer roles.
- **Installs as an app** on phones and computers (PWA), and works on any screen size.
- **GEDCOM in, GEDCOM out**: import from Ancestry and others, download GEDCOM 7 or
  5.5.1 at any time, plus a zip copy that works without this app.

## Your data stays readable without this app

The design goal is that in 50 years, when this software no longer runs, nothing is lost.

| What | Where | Format |
|---|---|---|
| Each family tree | `/data/trees/<tree>/tree.ged` | **GEDCOM 7**, the open genealogy standard. Plain UTF-8 text. |
| Links from people to files | inside the same `.ged` file | `OBJE` records with paths relative to the archive folder |
| Face tags | inside the same `.ged` file | GEDCOM 7 `CROP` rectangles |
| Earlier versions | `/data/trees/<tree>/history/` | dated GEDCOM copies |
| The file as first imported | `/data/trees/<tree>/original-import.ged` | unchanged |
| Photos and documents | **your share, untouched** | the app mounts it read-only |
| User accounts, thumbnail cache | `/data/app.sqlite`, `/data/cache/` | disposable app state, not family history |

There is no second copy of the family data in a database: the GEDCOM file *is* the
data, and the app reads and writes it directly. See [docs/DATA.md](docs/DATA.md).

## Getting started

```bash
docker compose up -d --build
```

Then follow [docs/INSTALL.md](docs/INSTALL.md): mounting the share, the reverse proxy
(HTTPS is needed to install the app on phones), creating the first admin and importing
your GEDCOM file.

## Documentation

- [docs/INSTALL.md](docs/INSTALL.md): setup, reverse proxy, first run, configuration
- [docs/DATA.md](docs/DATA.md): how trees, links and face tags are stored, and how to
  use them without this app
- [docs/MAINTENANCE.md](docs/MAINTENANCE.md): backups, updates, what can go wrong,
  and what keeping this running really takes

## Development

```bash
npm ci
npm run dev        # API on :3000 and the web app on :5173 with fictional sample data
npm test
npm run build && npm start
```

TypeScript throughout: a Fastify server (`server/`) and a React app (`web/`). The sample
data in `sample/` and `.dev-data/` is entirely fictional; see
[docs/MAINTENANCE.md](docs/MAINTENANCE.md#working-on-the-code).
