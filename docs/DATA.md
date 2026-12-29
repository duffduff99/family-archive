# How your family data is stored

Family Archive keeps **no second copy** of your family history. Each tree is one
standard GEDCOM 7 file, which the app reads at start-up and rewrites (safely) after
every change. If the app disappeared tomorrow, that file and your share would still hold
everything.

## Files in the data volume

```
/data
├── trees/
│   └── hartley-family-dcd4/
│       ├── tree.ged              ← the tree: GEDCOM 7, UTF-8 text
│       ├── tree.json             ← display name, home person, import date
│       ├── original-import.ged   ← the file you imported, byte for byte
│       └── history/
│           ├── 2026-12-21T20-40-22Z.ged   ← earlier versions (UTC time)
│           └── ...
├── trash/                        ← deleted trees are moved here, not erased
├── app.sqlite                    ← user accounts and sign-ins only
├── faces.sqlite                  ← facial recognition; can be deleted and rebuilt
└── cache/                        ← thumbnails; safe to delete at any time
```

- **`tree.ged`** is the only file that matters for the family history. Writes go to a
  temporary file which is then renamed over the old one, so a power cut can't leave
  a half-written tree.
- **History:** before a change is saved, the previous version is copied into `history/`,
  at most once every 30 minutes, and the latest 200 copies are kept. You can download
  or restore any of them in *Settings → Trees & backups → History*. Restoring also
  saves the current version first.
- **`app.sqlite`** holds users, password hashes (scrypt), sign-in sessions and cached
  image sizes. It contains no family data. If you lose it, you lose only the accounts:
  the app prints a new setup code and the trees are untouched.
- **`faces.sqlite`** holds what facial recognition worked out (see
  [MAINTENANCE.md](MAINTENANCE.md#facial-recognition)). Who is in a photo is never
  recorded only there: confirmed faces are saved in `tree.ged`.
- **Editing `tree.ged` by hand** while the app runs is detected: the app refuses to
  save over a file that changed underneath it, and loads the new version when restarted.

## How a linked file looks in the GEDCOM

Linking a photo to a person adds a multimedia record and a link from the person:

```
0 @I2@ INDI
1 NAME Robert /Hartley/
1 OBJE @M13@
2 CROP
3 TOP 243
3 LEFT 396
3 HEIGHT 207
3 WIDTH 204
...
0 @M13@ OBJE
1 FILE Dad%27s%20Side/Hartley/Portraits/hartley-family-1962.jpg
2 FORM image/jpeg
```

- **`FILE`** is the path **relative to the archive folder** (the share mounted at
  `/library`). GEDCOM 7 requires file paths to be written as URLs, so spaces become
  `%20` and apostrophes `%27`. Decoded, this is
  `Dad's Side/Hartley/Portraits/hartley-family-1962.jpg`.
- **`CROP`** (a standard GEDCOM 7 structure) is the face tag: a rectangle in pixels of
  the original image, measured after applying the photo's rotation (EXIF orientation).
  The photo itself is never modified.
- **Profile picture:** the first photo linked to a person is their picture. "Use as
  profile photo" moves that link to the top. Ancestry's `_PRIM` marker is honoured on
  import.
- One file linked to several people is one `OBJE` record with several links, each with
  its own `CROP`.

The archive browser's "who is linked to this file" view is worked out from these
records when the app starts; it isn't stored anywhere else.

## Using your data without this app

**From the GEDCOM file.** Any program that reads GEDCOM 7 can open `tree.ged`. Not
every genealogy program reads version 7 yet, so check the one you want to use. For that
reason the app can also export **GEDCOM 5.5.1**, which nearly everything reads. In the
5.5.1 export, face tags are kept as `_CROP`, which other programs ignore. Use the
GEDCOM 7 file as your master copy. GEDCOM is plain text: even with no genealogy program
at all, it can be read in a text editor.

**From the archive copy.** *Settings → Trees & backups → Download archive copy* gives a
zip. Unzip it into the top of your share and you get:

```
_family-tree/
├── README.txt                       ← explains everything below
├── Hartley family/
│   ├── Hartley family.ged           ← GEDCOM 7
│   └── Hartley family (GEDCOM 5.5.1).ged
└── site/
    ├── index.html                   ← open in any browser, no server needed
    ├── Hartley family/index.html    ← everyone, with links to profiles
    ├── Hartley family/people/*.html ← one page per person, linking their files
    └── files.html                   ← every file and who it is linked to
```

The pages link straight to the files on the share with relative links, so they keep
working wherever the share is copied, as long as `_family-tree` stays at its top. The
copy contains everything, including details of living people, so it is exactly as
private as the share itself.

Do this after a big round of edits, and the share holds a complete, app-independent
record.

## What the import changes

Ancestry and most programs export GEDCOM 5.5.1. On import the file is converted to
GEDCOM 7:

- Dates are normalised (`abt. 1855` → `ABT 1855`, `1855-03-14` → `14 MAR 1855`). Dates
  that can't be understood keep their original wording as a GEDCOM 7 `PHRASE`.
- Notes, sources and media are restructured where version 7 requires it. Inline media
  becomes media records, Windows paths become `file:///` URLs, and `@@` escapes are
  undone.
- Unknown or program-specific tags (Ancestry's `_APID`, `_MILT` and others) are kept
  unchanged.
- The original file is kept as `original-import.ged`, so nothing is lost if the
  conversion got something wrong.
