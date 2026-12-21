/**
 * Read-only views over a GEDCOM document: people, families, media links.
 * The index is cheap to rebuild and is rebuilt after every change.
 */
import type {
  Crop,
  EventView,
  FileLink,
  GraphFamily,
  GraphPerson,
  MediaLinkView,
  ParentFamilyView,
  PersonDetail,
  PersonRef,
  PhotoRef,
  Sex,
  SourceView,
  SpouseFamilyView,
} from '../api-types.js';
import { dateSortKey, dateYear, formatDate } from './dates.js';
import { fileKind, fileUriToRef } from './paths.js';
import { child, childrenOf, childValue, type GedcomDoc, type GNode, walk } from './types.js';

export const INDIVIDUAL_EVENTS: Record<string, string> = {
  BIRT: 'Birth', CHR: 'Christening', BAPM: 'Baptism', DEAT: 'Death', BURI: 'Burial', CREM: 'Cremation',
  ADOP: 'Adoption', BARM: 'Bar mitzvah', BASM: 'Bat mitzvah', BLES: 'Blessing', CHRA: 'Adult christening',
  CONF: 'Confirmation', FCOM: 'First communion', ORDN: 'Ordination', NATU: 'Naturalization', EMIG: 'Emigration',
  IMMI: 'Immigration', CENS: 'Census', PROB: 'Probate', WILL: 'Will', GRAD: 'Graduation', RETI: 'Retirement',
  EVEN: 'Event',
};
export const INDIVIDUAL_ATTRIBUTES: Record<string, string> = {
  CAST: 'Caste', DSCR: 'Physical description', EDUC: 'Education', IDNO: 'ID number', NATI: 'Nationality',
  NCHI: 'Number of children', NMR: 'Number of marriages', OCCU: 'Occupation', PROP: 'Property', RELI: 'Religion',
  RESI: 'Residence', SSN: 'Social Security number', TITL: 'Title', FACT: 'Fact',
};
export const FAMILY_EVENTS: Record<string, string> = {
  MARR: 'Marriage', DIV: 'Divorce', ENGA: 'Engagement', MARB: 'Marriage banns', MARC: 'Marriage contract',
  MARL: 'Marriage license', MARS: 'Marriage settlement', ANUL: 'Annulment', DIVF: 'Divorce filed',
  CENS: 'Census', RESI: 'Residence', EVEN: 'Event', NCHI: 'Number of children', FACT: 'Fact',
};
/** Common vendor tags that behave like events (Ancestry, Family Tree Maker, Legacy...). */
const VENDOR_EVENT_LABELS: Record<string, string> = {
  _MILT: 'Military service', _MIL: 'Military service', _MILI: 'Military service', _DEG: 'Degree', _ELEC: 'Elected',
  _EMPLOY: 'Employment', _EXCM: 'Excommunicated', _FUN: 'Funeral', _MDCL: 'Medical', _HEIG: 'Height',
  _WEIG: 'Weight', _DNA: 'DNA', _CIRC: 'Circumcision', _DCAUSE: 'Cause of death', _ORIG: 'Origin', _SEPR: 'Separation',
};

export interface MediaRecordInfo {
  id: string;
  fileUri?: string;
  title?: string;
}

interface PersonMediaRef {
  personId: string;
  crop?: Crop;
  direct: boolean;
}

const CURRENT_YEAR = new Date().getFullYear();

export class TreeIndex {
  readonly persons = new Map<string, GNode>();
  readonly families = new Map<string, GNode>();
  readonly media = new Map<string, GNode>();
  readonly notes = new Map<string, GNode>();
  readonly sources = new Map<string, GNode>();
  /** mediaId -> people who reference it (directly, via an event/citation, or via a family they belong to). */
  readonly mediaPeople = new Map<string, PersonMediaRef[]>();
  /** Local archive path -> media record ids that point at it. */
  readonly mediaByPath = new Map<string, string[]>();
  private summaries = new Map<string, GraphPerson>();

  constructor(readonly doc: GedcomDoc) {
    for (const r of doc.records) {
      if (!r.xref) continue;
      if (r.tag === 'INDI') this.persons.set(r.xref, r);
      else if (r.tag === 'FAM') this.families.set(r.xref, r);
      else if (r.tag === 'OBJE') this.media.set(r.xref, r);
      else if (r.tag === 'SNOTE' || r.tag === 'NOTE') this.notes.set(r.xref, r);
      else if (r.tag === 'SOUR') this.sources.set(r.xref, r);
    }
    for (const [id, m] of this.media) {
      const file = childValue(m, 'FILE');
      if (!file) continue;
      const ref = fileUriToRef(file);
      if (ref.kind === 'local') {
        const list = this.mediaByPath.get(ref.path) ?? [];
        list.push(id);
        this.mediaByPath.set(ref.path, list);
      }
    }
    for (const [pid, p] of this.persons) this.collectMediaRefs(pid, p);
    for (const f of this.families.values()) {
      const partners = this.partnersOf(f);
      walk(f, (n) => {
        if (n.tag === 'OBJE' && n.pointer) for (const pid of partners) this.addMediaRef(n.pointer, { personId: pid, direct: false });
      });
    }
  }

  private collectMediaRefs(pid: string, p: GNode): void {
    for (const c of p.children) {
      if (c.tag === 'OBJE' && c.pointer) {
        this.addMediaRef(c.pointer, { personId: pid, crop: readCrop(c), direct: true });
      } else {
        walk(c, (n) => {
          if (n.tag === 'OBJE' && n.pointer) this.addMediaRef(n.pointer, { personId: pid, crop: readCrop(n), direct: false });
        });
      }
    }
  }

  private addMediaRef(mediaId: string, ref: PersonMediaRef): void {
    const list = this.mediaPeople.get(mediaId) ?? [];
    const existing = list.find((r) => r.personId === ref.personId);
    if (existing) {
      if (ref.direct && !existing.direct) Object.assign(existing, ref);
      return;
    }
    list.push(ref);
    this.mediaPeople.set(mediaId, list);
  }

  // -------------------------------------------------------------------------
  // People

  partnersOf(fam: GNode): string[] {
    return fam.children.filter((c) => (c.tag === 'HUSB' || c.tag === 'WIFE') && c.pointer && this.persons.has(c.pointer)).map((c) => c.pointer!);
  }

  childrenOf(fam: GNode): string[] {
    return fam.children.filter((c) => c.tag === 'CHIL' && c.pointer && this.persons.has(c.pointer)).map((c) => c.pointer!);
  }

  summary(id: string): GraphPerson | undefined {
    const cached = this.summaries.get(id);
    if (cached) return cached;
    const p = this.persons.get(id);
    if (!p) return undefined;
    const name = readName(p);
    const birth = firstEvent(p, ['BIRT', 'CHR', 'BAPM']);
    const death = firstEvent(p, ['DEAT', 'BURI', 'CREM']);
    const birthDate = birth ? child(birth, 'DATE') : undefined;
    const deathDate = death ? child(death, 'DATE') : undefined;
    const birthYear = dateYear(birthDate?.value);
    const deathYear = dateYear(deathDate?.value);
    const s: GraphPerson = {
      id,
      name: name.full,
      given: name.given,
      surname: name.surname,
      sex: readSex(p),
      born: birthDate ? prefixed(birth!.tag, formatDate(birthDate.value, childValue(birthDate, 'PHRASE'))) : undefined,
      died: deathDate ? prefixed(death!.tag, formatDate(deathDate.value, childValue(deathDate, 'PHRASE'))) : undefined,
      birthYear,
      deathYear,
      birthPlace: birth ? childValue(birth, 'PLAC') : undefined,
      living: isLiving(p, birthYear),
      photo: this.primaryPhoto(p),
      famc: p.children.filter((c) => c.tag === 'FAMC' && c.pointer && this.families.has(c.pointer)).map((c) => c.pointer!),
      fams: p.children.filter((c) => c.tag === 'FAMS' && c.pointer && this.families.has(c.pointer)).map((c) => c.pointer!),
    };
    if (!s.born) delete s.born;
    if (!s.died) delete s.died;
    this.summaries.set(id, s);
    return s;
  }

  personRef(id: string): PersonRef | undefined {
    const s = this.summary(id);
    if (!s) return undefined;
    return { id, name: s.name, sex: s.sex, lifespan: lifespan(s), photo: s.photo };
  }

  primaryPhoto(p: GNode): PhotoRef | undefined {
    for (const link of p.children) {
      if (link.tag !== 'OBJE' || !link.pointer) continue;
      const m = this.media.get(link.pointer);
      const file = m ? childValue(m, 'FILE') : undefined;
      if (!file) continue;
      const ref = fileUriToRef(file);
      if (ref.kind === 'local' && fileKind(ref.path) === 'image') {
        const crop = readCrop(link);
        return crop ? { path: ref.path, crop } : { path: ref.path };
      }
    }
    return undefined;
  }

  graph(): { people: GraphPerson[]; families: GraphFamily[] } {
    const people = [...this.persons.keys()].map((id) => this.summary(id)!);
    const families: GraphFamily[] = [];
    for (const [id, f] of this.families) {
      const marr = child(f, 'MARR');
      const date = marr ? child(marr, 'DATE') : undefined;
      const gf: GraphFamily = { id, partners: this.partnersOf(f), children: this.sortByBirth(this.childrenOf(f)) };
      if (date) gf.married = formatDate(date.value, childValue(date, 'PHRASE'));
      families.push(gf);
    }
    return { people, families };
  }

  sortByBirth(ids: string[]): string[] {
    return [...ids].sort((a, b) => (this.summary(a)?.birthYear ?? 9999) - (this.summary(b)?.birthYear ?? 9999));
  }

  detail(id: string, treeId: string, fileExists: (path: string) => boolean): PersonDetail | undefined {
    const p = this.persons.get(id);
    const s = this.summary(id);
    if (!p || !s) return undefined;
    const name = readName(p);
    const names = childrenOf(p, 'NAME');

    const events = readEvents(p, { ...INDIVIDUAL_EVENTS, ...INDIVIDUAL_ATTRIBUTES });
    const noteNodes = p.children.filter((c) => c.tag === 'NOTE' && c.value !== undefined);
    const otherNotes = [
      ...noteNodes.slice(1).map((n) => n.value!),
      ...p.children.filter((c) => (c.tag === 'SNOTE' || c.tag === 'NOTE') && c.pointer).map((c) => this.notes.get(c.pointer!)?.value ?? '').filter(Boolean),
    ];

    const parentFamilies: ParentFamilyView[] = [];
    for (const c of p.children) {
      if (c.tag !== 'FAMC' || !c.pointer) continue;
      const f = this.families.get(c.pointer);
      if (!f) continue;
      parentFamilies.push({
        id: c.pointer,
        parents: this.partnersOf(f).map((x) => this.personRef(x)!),
        siblings: this.sortByBirth(this.childrenOf(f).filter((x) => x !== id)).map((x) => this.personRef(x)!),
        pedigree: childValue(c, 'PEDI'),
      });
    }
    const spouseFamilies: SpouseFamilyView[] = [];
    for (const c of p.children) {
      if (c.tag !== 'FAMS' || !c.pointer) continue;
      const f = this.families.get(c.pointer);
      if (!f) continue;
      const partnerId = this.partnersOf(f).find((x) => x !== id);
      spouseFamilies.push({
        id: c.pointer,
        partner: partnerId ? this.personRef(partnerId) : undefined,
        children: this.sortByBirth(this.childrenOf(f)).map((x) => this.personRef(x)!),
        events: readEvents(f, FAMILY_EVENTS),
      });
    }

    const media: MediaLinkView[] = [];
    const seen = new Set<string>();
    let primaryAssigned = false;
    const addLink = (link: GNode, via: string | undefined) => {
      const m = link.pointer ? this.media.get(link.pointer) : undefined;
      if (!m || seen.has(m.xref!)) return;
      seen.add(m.xref!);
      const file = childValue(m, 'FILE') ?? '';
      const ref = fileUriToRef(file);
      const fileView =
        ref.kind === 'local'
          ? { kind: 'local' as const, path: ref.path, fileKind: fileKind(ref.path), exists: fileExists(ref.path) }
          : ref;
      const isPhoto = ref.kind === 'local' && fileKind(ref.path) === 'image';
      const primary = !via && isPhoto && !primaryAssigned;
      if (primary) primaryAssigned = true;
      const fileNode = child(m, 'FILE');
      media.push({
        mediaId: m.xref!,
        file: fileView,
        title: childValue(fileNode, 'TITL') ?? childValue(m, 'TITL'),
        crop: readCrop(link),
        primary,
        via,
        direct: !via,
      });
    };
    for (const c of p.children) {
      if (c.tag === 'OBJE') addLink(c, undefined);
    }
    for (const c of p.children) {
      if (c.tag === 'OBJE') continue;
      const label = eventLabel(c, { ...INDIVIDUAL_EVENTS, ...INDIVIDUAL_ATTRIBUTES }) ?? (c.tag === 'SOUR' ? 'Source' : c.tag);
      walk(c, (n) => {
        if (n.tag === 'OBJE' && n.pointer) addLink(n, label);
      });
    }

    const sources: SourceView[] = [];
    const addSource = (cit: GNode, via?: string) => {
      const rec = cit.pointer ? this.sources.get(cit.pointer) : undefined;
      const title = rec ? childValue(rec, 'TITL') ?? childValue(rec, 'ABBR') ?? 'Untitled source' : childValue(cit, 'NOTE') ?? 'Source';
      sources.push({ title, page: childValue(cit, 'PAGE'), via });
    };
    for (const c of p.children) {
      if (c.tag === 'SOUR') addSource(c);
      else {
        const label = eventLabel(c, { ...INDIVIDUAL_EVENTS, ...INDIVIDUAL_ATTRIBUTES });
        if (label) for (const cit of childrenOf(c, 'SOUR')) addSource(cit, label);
      }
    }

    return {
      id,
      treeId,
      name: {
        full: name.full,
        given: name.given,
        surname: name.surname,
        prefix: name.prefix,
        suffix: name.suffix,
        nickname: name.nickname,
      },
      otherNames: names.slice(1).map((n) => nameFromNode(n).full).filter(Boolean),
      sex: s.sex,
      living: s.living,
      lifespan: lifespan(s),
      photo: s.photo,
      events,
      note: noteNodes[0]?.value ?? '',
      otherNotes,
      parentFamilies,
      spouseFamilies,
      media,
      sources,
    };
  }

  /** Everyone linked to each local file in this tree. */
  fileLinks(treeId: string, treeName: string): Map<string, FileLink[]> {
    const out = new Map<string, FileLink[]>();
    for (const [path, ids] of this.mediaByPath) {
      const links: FileLink[] = [];
      for (const mid of ids) {
        for (const ref of this.mediaPeople.get(mid) ?? []) {
          if (links.some((l) => l.personId === ref.personId)) continue;
          const s = this.summary(ref.personId);
          if (!s) continue;
          const link: FileLink = { treeId, treeName, mediaId: mid, personId: ref.personId, personName: s.name, lifespan: lifespan(s) };
          if (ref.crop) link.crop = ref.crop;
          links.push(link);
        }
      }
      if (links.length) out.set(path, links);
    }
    return out;
  }

  stats() {
    let mediaLinks = 0;
    for (const refs of this.mediaPeople.values()) mediaLinks += refs.length;
    return { people: this.persons.size, families: this.families.size, mediaLinks };
  }
}

// ---------------------------------------------------------------------------
// Helpers

export function readName(p: GNode) {
  const n = child(p, 'NAME');
  return n ? nameFromNode(n) : { full: 'Unknown', given: '', surname: '', prefix: '', suffix: '', nickname: '' };
}

export function nameFromNode(n: GNode) {
  const raw = n.value ?? '';
  const m = /^([^/]*)\/([^/]*)\/?(.*)$/.exec(raw);
  let given = childValue(n, 'GIVN') ?? (m ? m[1].trim() : raw.trim());
  let surname = childValue(n, 'SURN') ?? (m ? m[2].trim() : '');
  const suffix = childValue(n, 'NSFX') ?? (m ? m[3].trim() : '');
  const prefix = childValue(n, 'NPFX') ?? '';
  const nickname = childValue(n, 'NICK') ?? '';
  given = given.replace(/\s+/g, ' ');
  surname = surname.replace(/\s+/g, ' ');
  const full = [given, surname, suffix].filter(Boolean).join(' ') || 'Unknown';
  return { full, given, surname, prefix, suffix, nickname };
}

export function readSex(p: GNode): Sex {
  const v = childValue(p, 'SEX')?.trim().toUpperCase();
  return v === 'M' || v === 'F' || v === 'X' ? v : 'U';
}

function firstEvent(p: GNode, tags: string[]): GNode | undefined {
  for (const t of tags) {
    const e = child(p, t);
    if (e && (child(e, 'DATE') || child(e, 'PLAC') || e.value === 'Y')) return e;
  }
  for (const t of tags) {
    const e = child(p, t);
    if (e) return e;
  }
  return undefined;
}

function prefixed(tag: string, text: string): string {
  if (!text) return '';
  if (tag === 'CHR' || tag === 'BAPM') return `${text} (bapt.)`;
  if (tag === 'BURI' || tag === 'CREM') return `${text} (bur.)`;
  return text;
}

function isLiving(p: GNode, birthYear: number | undefined): boolean {
  if (p.children.some((c) => ['DEAT', 'BURI', 'CREM'].includes(c.tag))) return false;
  if (birthYear === undefined) return false;
  return birthYear > CURRENT_YEAR - 105;
}

export function lifespan(s: { birthYear?: number; deathYear?: number; living: boolean }): string {
  const b = s.birthYear !== undefined ? fmtYear(s.birthYear) : '';
  const d = s.deathYear !== undefined ? fmtYear(s.deathYear) : s.living ? 'Living' : '';
  if (!b && !d) return '';
  if (s.living && !s.deathYear) return b ? `${b} – Living` : 'Living';
  return `${b || '?'} – ${d || '?'}`;
}

function fmtYear(y: number): string {
  return y < 0 ? `${-y} BCE` : String(y);
}

export function readCrop(link: GNode): Crop | undefined {
  const c = child(link, 'CROP');
  if (!c) return undefined;
  const num = (t: string) => {
    const v = Number(childValue(c, t));
    return Number.isFinite(v) ? v : undefined;
  };
  const left = num('LEFT') ?? 0;
  const top = num('TOP') ?? 0;
  const width = num('WIDTH');
  const height = num('HEIGHT');
  if (!width || !height) return undefined;
  return { left, top, width, height };
}

export function eventLabel(n: GNode, labels: Record<string, string>): string | undefined {
  if (n.tag === 'EVEN' || n.tag === 'FACT') return childValue(n, 'TYPE') ?? labels[n.tag];
  if (labels[n.tag]) return labels[n.tag];
  if (VENDOR_EVENT_LABELS[n.tag]) return VENDOR_EVENT_LABELS[n.tag];
  if (n.tag.startsWith('_') && (child(n, 'DATE') || child(n, 'PLAC'))) {
    return childValue(n, 'TYPE') ?? titleCase(n.tag.slice(1));
  }
  return undefined;
}

function titleCase(s: string): string {
  return s.charAt(0) + s.slice(1).toLowerCase();
}

function readEvents(rec: GNode, labels: Record<string, string>): EventView[] {
  const out: EventView[] = [];
  rec.children.forEach((c, index) => {
    const label = eventLabel(c, labels);
    if (!label) return;
    const date = child(c, 'DATE');
    const ev: EventView = { index, tag: c.tag, label };
    const type = childValue(c, 'TYPE');
    if (type && c.tag !== 'EVEN' && c.tag !== 'FACT') ev.type = type;
    if (c.tag === 'EVEN' || c.tag === 'FACT') ev.type = type;
    if (c.value && c.value !== 'Y') ev.value = c.value;
    if (date) {
      ev.dateValue = date.value ?? '';
      const phrase = childValue(date, 'PHRASE');
      if (phrase) ev.datePhrase = phrase;
      ev.date = formatDate(date.value, phrase);
      ev.sortKey = dateSortKey(date.value);
    }
    const place = childValue(c, 'PLAC');
    if (place) ev.place = place;
    const note = childValue(c, 'NOTE');
    if (note) ev.note = note;
    out.push(ev);
  });
  // Stable order: dated events chronologically, birth first and death/burial last when undated.
  const weight = (e: EventView) => (e.tag === 'BIRT' ? -1 : ['DEAT', 'BURI', 'CREM', 'PROB'].includes(e.tag) ? 1 : 0);
  return out
    .map((e, i) => ({ e, i }))
    .sort((a, b) => {
      const ka = a.e.sortKey;
      const kb = b.e.sortKey;
      if (ka !== undefined && kb !== undefined && ka !== kb) return ka - kb;
      if (ka === undefined && kb === undefined) return weight(a.e) - weight(b.e) || a.i - b.i;
      if (ka === undefined) return weight(a.e) >= 0 ? 1 : -1;
      if (kb === undefined) return weight(b.e) >= 0 ? -1 : 1;
      return a.i - b.i;
    })
    .map((x) => x.e);
}
