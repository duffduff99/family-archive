/**
 * Decides who the faces in the archive might be. Pure functions: no files, no database.
 *
 * What is known about people always comes from the GEDCOM files: a face tag (CROP) says exactly
 * whose face it is. A photo with a single face, linked to a single person, counts as well.
 * Everything else is a suggestion that a person has to confirm.
 */
import type { Crop, FileLink } from '../api-types.js';

/** Similarity (cosine) from which a face is worth suggesting, and from which it is a strong match. */
export const POSSIBLE = 0.4;
export const STRONG = 0.55;
/** Lower bar when the person is already linked to the photo and only the right face has to be found. */
const LINKED = 0.3;

export interface FaceRow {
  id: number;
  path: string;
  box: Crop;
  print: Float32Array | null;
}

export type PersonKey = string; // `${treeId}\u0000${personId}`
export const personKey = (treeId: string, personId: string): PersonKey => `${treeId}\u0000${personId}`;

export interface PhotoFaces {
  path: string;
  faces: FaceRow[];
  links: FileLink[];
}

export interface Known {
  /** Who each face is known to be (face id -> people; one per tree at most). */
  byFace: Map<number, FileLink[]>;
  /** Faces that show what a person looks like. */
  references: Map<PersonKey, number[]>;
}

/** Match the face tags in the trees to the faces found in the photos. */
export function knownFaces(photos: Iterable<PhotoFaces>): Known {
  const byFace = new Map<number, FileLink[]>();
  const references = new Map<PersonKey, number[]>();
  const add = (face: FaceRow, link: FileLink) => {
    const list = byFace.get(face.id) ?? [];
    list.push(link);
    byFace.set(face.id, list);
    if (!face.print) return;
    const key = personKey(link.treeId, link.personId);
    references.set(key, [...(references.get(key) ?? []), face.id]);
  };
  for (const { faces, links } of photos) {
    if (!faces.length) continue;
    const perTree = new Map<string, number>();
    for (const l of links) perTree.set(l.treeId, (perTree.get(l.treeId) ?? 0) + 1);
    for (const l of links) {
      if (l.crop) {
        const face = faceInCrop(faces, l.crop);
        if (face) add(face, l);
      } else if (faces.length === 1 && perTree.get(l.treeId) === 1) {
        add(faces[0], l);
      }
    }
  }
  return { byFace, references };
}

/** The face a hand-drawn or saved tag is about: inside the tag, and closest to its middle for its size. */
export function faceInCrop(faces: FaceRow[], crop: Crop): FaceRow | undefined {
  let best: FaceRow | undefined;
  let bestScore = 0;
  for (const f of faces) {
    const cx = f.box.left + f.box.width / 2;
    const cy = f.box.top + f.box.height / 2;
    if (cx < crop.left || cy < crop.top || cx > crop.left + crop.width || cy > crop.top + crop.height) continue;
    const off = Math.hypot((cx - crop.left) / crop.width - 0.5, (cy - crop.top) / crop.height - 0.5);
    const fill = Math.min(1, (f.box.width * f.box.height) / (crop.width * crop.height));
    const score = (1 - off) * Math.sqrt(fill);
    if (score > bestScore) {
      best = f;
      bestScore = score;
    }
  }
  return best;
}

export interface Match {
  face: FaceRow;
  person: PersonKey;
  score: number;
  /** The person is already linked to this photo, but not to a face in it. */
  linked: boolean;
}

/**
 * The best guess for every face nobody has been matched to yet. Within one photo and tree a person
 * is suggested for one face at most, and a face gets one person at most.
 */
export function suggestMatches(
  photos: Iterable<PhotoFaces>,
  known: Known,
  similarity: (faceId: number, referenceId: number) => number,
  rejected: (face: FaceRow, person: PersonKey) => boolean,
): Match[] {
  const out: Match[] = [];
  const people = [...known.references];
  if (!people.length) return out;
  for (const { faces, links } of photos) {
    const present = new Set(faces.flatMap((f) => (known.byFace.get(f.id) ?? []).map((l) => personKey(l.treeId, l.personId))));
    const linked = new Set(links.map((l) => personKey(l.treeId, l.personId)));
    // Tagged on something the detector does not see as a face: do not suggest them again here.
    for (const l of links) if (l.crop) present.add(personKey(l.treeId, l.personId));
    const options: Match[] = [];
    for (const face of faces) {
      if (!face.print) continue;
      const treesDone = new Set((known.byFace.get(face.id) ?? []).map((l) => l.treeId));
      for (const [person, refs] of people) {
        if (treesDone.has(treeOf(person)) || present.has(person)) continue;
        let score = -1;
        for (const r of refs) score = Math.max(score, similarity(face.id, r));
        const isLinked = linked.has(person);
        if (score < (isLinked ? LINKED : POSSIBLE) || rejected(face, person)) continue;
        options.push({ face, person, score, linked: isLinked });
      }
    }
    options.sort((a, b) => b.score - a.score);
    const usedFaces = new Set<string>();
    const usedPeople = new Set<PersonKey>();
    for (const o of options) {
      const faceInTree = `${o.face.id}:${treeOf(o.person)}`;
      if (usedFaces.has(faceInTree) || usedPeople.has(o.person)) continue;
      usedFaces.add(faceInTree);
      usedPeople.add(o.person);
      out.push(o);
    }
  }
  return out.sort((a, b) => b.score - a.score);
}

const treeOf = (key: PersonKey) => key.slice(0, key.indexOf('\u0000'));

/** The words in a name or file name: "MaryBrennan_1930.jpg" -> mary, brennan. */
export function nameWords(s: string): string[] {
  return s
    .replace(/(\p{Ll})(\p{Lu})/gu, '$1 $2')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f'’]/g, '')
    .toLowerCase()
    .split(/[^\p{L}]+/u)
    .filter((w) => w.length > 1);
}

/** Finds people whose first name and surname both appear in a file name. */
export class NameFinder<T> {
  private bySurname = new Map<string, Map<string, { first: string; surname: string[]; people: T[] }>>();

  add(given: string, surname: string, person: T): void {
    const first = nameWords(given)[0];
    const last = nameWords(surname);
    if (!first || !last.length) return;
    const names = this.bySurname.get(last[0]) ?? new Map();
    this.bySurname.set(last[0], names);
    const full = [first, ...last].join(' ');
    const entry = names.get(full) ?? { first, surname: last, people: [] };
    names.set(full, entry);
    entry.people.push(person);
  }

  /** One list per name found; more than one person in a list means they share that name. */
  find(fileName: string): T[][] {
    const words = new Set(nameWords(fileName.replace(/\.[^.]+$/, '')));
    const out: T[][] = [];
    for (const w of words) {
      for (const n of this.bySurname.get(w)?.values() ?? []) if (words.has(n.first) && n.surname.every((s) => words.has(s))) out.push(n.people);
    }
    return out;
  }
}
