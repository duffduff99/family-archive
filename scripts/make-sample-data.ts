/**
 * Generates fictional sample data for development, tests and demos:
 *   sample/sample-ancestry-export.ged  - a GEDCOM 5.5.1 file in the style of an Ancestry export
 *   <library dir>/...                  - a small archive of photos (JPG/PNG) and letters (PDF)
 *
 * Usage: npm run sample-data -- [libraryDir]   (default: .dev-data/library)
 * Everything here is made up.
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import sharp from 'sharp';

const root = resolve(import.meta.dirname, '..');
const libraryDir = resolve(process.argv[2] ?? join(root, '.dev-data/library'));

// ---------------------------------------------------------------------------
// Deterministic pseudo-random numbers
let seed = 20261221;
const rand = () => {
  seed = (seed * 1664525 + 1013904223) % 4294967296;
  return seed / 4294967296;
};
const pick = <T,>(a: T[]): T => a[Math.floor(rand() * a.length)];

const MALE = ['John', 'William', 'James', 'Thomas', 'George', 'Henry', 'Charles', 'Samuel', 'Joseph', 'Edward', 'Walter', 'Arthur', 'Frederick', 'Albert', 'Patrick', 'Michael'];
const FEMALE = ['Mary', 'Elizabeth', 'Sarah', 'Anna', 'Margaret', 'Catherine', 'Emma', 'Alice', 'Ellen', 'Martha', 'Clara', 'Rose', 'Ida', 'Bridget', 'Hannah', 'Louisa'];
const PLACES = [
  'Boston, Suffolk, Massachusetts, USA', 'Cork, County Cork, Ireland', 'Bremen, Germany', 'Albany, New York, USA',
  'Lancaster, Pennsylvania, USA', 'Göteborg, Sweden', 'Columbus, Ohio, USA', 'Springfield, Illinois, USA',
  'Hartford, Connecticut, USA', 'Kilkenny, Ireland', 'Philadelphia, Pennsylvania, USA',
];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

interface P {
  id: string;
  given: string;
  surname: string;
  sex: 'M' | 'F';
  birthYear: number;
  deathYear?: number;
  birthPlace: string;
  famc?: string;
  fams: string[];
  occupation?: string;
  extra: string[]; // raw GEDCOM lines (level 1+) appended to the record
}
interface F {
  id: string;
  husb?: string;
  wife?: string;
  chil: string[];
  marrYear?: number;
  place?: string;
}

const people: P[] = [];
const families: F[] = [];
let pid = 1;
let fid = 1;

function person(sex: 'M' | 'F', surname: string, birthYear: number, opts: Partial<P> = {}): P {
  const p: P = {
    id: `I${pid++}`,
    given: opts.given ?? (sex === 'M' ? pick(MALE) : pick(FEMALE)),
    surname,
    sex,
    birthYear,
    deathYear: opts.deathYear ?? (birthYear < 1940 ? birthYear + 45 + Math.floor(rand() * 40) : undefined),
    birthPlace: opts.birthPlace ?? pick(PLACES),
    fams: [],
    extra: [],
    ...opts,
  };
  people.push(p);
  return p;
}

function family(h: P, w: P, marrYear?: number): F {
  const f: F = { id: `F${fid++}`, husb: h.id, wife: w.id, chil: [], marrYear: marrYear ?? Math.max(h.birthYear, w.birthYear) + 22, place: pick(PLACES) };
  h.fams.push(f.id);
  w.fams.push(f.id);
  families.push(f);
  return f;
}

function addChild(f: F, c: P): void {
  f.chil.push(c.id);
  c.famc = f.id;
}

const SURNAMES_PATERNAL = ['Hartley', 'Hartley', 'Hartley', 'Hartley', 'Hartley', 'Hartley', 'Hartley'];

// --- The home person and their parents' lines --------------------------------
const home = person('M', 'Hartley', 1986, { given: 'Daniel James', birthPlace: 'Columbus, Ohio, USA' });
const dad = person('M', 'Hartley', 1955, { given: 'Robert', occupation: 'Engineer' });
const mom = person('F', 'Brennan', 1958, { given: 'Susan' });
const fParents = family(dad, mom, 1981);
addChild(fParents, home);
addChild(fParents, person('F', 'Hartley', 1983, { given: 'Laura' }));
addChild(fParents, person('M', 'Hartley', 1990, { given: 'Michael' }));

// Paternal line back to the early 1700s
let child = dad;
let year = 1955;
for (let gen = 0; gen < 8; gen++) {
  year -= 26 + Math.floor(rand() * 6);
  const f = person('M', SURNAMES_PATERNAL[gen % SURNAMES_PATERNAL.length], year);
  const m = person('F', pick(['Vogel', 'Lindqvist', 'Murphy', 'Carter', 'Abbott', 'Fischer', 'Walsh', 'Moore']), year + 2);
  const fam = family(f, m);
  addChild(fam, child);
  // a couple of siblings per generation
  for (let s = 0; s < 1 + Math.floor(rand() * 3); s++) {
    addChild(fam, person(rand() > 0.5 ? 'M' : 'F', f.surname, year + 24 + s * 3));
  }
  // Maternal grandparents of each generation for the first three generations
  if (gen < 3) {
    const mf = person('M', m.surname, year - 28);
    const mm = person('F', pick(['Keller', 'Dunn', 'Sullivan', 'Becker']), year - 26);
    addChild(family(mf, mm), m);
  }
  child = f;
}

// Maternal side (Brennan) back four generations
child = mom;
year = 1958;
for (let gen = 0; gen < 4; gen++) {
  year -= 27 + Math.floor(rand() * 5);
  const f = person('M', 'Brennan', year, { birthPlace: gen > 1 ? 'Cork, County Cork, Ireland' : 'Boston, Suffolk, Massachusetts, USA' });
  const m = person('F', pick(['O\u2019Neill', 'Kennedy', 'Doyle', 'Byrne']), year + 3);
  const fam = family(f, m);
  addChild(fam, child);
  if (gen === 0) addChild(fam, person('M', 'Brennan', year + 30, { given: 'Patrick' }));
  child = f;
}

// Home person's own family
const wife = person('F', 'Müller', 1988, { given: 'Anna Sofia', birthPlace: 'Bremen, Germany' });
const fHome = family(home, wife, 2014);
addChild(fHome, person('F', 'Hartley', 2016, { given: 'Clara' }));
addChild(fHome, person('M', 'Hartley', 2019, { given: 'Henry' }));

// ---------------------------------------------------------------------------
// Quirks found in real exports

const byGiven = (g: string) => people.find((p) => p.given === g)!;
const oldest = people.reduce((a, b) => (a.birthYear < b.birthYear ? a : b));
oldest.extra.push('1 NOTE Family tradition says he came over from Yorkshire as a young man and worked as a cooper before buying land. This note is long on purpose so that it has to be wrapped wit', '2 CONC h CONC lines, the way older programs write long text.', '2 CONT A second paragraph follows on a new line.');
const g4 = people.find((p) => p.birthYear < 1880 && p.birthYear > 1840 && p.sex === 'M')!;
g4.extra.push('1 _MILT', `2 DATE ${g4.birthYear + 20}`, '2 PLAC Gettysburg, Pennsylvania, USA', '2 NOTE Served with a volunteer infantry regiment.');
g4.extra.push('1 NOTE @N1@');
const accented = byGiven('Anna Sofia');
accented.extra.push('1 RESI', '2 DATE from 2010 to 2014', '2 PLAC Bremen, Germany');
dad.extra.push('1 OBJE', '2 FILE C:\\Users\\Someone\\Pictures\\Family Scans\\robert-graduation.jpg', '2 FORM jpg', '2 TITL Robert graduation (scanned on an old PC)');

const lines: string[] = [];
const push = (...l: string[]) => lines.push(...l);
push(
  '0 HEAD',
  '1 SOUR Ancestry.com Family Trees',
  '2 VERS (2010.3)',
  '2 NAME Ancestry.com Member Trees',
  '2 CORP Ancestry.com',
  '1 DEST GED55',
  '1 DATE 10 Mar 2025',
  '1 CHAR UTF-8',
  '1 FILE Sample Family Tree.ged',
  '1 GEDC',
  '2 VERS 5.5.1',
  '2 FORM LINEAGE-LINKED',
  '1 SUBM @SUBM1@',
);

const datesFor = (p: P) => {
  const variant = Number(p.id.slice(1)) % 7;
  const m = MONTHS[Number(p.id.slice(1)) % 12];
  const d = (Number(p.id.slice(1)) * 7) % 28 + 1;
  if (p.birthYear < 1760 && variant % 2 === 0) return `Abt. ${p.birthYear}`;
  if (p.birthYear < 1760) return `11 Feb ${p.birthYear}/${String(p.birthYear + 1).slice(-2)}`;
  switch (variant) {
    case 0: return `${d} ${m} ${p.birthYear}`;
    case 1: return `${m} ${p.birthYear}`;
    case 2: return `abt ${p.birthYear}`;
    case 3: return `${d} ${m.toUpperCase()} ${p.birthYear}`;
    case 4: return `${p.birthYear}`;
    case 5: return p.birthYear < 1900 ? `${((d % 12) + 1)}/${d}/${p.birthYear}` : `${d} ${m} ${p.birthYear}`;
    default: return `Bet. ${p.birthYear - 1} and ${p.birthYear + 1}`;
  }
};

let objeSeq = 1;
let sourSeq = 1;
const objeRecords: string[] = [];
for (const p of people) {
  push(`0 @${p.id}@ INDI`, `1 NAME ${p.given} /${p.surname}/`, `2 GIVN ${p.given}`, `2 SURN ${p.surname}`, `1 SEX ${p.sex}`);
  push('1 BIRT', `2 DATE ${datesFor(p)}`, `2 PLAC ${p.birthPlace}`);
  if (p.birthYear < 1930 && Number(p.id.slice(1)) % 3 === 0) {
    push('2 SOUR @S1@', `3 PAGE Year: ${p.birthYear}; Census Place: ${p.birthPlace}`, `3 _APID 1,${7600 + sourSeq}::${100000 + sourSeq++}`);
  }
  if (p.deathYear) {
    push('1 DEAT', `2 DATE ${(Number(p.id.slice(1)) % 4 === 0 ? 'Bef ' : '')}${p.deathYear}`, `2 PLAC ${pick(PLACES)}`);
    if (p.deathYear < 1990) push('1 BURI', `2 PLAC ${pick(PLACES)}`);
  }
  if (p.occupation) push(`1 OCCU ${p.occupation}`);
  else if (p.sex === 'M' && p.birthYear < 1900 && rand() > 0.5) push(`1 OCCU ${pick(['Farmer', 'Cooper', 'Blacksmith', 'Clerk', 'Carpenter', 'Merchant'])}`);
  if (p.birthYear < 1880 && rand() > 0.5) push('1 RESI', `2 DATE ${p.birthYear + 30}`, `2 PLAC ${pick(PLACES)}`);
  push(...p.extra);
  if (p.famc) push(`1 FAMC @${p.famc}@`, '2 PEDI birth');
  for (const f of p.fams) push(`1 FAMS @${f}@`);
  // Ancestry photo links (URLs to Ancestry's servers)
  if (Number(p.id.slice(1)) % 5 === 1) {
    const oid = `M${objeSeq++}`;
    push(`1 OBJE @${oid}@`, '2 _PRIM Y');
    objeRecords.push(
      `0 @${oid}@ OBJE`,
      `1 FILE https://mediasvc.ancestry.com/v2/image/namespaces/1093/media/${1000 + objeSeq}.jpg?client=Trees`,
      '2 FORM jpg',
      '3 TYPE photo',
      `2 TITL ${p.given} ${p.surname}`,
      `1 _CREA 2019-05-0${objeSeq % 9 + 1}`,
    );
  }
}
for (const f of families) {
  push(`0 @${f.id}@ FAM`);
  if (f.husb) push(`1 HUSB @${f.husb}@`);
  if (f.wife) push(`1 WIFE @${f.wife}@`);
  if (f.marrYear) push('1 MARR', `2 DATE ${f.marrYear}`, `2 PLAC ${f.place}`);
  for (const c of f.chil) push(`1 CHIL @${c}@`);
}
push(...objeRecords);
push(
  '0 @S1@ SOUR',
  '1 TITL 1880 United States Federal Census',
  '1 AUTH Ancestry.com',
  '1 PUBL Ancestry.com Operations, Inc.',
  '1 _APID 1,6742::0',
  '0 @N1@ NOTE Family letters mention that he wrote home every month while away. Contact: archive@@example.org',
  '0 @SUBM1@ SUBM',
  '1 NAME Sample Submitter',
  '1 EMAIL sample@@example.org',
  '0 TRLR',
);

const gedPath = join(root, 'sample/sample-ancestry-export.ged');
mkdirSync(dirname(gedPath), { recursive: true });
writeFileSync(gedPath, '\uFEFF' + lines.join('\r\n') + '\r\n');
console.log(`Wrote ${gedPath} (${people.length} people, ${families.length} families)`);

// ---------------------------------------------------------------------------
// Sample archive files

function pdf(title: string, body: string[]): Buffer {
  const esc = (s: string) => s.replace(/[\\()]/g, (c) => '\\' + c);
  const text = [`BT /F1 20 Tf 72 720 Td (${esc(title)}) Tj ET`, ...body.map((l, i) => `BT /F1 12 Tf 72 ${680 - i * 18} Td (${esc(l)}) Tj ET`)].join('\n');
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${Buffer.byteLength(text)} >>\nstream\n${text}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objs.forEach((o, i) => {
    offsets.push(Buffer.byteLength(out));
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

async function photo(file: string, label: string, people: number, format: 'jpg' | 'png', w = 1200, h = 900) {
  const figures = Array.from({ length: people }, (_, i) => {
    const cx = ((i + 1) * w) / (people + 1);
    const headR = Math.min(70, w / (people * 4));
    return `<circle cx="${cx}" cy="${h * 0.38}" r="${headR}" fill="#d9c7a8" stroke="#5a4632" stroke-width="3"/>
            <rect x="${cx - headR * 1.4}" y="${h * 0.38 + headR + 8}" width="${headR * 2.8}" height="${h * 0.4}" rx="${headR}" fill="#6d5843"/>`;
  }).join('');
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">
    <defs><radialGradient id="g" cx="50%" cy="40%" r="75%"><stop offset="0" stop-color="#efe2c6"/><stop offset="1" stop-color="#a88f68"/></radialGradient></defs>
    <rect width="100%" height="100%" fill="url(#g)"/>
    ${figures}
    <rect x="0" y="${h - 90}" width="${w}" height="90" fill="rgba(40,30,20,0.55)"/>
    <text x="${w / 2}" y="${h - 35}" font-family="Georgia, serif" font-size="38" fill="#f6ecd8" text-anchor="middle">${label}</text>
  </svg>`;
  const img = sharp(Buffer.from(svg));
  const target = join(libraryDir, file);
  mkdirSync(dirname(target), { recursive: true });
  if (format === 'jpg') await img.jpeg({ quality: 82 }).toFile(target);
  else await img.png().toFile(target);
}

function writePdf(file: string, title: string, body: string[]) {
  const target = join(libraryDir, file);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, pdf(title, body));
}

const hartleys = people.filter((p) => p.surname === 'Hartley').sort((a, b) => a.birthYear - b.birthYear);
await photo("Dad's Side/Hartley/Portraits/robert-hartley-1975.jpg", 'Robert Hartley, 1975', 1, 'jpg', 900, 1100);
await photo("Dad's Side/Hartley/Portraits/hartley-family-1962.jpg", 'The Hartley family, 1962', 4, 'jpg');
await photo("Dad's Side/Hartley/Portraits/wedding-1951.jpg", 'Wedding day, 1951', 2, 'jpg');
await photo("Dad's Side/Hartley/Farm/barn-raising-1910.png", 'Barn raising, 1910', 6, 'png', 1400, 800);
await photo("Dad's Side/Hartley/Farm/homestead.jpg", 'The homestead', 0, 'jpg');
writePdf("Dad's Side/Hartley/Letters/letter-1923-03-14.pdf", 'Letter, 14 March 1923', ['Dear Mother,', 'The weather has turned and the work at the mill is steady.', 'Tell Father the new harness came at last.', 'Your loving son']);
writePdf("Dad's Side/Hartley/Letters/letter-1924-12-02.pdf", 'Letter, 2 December 1924', ['Dear Brother,', 'We will come for Christmas if the roads allow.']);
writePdf("Dad's Side/Hartley/Documents/land-deed-1788.pdf", 'Deed of land, 1788', [`Granted to ${hartleys[0]?.given ?? 'John'} Hartley`, 'One hundred acres more or less.']);
await photo("Mom's Side/Brennan/brennan-sisters-1930.jpg", 'The Brennan sisters, 1930', 3, 'jpg');
await photo("Mom's Side/Brennan/Patrick Brennan/patrick-army-1944.jpg", 'Patrick Brennan, 1944', 1, 'jpg', 800, 1000);
writePdf("Mom's Side/Brennan/Patrick Brennan/discharge-papers.pdf", 'Honorable discharge', ['Patrick Brennan', 'Separation qualification record']);
writePdf("Mom's Side/Brennan/passenger-list-1847.pdf", 'Passenger list, 1847', ['Ship arriving at Boston from Cork', 'Brennan, Michael, 24, labourer']);
await photo("Mom's Side/Unsorted/scan-0001.jpg", 'Unknown group, c. 1915', 5, 'jpg');
await photo("Mom's Side/Unsorted/scan-0002.jpg", 'Picnic, c. 1920', 3, 'jpg');
await photo('Unsorted/IMG_2041.jpg', 'Reunion, 1998', 8, 'jpg', 1600, 900);
writeFileSync(join(libraryDir, 'Unsorted/.DS_Store'), 'ignored');
console.log(`Wrote sample archive files under ${libraryDir}`);
