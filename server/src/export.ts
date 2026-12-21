/**
 * The "archive export": a zip with everything needed to understand the family history
 * without this app.
 *
 *   _family-tree/
 *     README.txt
 *     <Tree name>/<Tree name>.ged                  GEDCOM 7 (exactly the file the app uses)
 *     <Tree name>/<Tree name> (GEDCOM 5.5.1).ged   for older genealogy programs
 *     site/index.html                              a plain website: open it in any browser
 *
 * Extract it at the top of the archive share, so that "_family-tree" sits next to your
 * folders; the website's links to photos and documents then work offline.
 */
import { strToU8, zipSync, type Zippable } from 'fflate';
import type { GraphPerson, PersonDetail } from './api-types.js';
import { lifespan } from './gedcom/model.js';
import type { Library } from './library.js';
import type { MediaService } from './media.js';
import type { Tree, TreeStore } from './trees.js';

export const EXPORT_FOLDER = '_family-tree';

export async function buildArchiveZip(trees: TreeStore, library: Library, media: MediaService, appVersion: string): Promise<Uint8Array> {
  const files: Zippable = {};
  const add = (path: string, content: string) => {
    files[`${EXPORT_FOLDER}/${path}`] = strToU8(content);
  };
  const list = trees.list();
  const folderNames = uniqueNames(list.map((t) => t.meta.name));
  const now = new Date();

  add('README.txt', readme(list, folderNames, now, appVersion));
  add('site/style.css', CSS);

  const siteTrees: { tree: Tree; folder: string }[] = [];
  list.forEach((t, i) => {
    const folder = folderNames[i];
    add(`${folder}/${folder}.ged`, t.exportGedcom('7'));
    add(`${folder}/${folder} (GEDCOM 5.5.1).ged`, t.exportGedcom('5.5.1'));
    siteTrees.push({ tree: t, folder });
  });

  // Website
  add('site/index.html', page('Family archive', 0, `
    <h1>Family archive</h1>
    <p class="muted">Exported ${esc(now.toDateString())}. This website is a read-only copy; the GEDCOM files next to it hold the same information.</p>
    <ul class="cards">${siteTrees.map(({ tree, folder }) => `<li><a href="${enc(folder)}/index.html"><strong>${esc(tree.meta.name)}</strong><span>${tree.index.persons.size} people</span></a></li>`).join('')}</ul>
    <p><a href="files.html">All files on the archive share, and who is in them</a></p>`));

  for (const { tree, folder } of siteTrees) {
    const people = [...tree.index.persons.keys()].map((id) => tree.index.summary(id)!).sort(byName);
    add(`site/${folder}/index.html`, page(tree.meta.name, 1, `
      <p><a href="../index.html">← All trees</a></p>
      <h1>${esc(tree.meta.name)}</h1>
      <input id="q" type="search" placeholder="Filter by name…" autofocus>
      <ul class="people" id="list">${people.map((p) => `<li data-n="${esc(p.name.toLowerCase())}"><a href="people/${p.id}.html">${esc(p.surname ? `${p.surname}, ${p.given}` : p.name)}</a> <span class="muted">${esc(lifespan(p))}</span></li>`).join('')}</ul>
      <script>
        document.getElementById('q').addEventListener('input', function (e) {
          var q = e.target.value.toLowerCase();
          document.querySelectorAll('#list li').forEach(function (li) { li.style.display = li.dataset.n.indexOf(q) >= 0 ? '' : 'none'; });
        });
      </script>`));

    for (const p of people) {
      const d = tree.index.detail(p.id, tree.id, (path) => library.has(path))!;
      add(`site/${folder}/people/${p.id}.html`, await personPage(d, tree, library, media));
    }
  }

  // Files index
  const allFiles = library.list({ recursive: true, limit: 500, offset: 0 });
  let filesHtml = '';
  for (let offset = 0; offset < allFiles.total; offset += 500) {
    const chunk = offset === 0 ? allFiles : library.list({ recursive: true, limit: 500, offset });
    filesHtml += chunk.files
      .map((f) => {
        const who = f.links.length
          ? f.links.map((l) => `<a href="${enc(folderNames[list.findIndex((t) => t.id === l.treeId)])}/people/${l.personId}.html">${esc(l.personName)}</a>`).join(', ')
          : '<span class="muted">not linked to anyone</span>';
        return `<tr><td><a href="${rootPrefix(1)}${encPath(f.path)}">${esc(f.path)}</a></td><td>${who}</td></tr>`;
      })
      .join('');
  }
  add('site/files.html', page('Files', 0, `
    <p><a href="index.html">← Home</a></p>
    <h1>Files on the archive share</h1>
    <table><thead><tr><th>File</th><th>People</th></tr></thead><tbody>${filesHtml}</tbody></table>`));

  return zipSync(files, { level: 6 });
}

async function personPage(d: PersonDetail, tree: Tree, library: Library, media: MediaService): Promise<string> {
  const depth = 3; // site/<tree>/people/
  const person = (r: { id: string; name: string; lifespan: string }) => `<a href="${r.id}.html">${esc(r.name)}</a> <span class="muted">${esc(r.lifespan)}</span>`;
  let photo = '';
  if (d.photo && library.has(d.photo.path)) {
    const src = rootPrefix(depth) + encPath(d.photo.path);
    if (d.photo.crop) {
      const dims = await media.dimensions(d.photo.path, library.resolveSafe(d.photo.path)).catch(() => undefined);
      if (dims) {
        const scale = 160 / Math.max(d.photo.crop.width, d.photo.crop.height);
        photo = `<div class="photo" style="width:${Math.round(d.photo.crop.width * scale)}px;height:${Math.round(d.photo.crop.height * scale)}px"><img src="${src}" alt="" style="width:${Math.round(dims.width * scale)}px;height:${Math.round(dims.height * scale)}px;margin-left:-${Math.round(d.photo.crop.left * scale)}px;margin-top:-${Math.round(d.photo.crop.top * scale)}px"></div>`;
      }
    }
    photo ||= `<div class="photo"><img src="${src}" alt="" class="fit"></div>`;
  }
  const events = d.events
    .map((e) => `<tr><th>${esc(e.label)}${e.type && e.tag !== 'EVEN' ? ` (${esc(e.type)})` : ''}</th><td>${esc(e.date ?? '')}</td><td>${esc([e.value, e.place].filter(Boolean).join(' — '))}${e.note ? `<div class="muted">${nl2br(e.note)}</div>` : ''}</td></tr>`)
    .join('');
  const parents = d.parentFamilies
    .map((f) => `<h3>Parents</h3><ul>${f.parents.map((p) => `<li>${person(p)}</li>`).join('') || '<li class="muted">Unknown</li>'}</ul>${f.siblings.length ? `<h3>Siblings</h3><ul>${f.siblings.map((s) => `<li>${person(s)}</li>`).join('')}</ul>` : ''}`)
    .join('');
  const spouses = d.spouseFamilies
    .map(
      (f) => `<h3>${f.partner ? `With ${person(f.partner)}` : 'Family'}</h3>
      ${f.events.map((e) => `<p class="muted">${esc(e.label)} ${esc(e.date ?? '')} ${esc(e.place ?? '')}</p>`).join('')}
      ${f.children.length ? `<ul>${f.children.map((c) => `<li>${person(c)}</li>`).join('')}</ul>` : ''}`,
    )
    .join('');
  const filesList = d.media
    .map((m) => {
      if (m.file.kind === 'local') {
        const label = m.title || m.file.path;
        return `<li><a href="${rootPrefix(depth)}${encPath(m.file.path)}">${esc(label)}</a>${m.via ? ` <span class="muted">(${esc(m.via)})</span>` : ''}${m.file.exists ? '' : ' <span class="muted">(missing)</span>'}</li>`;
      }
      if (m.file.kind === 'external') return `<li><a href="${esc(m.file.url)}">${esc(m.title || m.file.url)}</a> <span class="muted">(online)</span></li>`;
      return `<li>${esc(m.title || m.file.path)} <span class="muted">(${esc(m.file.path)})</span></li>`;
    })
    .join('');
  const notes = [d.note, ...d.otherNotes].filter(Boolean).map((n) => `<div class="note">${nl2br(n)}</div>`).join('');
  const sources = d.sources.map((s) => `<li>${esc(s.title)}${s.page ? `, ${esc(s.page)}` : ''}${s.via ? ` <span class="muted">(${esc(s.via)})</span>` : ''}</li>`).join('');

  return page(d.name.full, depth - 1, `
    <p><a href="../index.html">← ${esc(tree.meta.name)}</a></p>
    <div class="head">${photo}<div><h1>${esc(d.name.full)}</h1><p class="muted">${esc(d.lifespan)}${d.name.nickname ? ` · “${esc(d.name.nickname)}”` : ''}</p>${d.otherNames.length ? `<p class="muted">Also known as ${esc(d.otherNames.join(', '))}</p>` : ''}</div></div>
    ${events ? `<h2>Life events</h2><table>${events}</table>` : ''}
    ${notes ? `<h2>Notes</h2>${notes}` : ''}
    ${parents || spouses ? `<h2>Family</h2>${parents}${spouses}` : ''}
    ${filesList ? `<h2>Photos and documents</h2><ul>${filesList}</ul>` : ''}
    ${sources ? `<h2>Sources</h2><ul>${sources}</ul>` : ''}`);
}

// ---------------------------------------------------------------------------

/** Relative path from a page at the given depth inside _family-tree/ to the archive root. */
function rootPrefix(depthInsideExport: number): string {
  return '../'.repeat(depthInsideExport + 1);
}

function page(title: string, depth: number, body: string): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title><link rel="stylesheet" href="${'../'.repeat(depth)}style.css"></head>
<body><main>${body}</main></body></html>
`;
}

function readme(trees: Tree[], folders: string[], now: Date, appVersion: string): string {
  return `FAMILY ARCHIVE EXPORT
Exported: ${now.toISOString()}  (Family Archive ${appVersion})

WHAT IS IN THIS FOLDER
${trees.map((t, i) => `  ${folders[i]}/   ${t.index.persons.size} people`).join('\n')}

Each tree folder has two GEDCOM files with the same information:
  "<name>.ged"                    GEDCOM 7.0 - the current standard, and exactly the
                                  file the Family Archive app keeps.
  "<name> (GEDCOM 5.5.1).ged"     GEDCOM 5.5.1 - for older programs that cannot read 7.0.

GEDCOM is the standard file format for family trees. Almost every genealogy program
(Gramps, RootsMagic, Family Tree Maker, MyHeritage, FamilySearch, webtrees...) can import
it. It is also plain text: open it in any text editor to read it.

  site/index.html   A simple website with every person, their family, notes, and links to
                    their photos and documents. Open it in any web browser; no internet
                    or server is needed.

WHERE TO PUT THIS FOLDER
Put the "${EXPORT_FOLDER}" folder at the top of the archive share, next to the other
family folders. Links to photos and documents are written relative to that place (for
example "Mom's Side/Letters/1923 letter.pdf"), so they keep working from there.

HOW LINKS TO FILES ARE RECORDED
Inside the GEDCOM file, each photo or document is a media record (OBJE) with a FILE line
holding its path relative to the top of the archive share. In GEDCOM 7, paths are written
as web-style references, so spaces show as %20 and apostrophes as %27:
    0 @M1@ OBJE
    1 FILE Mom%27s%20Side/Letters/1923%20letter.pdf
    2 FORM application/pdf
A person links to it with "1 OBJE @M1@". When someone was tagged in a group photo, the
link carries the rectangle around them, in pixels:
    1 OBJE @M7@
    2 CROP
    3 TOP 120
    3 LEFT 340
    3 HEIGHT 260
    3 WIDTH 210
The first photo linked to a person is their main (profile) photo.
`;
}

function uniqueNames(names: string[]): string[] {
  const seen = new Map<string, number>();
  return names.map((n) => {
    const base = n.replace(/[\\/:*?"<>|]/g, '-').replace(/\s+/g, ' ').trim() || 'Tree';
    const count = seen.get(base.toLowerCase()) ?? 0;
    seen.set(base.toLowerCase(), count + 1);
    return count ? `${base} (${count + 1})` : base;
  });
}

function byName(a: GraphPerson, b: GraphPerson): number {
  return (a.surname || a.name).localeCompare(b.surname || b.name) || a.given.localeCompare(b.given) || (a.birthYear ?? 0) - (b.birthYear ?? 0);
}

function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

function nl2br(s: string): string {
  return esc(s).replace(/\n/g, '<br>');
}

function enc(seg: string): string {
  return encodeURIComponent(seg);
}

function encPath(p: string): string {
  return p.split('/').map(encodeURIComponent).join('/');
}

const CSS = `
:root { color-scheme: light dark; --fg: #1f2328; --muted: #6b7280; --bg: #fbfaf7; --card: #fff; --line: #e5e1d8; --accent: #7a5c2e; }
@media (prefers-color-scheme: dark) { :root { --fg: #e8e6e1; --muted: #9ca3af; --bg: #17150f; --card: #221f18; --line: #3a352a; --accent: #d4b072; } }
* { box-sizing: border-box; }
body { margin: 0; font: 16px/1.55 Georgia, 'Iowan Old Style', serif; color: var(--fg); background: var(--bg); }
main { max-width: 860px; margin: 0 auto; padding: 32px 20px 80px; }
a { color: var(--accent); }
h1 { font-size: 2rem; margin: .2em 0; } h2 { margin-top: 2em; border-bottom: 1px solid var(--line); padding-bottom: .2em; }
.muted { color: var(--muted); font-size: .92em; }
table { border-collapse: collapse; width: 100%; } th, td { text-align: left; vertical-align: top; padding: 6px 10px 6px 0; border-bottom: 1px solid var(--line); }
th { white-space: nowrap; font-weight: 600; }
.cards { list-style: none; padding: 0; display: grid; gap: 12px; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); }
.cards a { display: flex; flex-direction: column; padding: 16px; border: 1px solid var(--line); border-radius: 12px; background: var(--card); text-decoration: none; }
.people { columns: 2 260px; padding-left: 1.2em; }
input[type=search] { width: 100%; padding: 10px 12px; font: inherit; border-radius: 8px; border: 1px solid var(--line); background: var(--card); color: var(--fg); }
.head { display: flex; gap: 20px; align-items: center; flex-wrap: wrap; }
.photo { width: 160px; height: 160px; overflow: hidden; border-radius: 12px; background: var(--line); flex: none; }
.photo img { display: block; } .photo img.fit { width: 100%; height: 100%; object-fit: cover; }
.note { white-space: normal; background: var(--card); border: 1px solid var(--line); border-radius: 10px; padding: 12px 16px; margin: 8px 0; }
`;
