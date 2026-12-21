import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { downgradeTo551, upgradeTo7 } from '../src/gedcom/convert.js';
import { TreeEditor } from '../src/gedcom/edit.js';
import { TreeIndex } from '../src/gedcom/model.js';
import { parseGedcom } from '../src/gedcom/parse.js';
import { serializeGedcom } from '../src/gedcom/serialize.js';
import { child, childValue, type GedcomDoc } from '../src/gedcom/types.js';

const SAMPLE = readFileSync(join(import.meta.dirname, '../../sample/sample-ancestry-export.ged'));

function importSample(): { doc: GedcomDoc; warnings: string[] } {
  const { doc, version, warnings } = parseGedcom(SAMPLE);
  expect(version).toBe('5.5.1');
  upgradeTo7(doc, warnings);
  return { doc, warnings };
}

const rec = (doc: GedcomDoc, id: string) => doc.records.find((r) => r.xref === id)!;

describe('parsing GEDCOM 5.5.1', () => {
  it('reads every record and joins CONC/CONT lines', () => {
    const { doc } = parseGedcom(SAMPLE);
    expect(doc.records.filter((r) => r.tag === 'INDI')).toHaveLength(54);
    const withNote = doc.records.find((r) => r.children.some((c) => c.tag === 'NOTE' && c.value?.includes('wrapped with CONC')));
    expect(withNote).toBeDefined();
    const note = withNote!.children.find((c) => c.tag === 'NOTE')!.value!;
    expect(note).toContain('wrapped with CONC lines');
    expect(note).toContain('\nA second paragraph');
  });
  it('unescapes @@', () => {
    const { doc } = parseGedcom(SAMPLE);
    expect(childValue(rec(doc, 'SUBM1'), 'EMAIL')).toBe('sample@example.org');
  });
  it('reports unreadable lines instead of failing', () => {
    const r = parseGedcom('0 HEAD\n1 GEDC\n2 VERS 5.5.1\nthis is junk\n0 @I1@ INDI\n1 NAME A /B/\n0 TRLR\n');
    expect(r.doc.records).toHaveLength(1);
    expect(r.warnings[0]).toMatch(/could not be read/);
  });
});

describe('upgrading 5.5.1 to GEDCOM 7', () => {
  it('rewrites the header', () => {
    const { doc } = importSample();
    expect(childValue(child(doc.head, 'GEDC'), 'VERS')).toBe('7.0');
    expect(child(doc.head, 'CHAR')).toBeUndefined();
    expect(child(doc.head, 'SUBM')?.pointer).toBe('SUBM1');
  });
  it('turns note records into SNOTE and updates references', () => {
    const { doc } = importSample();
    expect(rec(doc, 'N1').tag).toBe('SNOTE');
    const ref = doc.records.flatMap((r) => r.children).find((c) => c.pointer === 'N1');
    expect(ref?.tag).toBe('SNOTE');
  });
  it('normalizes dates and keeps unusual wording as a phrase', () => {
    const { doc, warnings } = importSample();
    const dates = doc.records.flatMap((r) => r.children.flatMap((c) => c.children.filter((d) => d.tag === 'DATE')));
    for (const d of dates) {
      if (d.value) expect(d.value).toMatch(/^(ABT |BEF |AFT |BET |FROM |TO |EST |CAL )?(\d{1,2} )?([A-Z]{3} )?\d{3,4}( AND .*| TO .*)?$/);
    }
    expect(dates.some((d) => child(d, 'PHRASE')?.value?.includes('/'))).toBe(true);
    expect(warnings.join(' ')).toMatch(/date phrase/);
  });
  it('turns embedded media into media records with URI file references', () => {
    const { doc } = importSample();
    const dad = rec(doc, 'I2');
    const link = dad.children.find((c) => c.tag === 'OBJE');
    expect(link?.pointer).toMatch(/^M\d+$/);
    const media = rec(doc, link!.pointer!);
    const file = child(media, 'FILE')!;
    expect(file.value).toBe('file:///C:/Users/Someone/Pictures/Family%20Scans/robert-graduation.jpg');
    expect(childValue(file, 'FORM')).toBe('image/jpeg');
    expect(childValue(file, 'TITL')).toContain('graduation');
  });
  it('converts Ancestry media records and keeps vendor tags', () => {
    const { doc } = importSample();
    const media = rec(doc, 'M1');
    const file = child(media, 'FILE')!;
    expect(file.value).toMatch(/^https:\/\/mediasvc\.ancestry\.com/);
    expect(childValue(file, 'FORM')).toBe('image/jpeg');
    expect(childValue(child(file, 'FORM'), 'MEDI')).toBe('PHOTO');
    expect(child(media, '_CREA')).toBeDefined();
    const withApid = doc.records.some((r) => JSON.stringify(r).includes('_APID'));
    expect(withApid).toBe(true);
  });
  it('uppercases PEDI values', () => {
    const { doc } = importSample();
    const famc = rec(doc, 'I1').children.find((c) => c.tag === 'FAMC')!;
    expect(childValue(famc, 'PEDI')).toBe('BIRTH');
  });
});

describe('writing GEDCOM 7', () => {
  it('round-trips without changes', () => {
    const { doc } = importSample();
    const text = serializeGedcom(doc, '7');
    const again = parseGedcom(text);
    expect(again.version).toBe('7');
    expect(again.warnings).toEqual([]);
    expect(again.doc).toEqual(doc);
    expect(serializeGedcom(again.doc, '7')).toBe(text);
  });
  it('escapes a leading @ only', () => {
    const { doc } = importSample();
    rec(doc, 'I1').children.push({ tag: 'NOTE', value: '@home is where the heart is, email a@b.c', children: [] });
    const text = serializeGedcom(doc, '7');
    expect(text).toContain('1 NOTE @@home is where the heart is, email a@b.c');
    expect(parseGedcom(text).doc).toEqual(doc);
  });
  it('writes multi-line text with CONT and never CONC', () => {
    const { doc } = importSample();
    const text = serializeGedcom(doc, '7');
    expect(text).not.toMatch(/\n\d+ CONC /);
    expect(text).toMatch(/\n2 CONT A second paragraph/);
  });
});

describe('exporting GEDCOM 5.5.1', () => {
  it('produces a file 5.5.1 readers understand', () => {
    const { doc } = importSample();
    new TreeEditor(doc).linkMedia('I1', "Dad's Side/Hartley/Portraits/wedding-1951.jpg", { left: 10, top: 20, width: 100, height: 120 });
    const old = downgradeTo551(doc);
    const text = serializeGedcom(old, '5.5.1');
    expect(text.startsWith('\uFEFF0 HEAD')).toBe(true);
    expect(text).toContain('2 VERS 5.5.1');
    expect(text).toContain('1 CHAR UTF-8');
    expect(text).toContain("1 FILE Dad's Side/Hartley/Portraits/wedding-1951.jpg");
    expect(text).toContain('2 FORM jpg');
    expect(text).toContain('0 @N1@ NOTE');
    expect(text).toContain('archive@@example.org');
    expect(text).toContain('2 _CROP');
    expect(text).not.toMatch(/\bSNOTE\b/);
    expect(text).not.toMatch(/@VOID@/);
    for (const line of text.split('\r\n')) expect(line.length).toBeLessThanOrEqual(255);
    // The original document is not modified.
    expect(doc.records.some((r) => r.tag === 'SNOTE')).toBe(true);
    // And it reads back with the same people.
    const back = parseGedcom(text);
    expect(back.version).toBe('5.5.1');
    expect(back.doc.records.filter((r) => r.tag === 'INDI')).toHaveLength(54);
  });
  it('wraps long values with CONC and reads them back identically', () => {
    const { doc } = importSample();
    const long = 'word '.repeat(120).trim() + ' Ünïcödé 🌳 end';
    rec(doc, 'I3').children.push({ tag: 'NOTE', value: long, children: [] });
    const text = serializeGedcom(downgradeTo551(doc), '5.5.1');
    expect(text).toMatch(/\r\n2 CONC /);
    const back = parseGedcom(text);
    const note = back.doc.records.find((r) => r.xref === 'I3')!.children.filter((c) => c.tag === 'NOTE').pop();
    expect(note?.value).toBe(long);
  });
});

describe('model', () => {
  it('summarizes people and families', () => {
    const { doc } = importSample();
    const idx = new TreeIndex(doc);
    const home = idx.summary('I1')!;
    expect(home.name).toBe('Daniel James Hartley');
    expect(home.birthYear).toBe(1986);
    expect(home.living).toBe(true);
    expect(home.famc).toEqual(['F1']);
    const detail = idx.detail('I1', 't', () => true)!;
    expect(detail.parentFamilies[0].parents.map((p) => p.name)).toEqual(['Robert Hartley', 'Susan Brennan']);
    expect(detail.spouseFamilies[0].partner?.name).toBe('Anna Sofia Müller');
    expect(detail.spouseFamilies[0].children.map((c) => c.name)).toEqual(['Clara Hartley', 'Henry Hartley']);
    const g = idx.graph();
    expect(g.people).toHaveLength(54);
    expect(g.families).toHaveLength(17);
  });
  it('shows vendor events like _MILT and sorts events by date', () => {
    const { doc } = importSample();
    const idx = new TreeIndex(doc);
    const soldier = [...idx.persons.keys()].map((id) => idx.detail(id, 't', () => true)!).find((d) => d.events.some((e) => e.tag === '_MILT'))!;
    const labels = soldier.events.map((e) => e.label);
    expect(labels).toContain('Military service');
    expect(labels[0]).toBe('Birth');
    expect(soldier.otherNotes.join(' ')).toContain('wrote home every month');
  });
});

describe('editing', () => {
  it('creates people and relationships', () => {
    const { doc } = importSample();
    const ed = new TreeEditor(doc);
    const kid = ed.createPerson({ given: 'Rose', surname: 'Hartley', sex: 'F', birthDate: 'abt 2022' });
    ed.addChild('I1', kid, 'F17');
    const idx = new TreeIndex(doc);
    expect(idx.detail(kid, 't', () => true)!.parentFamilies[0].parents.map((p) => p.id)).toEqual(['I1', idx.partnersOf(rec(doc, 'F17'))[1]]);
    expect(childValue(child(rec(doc, kid), 'BIRT'), 'DATE')).toBe('ABT 2022');
  });
  it('adds a parent into the empty slot, then a new family for a third', () => {
    const { doc } = importSample();
    const ed = new TreeEditor(doc);
    const child1 = ed.createPerson({ given: 'Solo', surname: 'Person', sex: 'M' });
    const mum = ed.createPerson({ given: 'Mum', surname: 'Person', sex: 'F' });
    const dad = ed.createPerson({ given: 'Dad', surname: 'Person', sex: 'M' });
    const f1 = ed.addParent(child1, mum);
    const f2 = ed.addParent(child1, dad);
    expect(f1).toBe(f2);
    const fam = rec(doc, f1);
    expect(fam.children.map((c) => c.tag).slice(0, 3)).toEqual(['HUSB', 'WIFE', 'CHIL']);
    const step = ed.createPerson({ given: 'Step', surname: 'Person', sex: 'M' });
    const f3 = ed.addParent(child1, step);
    expect(f3).not.toBe(f1);
  });
  it('adds a spouse and removes people cleanly', () => {
    const { doc } = importSample();
    const ed = new TreeEditor(doc);
    const a = ed.createPerson({ given: 'A', surname: 'X', sex: 'M' });
    const b = ed.createPerson({ given: 'B', surname: 'Y', sex: 'F' });
    const fam = ed.addSpouse(a, b);
    expect(() => ed.addSpouse(a, b)).toThrow(/already partners/);
    ed.deletePerson(b);
    // Family with a single partner and no data is removed.
    expect(doc.records.find((r) => r.xref === fam)).toBeUndefined();
    expect(rec(doc, a).children.some((c) => c.tag === 'FAMS')).toBe(false);
  });
  it('edits names, notes and events without losing other data', () => {
    const { doc } = importSample();
    const ed = new TreeEditor(doc);
    ed.updatePerson('I1', { given: 'Dan', nickname: 'Danny', note: 'Line one\nLine two' });
    const p = rec(doc, 'I1');
    expect(childValue(p, 'NAME')).toBe('Dan /Hartley/');
    expect(childValue(child(p, 'NAME'), 'GIVN')).toBe('Dan');
    expect(childValue(child(p, 'NAME'), 'NICK')).toBe('Danny');
    expect(childValue(p, 'NOTE')).toBe('Line one\nLine two');
    const idx = ed.addEvent('I1', { tag: 'OCCU', value: 'Teacher', date: 'from 2010 to 2020', place: 'Columbus' });
    expect(p.children[idx].value).toBe('Teacher');
    ed.updateEvent('I1', idx, 'OCCU', { tag: 'OCCU', value: 'Principal', date: '2021' });
    expect(p.children[idx].value).toBe('Principal');
    expect(childValue(p.children[idx], 'DATE')).toBe('2021');
    expect(childValue(p.children[idx], 'PLAC')).toBe('Columbus');
    expect(() => ed.deleteEvent('I1', idx, 'BIRT')).toThrow(/changed/);
    ed.deleteEvent('I1', idx, 'OCCU');
    expect(p.children.some((c) => c.tag === 'OCCU')).toBe(false);
    const e = ed.addEvent('I1', { tag: 'EVEN', type: 'Moved west', date: '' });
    expect(p.children[e].value).toBe('Y');
    expect(childValue(p.children[e], 'TYPE')).toBe('Moved west');
  });
  it('links files with photo regions and shares one media record per file', () => {
    const { doc } = importSample();
    const ed = new TreeEditor(doc);
    const path = "Dad's Side/Hartley/Portraits/hartley-family-1962.jpg";
    const m1 = ed.linkMedia('I2', path, { left: 100, top: 50, width: 200, height: 240 });
    const m2 = ed.linkMedia('I3', path);
    expect(m1).toBe(m2);
    const idx = new TreeIndex(doc);
    const links = idx.fileLinks('t', 'Tree').get(path)!;
    expect(links.map((l) => l.personId).sort()).toEqual(['I2', 'I3']);
    expect(links.find((l) => l.personId === 'I2')!.crop).toEqual({ left: 100, top: 50, width: 200, height: 240 });
    const text = serializeGedcom(doc, '7');
    expect(text).toContain("1 FILE Dad%27s%20Side/Hartley/Portraits/hartley-family-1962.jpg");
    expect(text).toMatch(/1 OBJE @M\d+@\n2 CROP\n3 TOP 50\n3 LEFT 100\n3 HEIGHT 240\n3 WIDTH 200/);
    ed.setPrimaryMedia('I2', m1);
    expect(new TreeIndex(doc).summary('I2')!.photo).toEqual({ path, crop: { left: 100, top: 50, width: 200, height: 240 } });
    ed.unlinkMedia('I2', m1);
    ed.unlinkMedia('I3', m1);
    expect(doc.records.find((r) => r.xref === m1)).toBeUndefined();
  });
});
