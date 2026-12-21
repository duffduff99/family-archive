import type { GraphPerson } from './types';

export function fold(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

/**
 * Rank people for a search query. Every word must match the start of a name part
 * (or a year); earlier and more complete matches rank higher.
 */
export function searchPeople(people: GraphPerson[], query: string, limit = 50): GraphPerson[] {
  const words = fold(query).split(/[\s,]+/).filter(Boolean);
  if (words.length === 0) return [];
  const scored: { p: GraphPerson; score: number }[] = [];
  for (const p of people) {
    const parts = fold(`${p.given} ${p.surname}`).split(/[\s-]+/).filter(Boolean);
    let score = 0;
    let ok = true;
    for (const w of words) {
      if (/^\d{3,4}$/.test(w)) {
        const y = Number(w);
        if (p.birthYear === y || p.deathYear === y) score += 3;
        else if (p.birthYear && Math.abs(p.birthYear - y) <= 2) score += 1;
        else {
          ok = false;
          break;
        }
        continue;
      }
      const i = parts.findIndex((part) => part.startsWith(w));
      if (i < 0) {
        if (parts.some((part) => part.includes(w)) && w.length >= 3) score += 0.5;
        else {
          ok = false;
          break;
        }
      } else {
        score += parts[i] === w ? 4 : 2;
        if (fold(p.surname).startsWith(w)) score += 0.5;
      }
    }
    if (ok) scored.push({ p, score });
  }
  scored.sort((a, b) => b.score - a.score || a.p.name.localeCompare(b.p.name));
  return scored.slice(0, limit).map((s) => s.p);
}

export function lifespanOf(p: { birthYear?: number; deathYear?: number; living: boolean }): string {
  const b = p.birthYear !== undefined ? String(p.birthYear) : '';
  const d = p.deathYear !== undefined ? String(p.deathYear) : '';
  if (p.living && !d) return b ? `${b} – Living` : 'Living';
  if (!b && !d) return '';
  return `${b || '?'} – ${d || '?'}`;
}
