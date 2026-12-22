/**
 * Changes to a GEDCOM 7 document. Every function edits the document in place and leaves
 * any structure it does not touch (sources, vendor tags, notes...) exactly as it was.
 */
import type { Crop, EventInput, NewPersonInput, Sex } from '../api-types.js';
import { gedcomToday } from './convert.js';
import { normalizeDate } from './dates.js';
import { FAMILY_EVENTS, INDIVIDUAL_ATTRIBUTES, INDIVIDUAL_EVENTS } from './model.js';
import { fileUriToRef, mediaTypeForPath, normalizeRelPath, pathToFileUri } from './paths.js';
import { child, childValue, type GedcomDoc, type GNode, node, pointerNode, walk } from './types.js';

export class EditError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

const ATTRIBUTE_TAGS = new Set(Object.keys(INDIVIDUAL_ATTRIBUTES));
const EVENT_ORDER_TAGS = new Set([...Object.keys(INDIVIDUAL_EVENTS), ...Object.keys(INDIVIDUAL_ATTRIBUTES), ...Object.keys(FAMILY_EVENTS)]);

export class TreeEditor {
  constructor(readonly doc: GedcomDoc) {}

  // -------------------------------------------------------------------------
  // Records

  record(id: string, tag?: string): GNode {
    const r = this.doc.records.find((x) => x.xref === id);
    if (!r || (tag && r.tag !== tag)) throw new EditError(`${tag === 'FAM' ? 'Family' : tag === 'INDI' ? 'Person' : 'Record'} ${id} not found`, 404);
    return r;
  }

  private nextId(prefix: string): string {
    let max = 0;
    const re = new RegExp(`^${prefix}(\\d+)$`);
    for (const r of this.doc.records) {
      const m = r.xref ? re.exec(r.xref) : null;
      if (m) max = Math.max(max, Number(m[1]));
    }
    return `${prefix}${max + 1}`;
  }

  private addRecord(rec: GNode): void {
    // Keep records grouped by type, which makes the file easier to read.
    let at = -1;
    for (let i = 0; i < this.doc.records.length; i++) if (this.doc.records[i].tag === rec.tag) at = i;
    if (at >= 0) this.doc.records.splice(at + 1, 0, rec);
    else this.doc.records.push(rec);
  }

  private touch(rec: GNode): void {
    const now = new Date();
    const time = now.toISOString().slice(11, 19) + 'Z';
    const chan = node('CHAN', undefined, [node('DATE', gedcomToday(now), [node('TIME', time)])]);
    const i = rec.children.findIndex((c) => c.tag === 'CHAN');
    if (i >= 0) rec.children[i] = chan;
    else rec.children.push(chan);
  }

  // -------------------------------------------------------------------------
  // People

  createPerson(input: NewPersonInput): string {
    const id = this.nextId('I');
    const rec: GNode = { tag: 'INDI', xref: id, children: [] };
    rec.children.push(buildName(input.given ?? '', input.surname ?? ''));
    rec.children.push(node('SEX', input.sex ?? 'U'));
    if (input.birthDate || input.birthPlace) rec.children.push(buildEvent({ tag: 'BIRT', date: input.birthDate, place: input.birthPlace }));
    if (input.deathDate || input.deathPlace) rec.children.push(buildEvent({ tag: 'DEAT', date: input.deathDate, place: input.deathPlace }));
    this.touch(rec);
    this.addRecord(rec);
    return id;
  }

  updatePerson(
    id: string,
    patch: { given?: string; surname?: string; prefix?: string; suffix?: string; nickname?: string; sex?: Sex; note?: string },
  ): void {
    const p = this.record(id, 'INDI');
    if (['given', 'surname', 'prefix', 'suffix', 'nickname'].some((k) => k in patch)) {
      let name = child(p, 'NAME');
      if (!name) {
        name = node('NAME');
        p.children.unshift(name);
      }
      const current = parseNameValue(name);
      const given = (patch.given ?? current.given).trim();
      const surname = (patch.surname ?? current.surname).trim();
      const suffix = (patch.suffix ?? current.suffix).trim();
      name.value = formatNameValue(given, surname, suffix);
      setPiece(name, 'GIVN', given, patch.given !== undefined);
      setPiece(name, 'SURN', surname, patch.surname !== undefined);
      setPiece(name, 'NSFX', suffix, patch.suffix !== undefined, true);
      if (patch.prefix !== undefined) setPiece(name, 'NPFX', patch.prefix.trim(), true, true);
      if (patch.nickname !== undefined) setPiece(name, 'NICK', patch.nickname.trim(), true, true);
    }
    if (patch.sex !== undefined) {
      const sex = child(p, 'SEX');
      if (sex) sex.value = patch.sex;
      else p.children.splice(1, 0, node('SEX', patch.sex));
    }
    if (patch.note !== undefined) {
      const text = patch.note.replace(/\r\n/g, '\n').trimEnd();
      const existing = p.children.find((c) => c.tag === 'NOTE' && !c.pointer);
      if (existing && text) existing.value = text;
      else if (existing && !text) p.children.splice(p.children.indexOf(existing), 1);
      else if (text) insertBefore(p, node('NOTE', text), ['SOUR', 'OBJE', 'CHAN', 'FAMC', 'FAMS']);
    }
    this.touch(p);
  }

  deletePerson(id: string): void {
    const p = this.record(id, 'INDI');
    const famIds = p.children.filter((c) => (c.tag === 'FAMC' || c.tag === 'FAMS') && c.pointer).map((c) => c.pointer!);
    for (const fid of new Set(famIds)) {
      if (this.doc.records.some((r) => r.xref === fid)) this.removeFromFamily(fid, id);
    }
    this.doc.records.splice(this.doc.records.indexOf(p), 1);
    // Remove any remaining references (associations, etc.).
    for (const r of this.doc.records) removePointers(r, id);
  }

  // -------------------------------------------------------------------------
  // Events

  addEvent(recId: string, input: EventInput): number {
    const rec = this.record(recId);
    assertEventTag(rec, input.tag);
    const ev = buildEvent(input);
    const idx = insertEventNode(rec, ev);
    this.touch(rec);
    return idx;
  }

  updateEvent(recId: string, index: number, expectedTag: string, input: EventInput): void {
    const rec = this.record(recId);
    const ev = rec.children[index];
    if (!ev || ev.tag !== expectedTag) throw new EditError('That event changed since you opened it. Reload and try again.', 409);
    if (input.tag !== ev.tag) {
      assertEventTag(rec, input.tag);
      ev.tag = input.tag;
    }
    applyEventFields(ev, input);
    this.touch(rec);
  }

  deleteEvent(recId: string, index: number, expectedTag: string): void {
    const rec = this.record(recId);
    const ev = rec.children[index];
    if (!ev || ev.tag !== expectedTag) throw new EditError('That event changed since you opened it. Reload and try again.', 409);
    rec.children.splice(index, 1);
    this.touch(rec);
  }

  // -------------------------------------------------------------------------
  // Relationships

  private newFamily(): GNode {
    const fam: GNode = { tag: 'FAM', xref: this.nextId('F'), children: [] };
    this.addRecord(fam);
    return fam;
  }

  private sexOf(id: string): Sex {
    const v = childValue(this.record(id, 'INDI'), 'SEX');
    return v === 'M' || v === 'F' || v === 'X' ? v : 'U';
  }

  private setPartner(fam: GNode, personId: string): void {
    const has = (t: string) => fam.children.some((c) => c.tag === t);
    const sex = this.sexOf(personId);
    let tag: 'HUSB' | 'WIFE';
    if (sex === 'M' && !has('HUSB')) tag = 'HUSB';
    else if (sex === 'F' && !has('WIFE')) tag = 'WIFE';
    else if (!has('HUSB')) tag = 'HUSB';
    else if (!has('WIFE')) tag = 'WIFE';
    else throw new EditError('That family already has two partners.');
    // HUSB comes before WIFE, both before children.
    const link = pointerNode(tag, personId);
    if (tag === 'HUSB') fam.children.unshift(link);
    else {
      const h = fam.children.findIndex((c) => c.tag === 'HUSB');
      fam.children.splice(h + 1, 0, link);
    }
    insertBefore(this.record(personId, 'INDI'), pointerNode('FAMS', fam.xref!), ['OBJE', 'SOUR', 'NOTE', 'SNOTE', 'CHAN'], true);
  }

  private addChildTo(fam: GNode, childId: string): void {
    if (fam.children.some((c) => c.tag === 'CHIL' && c.pointer === childId)) return;
    if (this.partnersOf(fam).includes(childId)) throw new EditError('A person cannot be their own parent.');
    const idx = lastIndex(fam, (c) => c.tag === 'CHIL' || c.tag === 'HUSB' || c.tag === 'WIFE');
    fam.children.splice(idx + 1, 0, pointerNode('CHIL', childId));
    insertBefore(this.record(childId, 'INDI'), pointerNode('FAMC', fam.xref!), ['FAMS', 'OBJE', 'SOUR', 'NOTE', 'SNOTE', 'CHAN'], true);
  }

  private partnersOf(fam: GNode): string[] {
    return fam.children.filter((c) => (c.tag === 'HUSB' || c.tag === 'WIFE') && c.pointer).map((c) => c.pointer!);
  }

  private familiesOf(personId: string, as: 'FAMC' | 'FAMS'): GNode[] {
    const p = this.record(personId, 'INDI');
    return p.children
      .filter((c) => c.tag === as && c.pointer)
      .map((c) => this.doc.records.find((r) => r.xref === c.pointer && r.tag === 'FAM'))
      .filter((f): f is GNode => !!f);
  }

  addParent(childId: string, parentId: string): string {
    if (childId === parentId) throw new EditError('A person cannot be their own parent.');
    this.record(childId, 'INDI');
    this.record(parentId, 'INDI');
    const families = this.familiesOf(childId, 'FAMC');
    if (families.some((f) => this.partnersOf(f).includes(parentId))) throw new EditError('Already a parent of this person.');
    const sex = this.sexOf(parentId);
    const preferred = sex === 'M' ? 'HUSB' : sex === 'F' ? 'WIFE' : undefined;
    // Fill the empty parent slot of the birth family when there is one.
    let fam = families.find((f) => this.partnersOf(f).length < 2 && (!preferred || !f.children.some((c) => c.tag === preferred)));
    if (!fam) {
      // If the new parent already has a single-parent family, use that, otherwise start a new one.
      fam = this.newFamily();
      this.addChildTo(fam, childId);
    }
    this.setPartner(fam, parentId);
    this.touch(fam);
    return fam.xref!;
  }

  addSpouse(personId: string, spouseId: string): string {
    if (personId === spouseId) throw new EditError('A person cannot be their own partner.');
    this.record(spouseId, 'INDI');
    const existing = this.familiesOf(personId, 'FAMS').find((f) => this.partnersOf(f).includes(spouseId));
    if (existing) throw new EditError('These two people are already partners.');
    // Reuse a family where this person has no partner yet (e.g. a single-parent family with children).
    const fam = this.familiesOf(personId, 'FAMS').find((f) => this.partnersOf(f).length === 1) ?? this.newFamily();
    if (!this.partnersOf(fam).includes(personId)) this.setPartner(fam, personId);
    this.setPartner(fam, spouseId);
    this.touch(fam);
    return fam.xref!;
  }

  addChild(parentId: string, childId: string, familyId?: string): string {
    if (parentId === childId) throw new EditError('A person cannot be their own child.');
    this.record(childId, 'INDI');
    let fam: GNode | undefined;
    if (familyId) {
      fam = this.record(familyId, 'FAM');
      if (!this.partnersOf(fam).includes(parentId)) throw new EditError('That family does not belong to this person.');
    } else {
      const fams = this.familiesOf(parentId, 'FAMS');
      fam = fams.length === 1 ? fams[0] : undefined;
      if (!fam) {
        fam = this.newFamily();
        this.setPartner(fam, parentId);
      }
    }
    this.addChildTo(fam, childId);
    this.touch(fam);
    return fam.xref!;
  }

  addSibling(personId: string, siblingId: string): string {
    if (personId === siblingId) throw new EditError('A person cannot be their own sibling.');
    this.record(siblingId, 'INDI');
    let fam = this.familiesOf(personId, 'FAMC')[0];
    if (!fam) {
      fam = this.newFamily();
      this.addChildTo(fam, personId);
    }
    this.addChildTo(fam, siblingId);
    this.touch(fam);
    return fam.xref!;
  }

  removeFromFamily(familyId: string, personId: string): void {
    const fam = this.record(familyId, 'FAM');
    fam.children = fam.children.filter((c) => !((c.tag === 'HUSB' || c.tag === 'WIFE' || c.tag === 'CHIL') && c.pointer === personId));
    const p = this.doc.records.find((r) => r.xref === personId);
    if (p) p.children = p.children.filter((c) => !((c.tag === 'FAMC' || c.tag === 'FAMS') && c.pointer === familyId));
    // A family with only one member left and nothing else recorded is no longer meaningful.
    const members = fam.children.filter((c) => ['HUSB', 'WIFE', 'CHIL'].includes(c.tag) && c.pointer);
    const hasData = fam.children.some((c) => !['HUSB', 'WIFE', 'CHIL', 'CHAN'].includes(c.tag));
    if (members.length === 0 || (members.length === 1 && !hasData)) {
      for (const m of members) {
        const r = this.doc.records.find((x) => x.xref === m.pointer);
        if (r) r.children = r.children.filter((c) => c.pointer !== familyId);
      }
      this.doc.records.splice(this.doc.records.indexOf(fam), 1);
      for (const r of this.doc.records) removePointers(r, familyId);
    } else {
      this.touch(fam);
    }
  }

  // -------------------------------------------------------------------------
  // Media

  findMediaForPath(relPath: string): GNode | undefined {
    const target = normalizeRelPath(relPath);
    return this.doc.records.find((r) => {
      if (r.tag !== 'OBJE') return false;
      const f = childValue(r, 'FILE');
      if (!f) return false;
      const ref = fileUriToRef(f);
      return ref.kind === 'local' && ref.path === target;
    });
  }

  ensureMedia(relPath: string): string {
    const existing = this.findMediaForPath(relPath);
    if (existing) return existing.xref!;
    const path = normalizeRelPath(relPath);
    const rec: GNode = {
      tag: 'OBJE',
      xref: this.nextId('M'),
      children: [node('FILE', pathToFileUri(path), [node('FORM', mediaTypeForPath(path))])],
    };
    this.addRecord(rec);
    return rec.xref!;
  }

  linkMedia(personId: string, relPath: string, crop?: Crop | null): string {
    const p = this.record(personId, 'INDI');
    const mediaId = this.ensureMedia(relPath);
    let link = p.children.find((c) => c.tag === 'OBJE' && c.pointer === mediaId);
    if (!link) {
      link = pointerNode('OBJE', mediaId);
      const last = lastIndex(p, (c) => c.tag === 'OBJE');
      if (last >= 0) p.children.splice(last + 1, 0, link);
      else insertBefore(p, link, ['CHAN']);
    }
    if (crop !== undefined) setCrop(link, crop);
    this.touch(p);
    return mediaId;
  }

  setMediaCrop(personId: string, mediaId: string, crop: Crop | null): void {
    const p = this.record(personId, 'INDI');
    const link = p.children.find((c) => c.tag === 'OBJE' && c.pointer === mediaId);
    if (!link) throw new EditError('This person is not linked to that file.', 404);
    setCrop(link, crop);
    this.touch(p);
  }

  setPrimaryMedia(personId: string, mediaId: string): void {
    const p = this.record(personId, 'INDI');
    const link = p.children.find((c) => c.tag === 'OBJE' && c.pointer === mediaId);
    if (!link) throw new EditError('This person is not linked to that file.', 404);
    const first = p.children.findIndex((c) => c.tag === 'OBJE');
    p.children.splice(p.children.indexOf(link), 1);
    p.children.splice(first, 0, link);
    this.touch(p);
  }

  unlinkMedia(personId: string, mediaId: string): void {
    const p = this.record(personId, 'INDI');
    const before = p.children.length;
    p.children = p.children.filter((c) => !(c.tag === 'OBJE' && c.pointer === mediaId));
    if (p.children.length === before) throw new EditError('This person is not linked to that file directly.', 404);
    this.touch(p);
    this.dropUnusedMedia(mediaId);
  }

  /** Remove a media record nobody points at, if it holds nothing but the file reference. */
  private dropUnusedMedia(mediaId: string): void {
    let used = false;
    for (const r of this.doc.records) {
      walk(r, (n) => {
        if (n.pointer === mediaId) used = true;
        return !used;
      });
      if (used) return;
    }
    const rec = this.doc.records.find((r) => r.xref === mediaId);
    if (!rec) return;
    const trivial = rec.children.every((c) => c.tag === 'FILE' || c.tag === 'CHAN') && rec.children.filter((c) => c.tag === 'FILE').every((f) => f.children.every((k) => k.tag === 'FORM' || k.tag === 'TITL'));
    if (trivial) this.doc.records.splice(this.doc.records.indexOf(rec), 1);
  }
}

// ---------------------------------------------------------------------------
// Helpers

export function buildName(given: string, surname: string, suffix = ''): GNode {
  const n = node('NAME', formatNameValue(given.trim(), surname.trim(), suffix.trim()));
  if (given.trim()) n.children.push(node('GIVN', given.trim()));
  if (surname.trim()) n.children.push(node('SURN', surname.trim()));
  return n;
}

function formatNameValue(given: string, surname: string, suffix: string): string {
  return [given, `/${surname}/`, suffix].filter(Boolean).join(' ');
}

function parseNameValue(n: GNode) {
  const m = /^([^/]*)\/([^/]*)\/?(.*)$/.exec(n.value ?? '');
  return {
    given: childValue(n, 'GIVN') ?? (m ? m[1].trim() : (n.value ?? '').trim()),
    surname: childValue(n, 'SURN') ?? (m ? m[2].trim() : ''),
    suffix: childValue(n, 'NSFX') ?? (m ? m[3].trim() : ''),
  };
}

/** Update a name piece if present; add it when asked to and non-empty; remove it when emptied. */
function setPiece(name: GNode, tag: string, value: string, changed: boolean, addIfMissing = false): void {
  const existing = child(name, tag);
  if (existing) {
    if (!value) name.children.splice(name.children.indexOf(existing), 1);
    else existing.value = value;
  } else if (value && changed && (addIfMissing || tag === 'GIVN' || tag === 'SURN')) {
    name.children.push(node(tag, value));
  }
}

function assertEventTag(rec: GNode, tag: string): void {
  const allowed = rec.tag === 'FAM' ? FAMILY_EVENTS : { ...INDIVIDUAL_EVENTS, ...INDIVIDUAL_ATTRIBUTES };
  if (!allowed[tag]) throw new EditError(`"${tag}" is not a supported ${rec.tag === 'FAM' ? 'family' : 'personal'} event.`);
}

export function buildEvent(input: EventInput): GNode {
  const ev = node(input.tag);
  applyEventFields(ev, input);
  return ev;
}

function applyEventFields(ev: GNode, input: EventInput): void {
  const isAttr = ATTRIBUTE_TAGS.has(ev.tag) && ev.tag !== 'RESI';
  const value = (input.value ?? '').trim();
  // TYPE (required for EVEN and FACT)
  const typeText = (input.type ?? '').trim();
  const typeNode = child(ev, 'TYPE');
  if (typeText) {
    if (typeNode) typeNode.value = typeText;
    else ev.children.unshift(node('TYPE', typeText));
  } else if (typeNode && input.type !== undefined) {
    ev.children.splice(ev.children.indexOf(typeNode), 1);
  }
  // DATE
  if (input.date !== undefined) {
    const nd = normalizeDate(input.date);
    const existing = child(ev, 'DATE');
    if (!nd.value && !nd.phrase) {
      if (existing) ev.children.splice(ev.children.indexOf(existing), 1);
    } else {
      const d = node('DATE', nd.value || undefined);
      if (nd.phrase) d.children.push(node('PHRASE', nd.phrase));
      // Keep a TIME if the date was not really changed.
      const time = existing ? child(existing, 'TIME') : undefined;
      if (time && existing?.value === d.value) d.children.unshift(time);
      if (existing) ev.children[ev.children.indexOf(existing)] = d;
      else ev.children.splice(child(ev, 'TYPE') ? 1 : 0, 0, d);
    }
  }
  // PLAC
  if (input.place !== undefined) {
    const place = input.place.trim();
    const existing = child(ev, 'PLAC');
    if (!place) {
      if (existing) ev.children.splice(ev.children.indexOf(existing), 1);
    } else if (existing) {
      existing.value = place;
    } else {
      const d = ev.children.findIndex((c) => c.tag === 'DATE');
      const t = ev.children.findIndex((c) => c.tag === 'TYPE');
      ev.children.splice(Math.max(d, t) + 1, 0, node('PLAC', place));
    }
  }
  // Payload: attributes carry their value (e.g. the occupation); events say "Y" when they have no details.
  if (isAttr || ev.tag === 'FACT' || ev.tag === 'RESI') {
    if (value) ev.value = value;
    else if (input.value !== undefined) delete ev.value;
  } else {
    const hasDetail = ev.children.some((c) => c.tag === 'DATE' || c.tag === 'PLAC');
    if (hasDetail) delete ev.value;
    else ev.value = 'Y';
  }
}

function insertEventNode(rec: GNode, ev: GNode): number {
  const last = lastIndex(rec, (c) => EVENT_ORDER_TAGS.has(c.tag) || c.tag === 'NAME' || c.tag === 'SEX' || c.tag === 'HUSB' || c.tag === 'WIFE' || c.tag === 'CHIL');
  rec.children.splice(last + 1, 0, ev);
  return last + 1;
}

function lastIndex(n: GNode, pred: (c: GNode) => boolean): number {
  for (let i = n.children.length - 1; i >= 0; i--) if (pred(n.children[i])) return i;
  return -1;
}

/** Insert before the first child with one of the given tags (or at the end). */
function insertBefore(n: GNode, item: GNode, beforeTags: string[], afterSameTag = false): void {
  if (afterSameTag) {
    const last = lastIndex(n, (c) => c.tag === item.tag);
    if (last >= 0) {
      n.children.splice(last + 1, 0, item);
      return;
    }
  }
  const i = n.children.findIndex((c) => beforeTags.includes(c.tag));
  if (i >= 0) n.children.splice(i, 0, item);
  else n.children.push(item);
}

function setCrop(link: GNode, crop: Crop | null): void {
  link.children = link.children.filter((c) => c.tag !== 'CROP');
  if (!crop) return;
  const r = (v: number) => String(Math.max(0, Math.round(v)));
  link.children.unshift(
    node('CROP', undefined, [node('TOP', r(crop.top)), node('LEFT', r(crop.left)), node('HEIGHT', r(crop.height)), node('WIDTH', r(crop.width))]),
  );
}

function removePointers(n: GNode, id: string): void {
  n.children = n.children.filter((c) => c.pointer !== id);
  for (const c of n.children) removePointers(c, id);
}
