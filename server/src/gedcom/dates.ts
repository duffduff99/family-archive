/**
 * GEDCOM dates.
 *
 * GEDCOM 7 date values look like "12 JAN 1850", "ABT 1850", "BET 1850 AND 1855",
 * "FROM MAR 1901 TO 1905", "JULIAN 1 MAR 1700", "BEF 44 BCE".
 * Anything that cannot be expressed that way is kept word-for-word in a PHRASE.
 */

const MONTHS: Record<string, string> = {
  jan: 'JAN', january: 'JAN',
  feb: 'FEB', february: 'FEB', febr: 'FEB',
  mar: 'MAR', march: 'MAR',
  apr: 'APR', april: 'APR',
  may: 'MAY',
  jun: 'JUN', june: 'JUN',
  jul: 'JUL', july: 'JUL',
  aug: 'AUG', august: 'AUG',
  sep: 'SEP', sept: 'SEP', september: 'SEP',
  oct: 'OCT', october: 'OCT',
  nov: 'NOV', november: 'NOV',
  dec: 'DEC', december: 'DEC',
};
const MONTH_NUM: Record<string, number> = {
  JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12,
};
const MONTH_LABEL: Record<string, string> = {
  JAN: 'Jan', FEB: 'Feb', MAR: 'Mar', APR: 'Apr', MAY: 'May', JUN: 'Jun',
  JUL: 'Jul', AUG: 'Aug', SEP: 'Sep', OCT: 'Oct', NOV: 'Nov', DEC: 'Dec',
};
const FRENCH_MONTHS = ['VEND', 'BRUM', 'FRIM', 'NIVO', 'PLUV', 'VENT', 'GERM', 'FLOR', 'PRAI', 'MESS', 'THER', 'FRUC', 'COMP'];
const HEBREW_MONTHS = ['TSH', 'CSH', 'KSL', 'TVT', 'SHV', 'ADR', 'ADS', 'NSN', 'IYR', 'SVN', 'TMZ', 'AAV', 'ELL'];

const CALENDARS: Record<string, string> = {
  gregorian: 'GREGORIAN', '@#dgregorian@': 'GREGORIAN',
  julian: 'JULIAN', '@#djulian@': 'JULIAN',
  french_r: 'FRENCH_R', '@#dfrench r@': 'FRENCH_R', '@#dfrench': 'FRENCH_R',
  hebrew: 'HEBREW', '@#dhebrew@': 'HEBREW',
};

const APPROX: Record<string, string> = {
  abt: 'ABT', about: 'ABT', approx: 'ABT', approximately: 'ABT', circa: 'ABT', c: 'ABT', ca: 'ABT', cir: 'ABT', around: 'ABT', '~': 'ABT',
  cal: 'CAL', calc: 'CAL', calculated: 'CAL',
  est: 'EST', estimated: 'EST',
};

export interface NormalizedDate {
  /** GEDCOM 7 date value; may be "" when only a phrase could be kept. */
  value: string;
  /** Original wording, kept when the value could not represent it exactly. */
  phrase?: string;
}

interface ParsedDate {
  text: string; // GEDCOM form, e.g. "JULIAN 12 JAN 1850"
  exact: boolean; // false when information was lost (e.g. dual year)
}

/** Turn whatever a person (or an old GEDCOM file) wrote into a GEDCOM 7 date. */
export function normalizeDate(input: string | undefined | null): NormalizedDate {
  const original = (input ?? '').trim();
  if (!original) return { value: '' };

  // 5.5.1 date phrases: "(text)" and "INT date (text)"
  const phraseOnly = /^\((.*)\)$/s.exec(original);
  if (phraseOnly) return { value: '', phrase: phraseOnly[1].trim() };
  const interpreted = /^int\s+(.+?)\s*\((.*)\)$/is.exec(original);
  if (interpreted) {
    const d = parseDateValue(interpreted[1]);
    return d ? { value: d.text, phrase: interpreted[2].trim() || original } : { value: '', phrase: original };
  }

  const d = parseDateValue(original);
  if (!d) return { value: '', phrase: original };
  return d.exact ? { value: d.text } : { value: d.text, phrase: original };
}

function tokenize(s: string): string[] {
  return s
    .toLowerCase()
    .replace(/(\d)(st|nd|rd|th)\b/g, '$1')
    .replace(/[,]/g, ' ')
    .replace(/\b(abt|est|cal|bef|aft|bet|approx|ca|cir|calc|febr|sept)\./g, '$1')
    .replace(/\b(b)\.c\.(e\.)?/g, 'bce')
    .replace(/\b(a)\.d\./g, '')
    .replace(/\b([a-z]{3,9})\./g, '$1') // "Jan." -> "jan"
    .split(/\s+/)
    .map((tok) => (tok.length > 1 ? tok.replace(/\.$/, '') : tok))
    .filter(Boolean);
}

function parseDateValue(input: string): ParsedDate | null {
  const s = input.trim();

  // ISO 8601: 1850-03-12, 1850-03
  const iso = /^(\d{3,4})-(\d{1,2})(?:-(\d{1,2}))?$/.exec(s);
  if (iso) {
    const month = Object.keys(MONTH_NUM)[Number(iso[2]) - 1];
    if (!month) return null;
    const day = iso[3] ? Number(iso[3]) : undefined;
    if (day !== undefined && (day < 1 || day > 31)) return null;
    return { text: `${day ? day + ' ' : ''}${month} ${Number(iso[1])}`, exact: true };
  }
  // A plain year range: 1850-1855 or 1850–1855
  const yr = /^(\d{3,4})\s*[-–]\s*(\d{3,4})$/.exec(s);
  if (yr) return { text: `BET ${Number(yr[1])} AND ${Number(yr[2])}`, exact: true };

  const t = tokenize(s);
  if (t.length === 0) return null;
  const head = t[0];

  if (APPROX[head]) return wrap(APPROX[head], t.slice(1));
  if (head === 'bef' || head === 'before') return wrap('BEF', t.slice(1));
  if (head === 'aft' || head === 'after') return wrap('AFT', t.slice(1));
  if (head === 'bet' || head === 'between' || head === 'btw') {
    const i = t.findIndex((x, idx) => idx > 0 && (x === 'and' || x === '&' || x === '-' || x === '–'));
    if (i < 0) return null;
    const a = parseSingle(t.slice(1, i));
    const b = parseSingle(t.slice(i + 1));
    if (!a || !b) return null;
    return { text: `BET ${a.text} AND ${b.text}`, exact: a.exact && b.exact };
  }
  if (head === 'from') {
    const i = t.indexOf('to');
    if (i < 0) return wrap('FROM', t.slice(1));
    const a = parseSingle(t.slice(1, i));
    const b = parseSingle(t.slice(i + 1));
    if (!a || !b) return null;
    return { text: `FROM ${a.text} TO ${b.text}`, exact: a.exact && b.exact };
  }
  if (head === 'to' || head === 'until') return wrap('TO', t.slice(1));
  return parseSingle(t);
}

function wrap(keyword: string, rest: string[]): ParsedDate | null {
  const d = parseSingle(rest);
  return d ? { text: `${keyword} ${d.text}`, exact: d.exact } : null;
}

function parseSingle(tokens: string[]): ParsedDate | null {
  const t = [...tokens];
  if (t.length === 0) return null;
  let calendar = '';
  let exact = true;

  // Calendar escape, e.g. "@#DJULIAN@" or "@#DFRENCH R@" (which tokenizes as two tokens).
  if (t[0].startsWith('@#d')) {
    let key = t.shift()!;
    if (!key.endsWith('@') && t.length) key += ' ' + t.shift();
    calendar = CALENDARS[key] ?? CALENDARS[key.split(' ')[0]] ?? '';
    if (!calendar) return null;
  } else if (CALENDARS[t[0]]) {
    calendar = CALENDARS[t.shift()!];
  }
  if (calendar === 'GREGORIAN') calendar = '';

  let epoch = '';
  if (t.length && (t[t.length - 1] === 'bce' || t[t.length - 1] === 'bc')) {
    t.pop();
    epoch = 'BCE';
  }
  if (t.length === 0 || t.length > 3) return null;

  // Year (possibly a dual year like 1750/51).
  const yearTok = t.pop()!;
  const ym = /^(\d{1,4})(?:\/(\d{1,2}))?$/.exec(yearTok);
  if (!ym) return null;
  let year = Number(ym[1]);
  if (ym[2]) {
    // Dual dating: 1750/51 means the year 1751 in today's reckoning. Keep the original as a phrase.
    const tail = ym[2];
    const base = Math.floor(year / 10 ** tail.length) * 10 ** tail.length;
    let second = base + Number(tail);
    if (second < year) second += 10 ** tail.length;
    year = second;
    exact = false;
  }

  let month = '';
  let day: number | undefined;
  for (const tok of t) {
    if (/^\d{1,2}$/.test(tok)) {
      if (day !== undefined) return null;
      day = Number(tok);
    } else {
      const up = tok.toUpperCase();
      const m = MONTHS[tok] ?? (FRENCH_MONTHS.includes(up) || HEBREW_MONTHS.includes(up) ? up : undefined);
      if (!m || month) return null;
      month = m;
    }
  }
  if (day !== undefined && (!month || day < 1 || day > 31)) return null;

  const parts = [calendar, day !== undefined ? String(day) : '', month, String(year), epoch].filter(Boolean);
  return { text: parts.join(' '), exact };
}

// ---------------------------------------------------------------------------
// Display

export function formatDate(value: string | undefined, phrase?: string): string {
  if (phrase) return phrase;
  if (!value) return '';
  const t = value.trim().split(/\s+/);
  const words: string[] = [];
  let i = 0;
  const rangeWord: Record<string, string> = {
    ABT: 'abt.', CAL: 'calc.', EST: 'est.', BEF: 'before', AFT: 'after', BET: 'between', AND: 'and', FROM: 'from', TO: 'to',
  };
  let calendarNote = '';
  while (i < t.length) {
    const tok = t[i];
    if (rangeWord[tok]) words.push(rangeWord[tok]);
    else if (tok === 'JULIAN' || tok === 'HEBREW' || tok === 'FRENCH_R') {
      calendarNote = tok === 'JULIAN' ? ' (Julian)' : tok === 'HEBREW' ? ' (Hebrew)' : ' (French Republican)';
    } else if (tok === 'GREGORIAN') {
      // default
    } else if (MONTH_LABEL[tok]) words.push(MONTH_LABEL[tok]);
    else if (tok === 'BCE') words.push('BCE');
    else words.push(tok.charAt(0) + tok.slice(1).toLowerCase());
    i++;
  }
  return words.join(' ') + calendarNote;
}

/** The first year mentioned in a date value (negative for BCE), for sorting and lifespans. */
export function dateYear(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const m = /(?:^|\s)(\d{1,4})(\s+BCE)?(?=\s|$)/.exec(value.replace(/\b\d{1,2}\s+(?=[A-Z]{3,4}\s)/g, ''));
  if (!m) return undefined;
  const y = Number(m[1]);
  return m[2] ? -y : y;
}

/** A sortable number (yyyymmdd) for ordering events; undefined when there is no year. */
export function dateSortKey(value: string | undefined): number | undefined {
  if (!value) return undefined;
  const y = dateYear(value);
  if (y === undefined) return undefined;
  const m = /\b(?:(\d{1,2})\s+)?(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)\b/.exec(value);
  const month = m ? MONTH_NUM[m[2]] : 0;
  const day = m?.[1] ? Number(m[1]) : 0;
  let key = y * 10000 + month * 100 + day;
  if (/^BEF\b/.test(value)) key -= 0.5;
  if (/^AFT\b/.test(value)) key += 0.5;
  return key;
}
