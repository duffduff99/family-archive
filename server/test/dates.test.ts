import { describe, expect, it } from 'vitest';
import { dateSortKey, dateYear, formatDate, normalizeDate } from '../src/gedcom/dates.js';

describe('normalizeDate', () => {
  const cases: [string, string, string?][] = [
    ['12 Jan 1850', '12 JAN 1850'],
    ['12 JAN 1850', '12 JAN 1850'],
    ['Jan 1850', 'JAN 1850'],
    ['1850', '1850'],
    ['Abt. 1790', 'ABT 1790'],
    ['about 1790', 'ABT 1790'],
    ['circa 1790', 'ABT 1790'],
    ['c. 1790', 'ABT 1790'],
    ['Bef 1800', 'BEF 1800'],
    ['before 3 March 1800', 'BEF 3 MAR 1800'],
    ['after 1800', 'AFT 1800'],
    ['Bet. 1801 and 1803', 'BET 1801 AND 1803'],
    ['between Jan 1801 & 1803', 'BET JAN 1801 AND 1803'],
    ['from 2010 to 2014', 'FROM 2010 TO 2014'],
    ['1850-1855', 'BET 1850 AND 1855'],
    ['1850-03-12', '12 MAR 1850'],
    ['March 12, 1850', '12 MAR 1850'],
    ['12th March 1850', '12 MAR 1850'],
    ['Sept. 1861', 'SEP 1861'],
    ['@#DJULIAN@ 1 MAR 1700', 'JULIAN 1 MAR 1700'],
    ['est 1700', 'EST 1700'],
    ['44 BC', '44 BCE'],
  ];
  for (const [input, value] of cases) {
    it(`"${input}"`, () => expect(normalizeDate(input)).toEqual({ value }));
  }

  it('keeps dual years as a phrase', () => {
    expect(normalizeDate('11 Feb 1750/51')).toEqual({ value: '11 FEB 1751', phrase: '11 Feb 1750/51' });
  });
  it('keeps unreadable dates as a phrase only', () => {
    expect(normalizeDate('3/4/1872')).toEqual({ value: '', phrase: '3/4/1872' });
    expect(normalizeDate('the spring after the flood')).toEqual({ value: '', phrase: 'the spring after the flood' });
  });
  it('reads 5.5.1 phrases', () => {
    expect(normalizeDate('(Easter Sunday)')).toEqual({ value: '', phrase: 'Easter Sunday' });
    expect(normalizeDate('INT 1850 (about when the mill opened)')).toEqual({ value: '1850', phrase: 'about when the mill opened' });
  });
  it('rejects impossible days', () => {
    expect(normalizeDate('45 Jan 1850').value).toBe('');
  });
  it('empty input', () => expect(normalizeDate('  ')).toEqual({ value: '' }));
});

describe('formatDate / dateYear', () => {
  it('formats', () => {
    expect(formatDate('12 JAN 1850')).toBe('12 Jan 1850');
    expect(formatDate('ABT 1790')).toBe('abt. 1790');
    expect(formatDate('BET 1801 AND 1803')).toBe('between 1801 and 1803');
    expect(formatDate('JULIAN 1 MAR 1700')).toBe('1 Mar 1700 (Julian)');
    expect(formatDate('', 'Easter')).toBe('Easter');
  });
  it('years', () => {
    expect(dateYear('12 JAN 1850')).toBe(1850);
    expect(dateYear('ABT 1790')).toBe(1790);
    expect(dateYear('BET 1801 AND 1803')).toBe(1801);
    expect(dateYear('JULIAN 1 MAR 1700')).toBe(1700);
    expect(dateYear('44 BCE')).toBe(-44);
    expect(dateYear('')).toBeUndefined();
  });
  it('sort keys order dates', () => {
    expect(dateSortKey('12 JAN 1850')!).toBeLessThan(dateSortKey('3 FEB 1850')!);
    expect(dateSortKey('BEF 1850')!).toBeLessThan(dateSortKey('1850')!);
  });
});
