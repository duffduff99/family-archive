/**
 * Conversion between GEDCOM 5.5.1 (what Ancestry and most programs export) and GEDCOM 7
 * (what this app stores). Both directions keep unknown and vendor-specific data.
 */
import { normalizeDate } from './dates.js';
import {
  fileUriToLegacy,
  legacyFileToUri,
  legacyFormToMediaType,
  mediaTypeForPath,
  mediaTypeToLegacyForm,
} from './paths.js';
import { child, type GedcomDoc, type GNode, node, VOID, walk } from './types.js';

export const APP_SYSTEM_ID = 'FAMILY-ARCHIVE';
export const APP_NAME = 'Family Archive';

// ---------------------------------------------------------------------------
// Header

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

export function gedcomToday(d = new Date()): string {
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

let appVersionForHead = 'unknown';
/** The app version written to HEAD.SOUR.VERS of every file this app saves. */
export function setGedcomAppVersion(v: string): void {
  appVersionForHead = v;
}

/** Rebuild HEAD for the target version, keeping SUBM, COPR, LANG, PLAC and NOTE. */
export function stampHead(doc: GedcomDoc, version: '7' | '5.5.1', appVersion = appVersionForHead): void {
  const keep = doc.head.children.filter((c) => ['SUBM', 'COPR', 'LANG', 'PLAC', 'NOTE', 'SNOTE'].includes(c.tag));
  const gedc = version === '7' ? node('GEDC', undefined, [node('VERS', '7.0')]) : node('GEDC', undefined, [node('VERS', '5.5.1'), node('FORM', 'LINEAGE-LINKED')]);
  const children: GNode[] = [gedc];
  if (version === '7') {
    const schma = child(doc.head, 'SCHMA');
    if (schma) children.push(schma);
  }
  children.push(node('SOUR', APP_SYSTEM_ID, [node('VERS', appVersion), node('NAME', APP_NAME)]));
  children.push(node('DATE', gedcomToday()));
  if (version === '5.5.1') children.push(node('CHAR', 'UTF-8'));
  for (const k of keep) {
    if (version === '5.5.1' && k.tag === 'SNOTE') continue;
    children.push(k);
  }
  doc.head = { tag: 'HEAD', children };
}

// ---------------------------------------------------------------------------
// 5.5.1 -> 7

export function upgradeTo7(doc: GedcomDoc, warnings: string[]): void {
  const used = new Set(doc.records.map((r) => r.xref).filter(Boolean) as string[]);
  let mediaSeq = 1;
  const newMediaId = () => {
    while (used.has(`M${mediaSeq}`)) mediaSeq++;
    const id = `M${mediaSeq}`;
    used.add(id);
    return id;
  };
  const newRecords: GNode[] = [];
  let inlineMedia = 0;
  let datePhrases = 0;
  let inlineSources = 0;

  for (const rec of doc.records) {
    if (rec.tag === 'NOTE' && rec.xref) rec.tag = 'SNOTE';
    if (rec.tag === 'OBJE' && rec.xref) upgradeMediaRecord(rec);

    walk(rec, (n, parent) => {
      if (n === rec) return;
      // Pointer NOTE -> SNOTE
      if (n.tag === 'NOTE' && n.pointer) n.tag = 'SNOTE';

      // Embedded media -> a separate OBJE record
      if (n.tag === 'OBJE' && !n.pointer && !n.xref) {
        const id = newMediaId();
        const recordKids = n.children.filter((c) => ['FILE', 'FORM', 'TITL', 'NOTE', 'SNOTE', 'SOUR', 'REFN', '_DATE', '_TEXT'].includes(c.tag));
        const linkKids = n.children.filter((c) => !recordKids.includes(c));
        const mrec: GNode = { tag: 'OBJE', xref: id, children: recordKids };
        upgradeMediaRecord(mrec);
        newRecords.push(mrec);
        n.pointer = id;
        n.children = linkKids;
        inlineMedia++;
      }

      // Source citation without a source record -> @VOID@ with the text as a note
      if (n.tag === 'SOUR' && !n.pointer && parent && n.value !== undefined) {
        const text = n.value;
        delete n.value;
        n.pointer = VOID;
        n.children.unshift(node('NOTE', text));
        inlineSources++;
      }

      if (n.tag === 'DATE' && n.value !== undefined && parent?.tag !== 'HEAD') {
        const nd = normalizeDate(n.value);
        if (nd.value) n.value = nd.value;
        else delete n.value;
        if (nd.phrase && !child(n, 'PHRASE')) {
          n.children.unshift(node('PHRASE', nd.phrase));
          datePhrases++;
        }
      }
      if (n.tag === 'PEDI' && n.value) {
        const v = n.value.trim().toUpperCase();
        if (['BIRTH', 'ADOPTED', 'FOSTER', 'SEALING'].includes(v)) n.value = v;
        else {
          n.children.push(node('PHRASE', n.value));
          n.value = 'OTHER';
        }
      }
      if (n.tag === 'TYPE' && parent?.tag === 'NAME' && n.value) {
        const v = n.value.trim().toUpperCase();
        if (['AKA', 'BIRTH', 'IMMIGRANT', 'MAIDEN', 'MARRIED', 'PROFESSIONAL'].includes(v)) n.value = v;
        else {
          n.children.push(node('PHRASE', n.value));
          n.value = 'OTHER';
        }
      }
      if (n.tag === 'SEX' && n.value) {
        const v = n.value.trim().toUpperCase().charAt(0);
        n.value = ['M', 'F', 'X', 'U'].includes(v) ? v : 'U';
      }
      if (n.tag === 'EMAI' || n.tag === '_EMAIL') n.tag = 'EMAIL';
      if (n.tag === 'RELA' && parent?.tag === 'ASSO') {
        n.tag = 'ROLE';
        const v = (n.value ?? '').trim();
        n.value = 'OTHER';
        if (v) n.children.push(node('PHRASE', v));
      }
    });
    // Ancestry marks preferred photos with "_PRIM Y"; GEDCOM 7 treats the first OBJE link as preferred.
    preferPrimaryMedia(rec);
  }
  doc.records.push(...newRecords);

  if (inlineMedia) warnings.push(`${inlineMedia} embedded media references were turned into media records.`);
  if (inlineSources) warnings.push(`${inlineSources} source citations without a source record were kept as notes.`);
  if (datePhrases) warnings.push(`${datePhrases} dates were not in a standard form; their original wording was kept as a date phrase.`);
  stampHead(doc, '7');
}

function upgradeMediaRecord(rec: GNode): void {
  // GEDCOM 5.5 put FORM and TITL directly under OBJE; 5.5.1 puts them under FILE.
  const recForm = child(rec, 'FORM');
  const recTitl = child(rec, 'TITL');
  const files = rec.children.filter((c) => c.tag === 'FILE');
  if (files.length === 0 && recForm) {
    // Some files have no FILE at all (e.g. BLOB-era data). Keep the record as is.
    return;
  }
  for (const f of files) {
    if (f.value) f.value = legacyFileToUri(f.value);
    let form = child(f, 'FORM') ?? (recForm ? structuredClone(recForm) : undefined);
    const mediaType = form?.value ? legacyFormToMediaType(form.value) : mediaTypeForPath(f.value ?? '');
    if (!form) {
      form = node('FORM', mediaType);
      f.children.unshift(form);
    } else {
      form.value = mediaType;
      if (!f.children.includes(form)) f.children.unshift(form);
    }
    const type = child(form, 'TYPE') ?? child(form, 'MEDI');
    if (type) {
      const original = (type.value ?? '').trim();
      const v = original.toUpperCase();
      const known = ['AUDIO', 'BOOK', 'CARD', 'ELECTRONIC', 'FICHE', 'FILM', 'MAGAZINE', 'MANUSCRIPT', 'MAP', 'NEWSPAPER', 'PHOTO', 'TOMBSTONE', 'VIDEO'];
      type.tag = 'MEDI';
      if (known.includes(v)) type.value = v;
      else {
        type.value = 'OTHER';
        if (original) type.children.push(node('PHRASE', original));
      }
    }
    if (recTitl && !child(f, 'TITL')) f.children.push(structuredClone(recTitl));
  }
  rec.children = rec.children.filter((c) => c !== recForm && c !== recTitl);
}

function preferPrimaryMedia(rec: GNode): void {
  const links = rec.children.filter((c) => c.tag === 'OBJE' && c.pointer);
  const primary = links.find((l) => l.children.some((c) => c.tag === '_PRIM' && /^y/i.test(c.value ?? '')));
  if (primary && links[0] !== primary) {
    rec.children.splice(rec.children.indexOf(primary), 1);
    const firstIdx = rec.children.indexOf(links[0]);
    rec.children.splice(firstIdx, 0, primary);
  }
}

// ---------------------------------------------------------------------------
// 7 -> 5.5.1 (for exporting to other programs)

const SEVEN_ONLY_TAGS = new Set(['UID', 'CREA', 'EXID', 'NO', 'INIL', 'SDATE', 'TRAN', 'MIME', 'PHRASE', 'CROP', 'SCHMA', 'INIT']);

export function downgradeTo551(source: GedcomDoc): GedcomDoc {
  const doc: GedcomDoc = structuredClone(source);
  for (const rec of doc.records) {
    if (rec.tag === 'SNOTE' && rec.xref) rec.tag = 'NOTE';
    if (rec.tag === 'OBJE' && rec.xref) {
      for (const f of rec.children.filter((c) => c.tag === 'FILE')) {
        if (f.value) f.value = fileUriToLegacy(f.value);
        const form = child(f, 'FORM');
        if (form?.value) form.value = mediaTypeToLegacyForm(form.value);
        const medi = form ? child(form, 'MEDI') : undefined;
        if (medi) {
          medi.tag = 'TYPE';
          medi.value = medi.value === 'OTHER' ? child(medi, 'PHRASE')?.value ?? 'other' : (medi.value ?? '').toLowerCase();
          medi.children = medi.children.filter((c) => c.tag !== 'PHRASE');
        }
      }
    }
    walk(rec, (n, parent) => {
      if (n === rec) return;
      if (n.tag === 'SNOTE' && n.pointer) n.tag = 'NOTE';
      if (n.tag === 'DATE') {
        const phrase = child(n, 'PHRASE')?.value;
        n.children = n.children.filter((c) => c.tag !== 'PHRASE');
        if (phrase) {
          if (!n.value) n.value = `(${phrase})`;
          else if (!/^(ABT|CAL|EST|BEF|AFT|BET|FROM|TO)\b/.test(n.value)) n.value = `INT ${n.value} (${phrase})`;
        }
        if (n.value) n.value = n.value.replace(/\b(JULIAN|HEBREW|FRENCH_R|GREGORIAN) /g, (_m, c: string) => `@#D${c === 'FRENCH_R' ? 'FRENCH R' : c}@ `).replace(/ BCE\b/g, ' B.C.');
      }
      if (n.tag === 'PEDI' && n.value) {
        const phrase = child(n, 'PHRASE')?.value;
        n.children = n.children.filter((c) => c.tag !== 'PHRASE');
        n.value = n.value === 'OTHER' ? phrase ?? 'birth' : n.value.toLowerCase();
      }
      if (n.tag === 'TYPE' && parent?.tag === 'NAME' && n.value) {
        const phrase = child(n, 'PHRASE')?.value;
        n.children = n.children.filter((c) => c.tag !== 'PHRASE');
        n.value = n.value === 'OTHER' ? phrase ?? 'other' : n.value.toLowerCase();
      }
      if (n.tag === 'ROLE' && parent?.tag === 'ASSO') {
        const phrase = child(n, 'PHRASE')?.value;
        n.tag = 'RELA';
        n.value = n.value === 'OTHER' ? phrase ?? '' : (n.value ?? '').toLowerCase();
        n.children = n.children.filter((c) => c.tag !== 'PHRASE');
      }
      if (n.tag === 'CROP') {
        n.tag = '_CROP';
        return false;
      }
      if (SEVEN_ONLY_TAGS.has(n.tag)) n.tag = '_' + n.tag;
    });
    // Remove @VOID@ pointers, which 5.5.1 does not have.
    stripVoid(rec);
  }
  stampHead(doc, '5.5.1');
  return doc;
}

function stripVoid(n: GNode): void {
  n.children = n.children.flatMap((c) => {
    if (c.pointer === VOID) {
      if (c.tag === 'SOUR') {
        const note = c.children.find((k) => k.tag === 'NOTE' && k.value);
        const rest = c.children.filter((k) => k !== note);
        return [{ tag: 'SOUR', value: note?.value ?? 'Unknown source', children: rest }];
      }
      return [];
    }
    return [c];
  });
  for (const c of n.children) stripVoid(c);
}

