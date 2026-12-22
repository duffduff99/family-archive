/**
 * Layout for the "hourglass" family chart around one focus person:
 *   - ancestors above (parents, grandparents... up to `up` generations)
 *   - the focus person in the middle, with partners beside them and siblings on either side
 *   - descendants below (children, grandchildren... down to `down` generations)
 * Coordinates are in chart pixels; each card's (x, y) is its top-left corner.
 */
import type { GraphFamily, GraphPerson } from '../lib/types';

export const CARD_W = 208;
export const CARD_H = 72;
const GAP = 24; // between unrelated cards
const COUPLE_GAP = 16; // between partners
const V_GAP = 64;
const ROW = CARD_H + V_GAP;

export type CardRole = 'focus' | 'ancestor' | 'partner' | 'sibling' | 'descendant';

export interface Card {
  key: string;
  pid: string;
  x: number;
  y: number;
  role: CardRole;
  moreUp: boolean;
  moreDown: boolean;
}

export interface ChartLayout {
  cards: Card[];
  paths: string[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
}

export interface LayoutOptions {
  up: number;
  down: number;
  siblings: boolean;
}

export function layoutChart(people: Map<string, GraphPerson>, families: Map<string, GraphFamily>, focusId: string, opts: LayoutOptions): ChartLayout {
  const cards: Card[] = [];
  const paths: string[] = [];
  const used = new Map<string, number>();

  const parentsOf = (pid: string): string[] => {
    const p = people.get(pid);
    const fam = p?.famc.map((f) => families.get(f)).find((f) => f && f.partners.length > 0);
    return fam ? fam.partners.filter((x) => people.has(x)) : [];
  };
  const hasParents = (pid: string) => parentsOf(pid).length > 0;
  const spouseFamilies = (pid: string): GraphFamily[] => (people.get(pid)?.fams ?? []).map((f) => families.get(f)).filter((f): f is GraphFamily => !!f);
  const hasChildren = (pid: string) => spouseFamilies(pid).some((f) => f.children.length > 0);
  const siblingsOf = (pid: string): string[] => {
    const p = people.get(pid);
    const fam = p?.famc.map((f) => families.get(f)).find(Boolean);
    return fam ? fam.children.filter((c) => c !== pid && people.has(c)) : [];
  };

  const addCard = (pid: string, x: number, y: number, role: CardRole, moreUp: boolean, moreDown: boolean) => {
    const n = used.get(pid) ?? 0;
    used.set(pid, n + 1);
    cards.push({ key: n === 0 ? pid : `${pid}#${n}`, pid, x, y, role, moreUp, moreDown });
  };

  // Elbow connector: from parent anchors down to a bus line, then down to each child.
  const connect = (anchors: { x: number; y: number }[], childTops: { x: number; y: number }[]) => {
    if (anchors.length === 0 || childTops.length === 0) return;
    const busY = childTops[0].y - V_GAP / 2;
    const xs = [...anchors.map((a) => a.x), ...childTops.map((c) => c.x)];
    let d = '';
    for (const a of anchors) d += `M${a.x},${a.y}V${busY}`;
    d += `M${Math.min(...xs)},${busY}H${Math.max(...xs)}`;
    for (const c of childTops) d += `M${c.x},${busY}V${c.y}`;
    paths.push(d);
  };

  // ---------------------------------------------------------------- ancestors
  const ancWidthMemo = new Map<string, number>();
  const ancWidth = (pid: string, gen: number): number => {
    const key = `${pid}:${gen}`;
    const m = ancWidthMemo.get(key);
    if (m !== undefined) return m;
    let w = CARD_W;
    if (gen < opts.up) {
      const ps = parentsOf(pid);
      if (ps.length) w = Math.max(CARD_W, ps.reduce((s, p) => s + ancWidth(p, gen + 1), 0) + GAP * (ps.length - 1));
    }
    ancWidthMemo.set(key, w);
    return w;
  };

  /** Place the parents (and their ancestors) of a person whose card is centered at cx, row y. */
  const placeParents = (pid: string, gen: number, cx: number, y: number, childCenters: number[]) => {
    if (gen > opts.up) return;
    const ps = parentsOf(pid);
    if (!ps.length) return;
    const widths = ps.map((p) => ancWidth(p, gen));
    const total = widths.reduce((a, b) => a + b, 0) + GAP * (ps.length - 1);
    let left = cx - total / 2;
    const py = y - ROW;
    const anchors: { x: number; y: number }[] = [];
    ps.forEach((p, i) => {
      const pcx = left + widths[i] / 2;
      addCard(p, pcx - CARD_W / 2, py, 'ancestor', gen >= opts.up && hasParents(p), false);
      anchors.push({ x: pcx, y: py + CARD_H });
      placeParents(p, gen + 1, pcx, py, [pcx]);
      left += widths[i] + GAP;
    });
    // Couple line between the two parents.
    if (anchors.length === 2) paths.push(`M${anchors[0].x + CARD_W / 2},${py + CARD_H / 2}H${anchors[1].x - CARD_W / 2}`);
    connect(anchors, childCenters.map((x) => ({ x, y })));
  };

  // -------------------------------------------------------------- descendants
  interface Unit {
    pid: string;
    order: { pid: string; fam?: GraphFamily }[]; // left-to-right cards in the row (partners carry their family)
    rowWidth: number;
    blocks: { fam: GraphFamily; children: string[] }[];
    width: number;
  }
  const unitMemo = new Map<string, Unit>();
  const unit = (pid: string, depth: number): Unit => {
    const key = `${pid}:${depth}`;
    const m = unitMemo.get(key);
    if (m) return m;
    const fams = spouseFamilies(pid);
    const partners = fams.map((f) => ({ fam: f, partner: f.partners.find((x) => x !== pid && people.has(x)) }));
    // Partners alternate right / left of the person: [P2] [person] [P1] [P3]
    const order: Unit['order'] = [{ pid }];
    partners.forEach((pp, i) => {
      if (!pp.partner) return;
      if (i % 2 === 1) order.unshift({ pid: pp.partner, fam: pp.fam });
      else order.push({ pid: pp.partner, fam: pp.fam });
    });
    const rowWidth = order.length * CARD_W + (order.length - 1) * COUPLE_GAP;
    // Children blocks follow the left-to-right order of the partners.
    const famOrder = [...fams].sort((a, b) => {
      const ia = order.findIndex((o) => o.fam === a);
      const ib = order.findIndex((o) => o.fam === b);
      return (ia < 0 ? 0.5 : ia) - (ib < 0 ? 0.5 : ib);
    });
    const blocks = depth < opts.down ? famOrder.map((f) => ({ fam: f, children: f.children.filter((c) => people.has(c)) })).filter((b) => b.children.length) : [];
    const kids = blocks.flatMap((b) => b.children);
    const childrenWidth = kids.reduce((s, c) => s + unit(c, depth + 1).width, 0) + GAP * Math.max(0, kids.length - 1);
    const u: Unit = { pid, order, rowWidth, blocks, width: Math.max(rowWidth, childrenWidth) };
    unitMemo.set(key, u);
    return u;
  };

  /** Place a person (and partners, and descendants) with the person's card centered at cx. */
  const placeUnit = (pid: string, depth: number, personCx: number, y: number, role: CardRole) => {
    const u = unit(pid, depth);
    const idx = u.order.findIndex((o) => o.pid === pid);
    const rowLeft = personCx - CARD_W / 2 - idx * (CARD_W + COUPLE_GAP);
    const centers = new Map<string, number>();
    u.order.forEach((o, i) => {
      const x = rowLeft + i * (CARD_W + COUPLE_GAP);
      centers.set(o.pid, x + CARD_W / 2);
      if (o.pid === pid) addCard(pid, x, y, role, role !== 'focus' && role !== 'ancestor' && hasParents(pid) && role !== 'descendant', depth >= opts.down && hasChildren(pid));
      else {
        addCard(o.pid, x, y, 'partner', hasParents(o.pid), false);
        // Partner line
        const a = Math.min(centers.get(pid) ?? x, x + CARD_W / 2);
        const b = Math.max(centers.get(pid) ?? x, x + CARD_W / 2);
        if (centers.has(pid)) paths.push(`M${a + CARD_W / 2},${y + CARD_H / 2}H${b - CARD_W / 2}`);
      }
    });
    // Second pass for partner lines placed before the person card was positioned.
    u.order.forEach((o) => {
      if (o.pid === pid) return;
      const pc = centers.get(pid)!;
      const oc = centers.get(o.pid)!;
      if (oc < pc) paths.push(`M${oc + CARD_W / 2},${y + CARD_H / 2}H${pc - CARD_W / 2}`);
    });

    if (!u.blocks.length) return;
    const kids = u.blocks.flatMap((b) => b.children);
    const widths = kids.map((c) => unit(c, depth + 1).width);
    const childrenWidth = widths.reduce((a, b) => a + b, 0) + GAP * (kids.length - 1);
    const rowCenter = rowLeft + u.rowWidth / 2;
    let left = rowCenter - childrenWidth / 2;
    const cy = y + ROW;
    let k = 0;
    for (const block of u.blocks) {
      const partner = block.fam.partners.find((x) => x !== pid);
      const anchorX = partner && centers.has(partner) ? (centers.get(pid)! + centers.get(partner)!) / 2 : centers.get(pid)!;
      const anchorY = partner && centers.has(partner) ? y + CARD_H / 2 : y + CARD_H;
      const tops: { x: number; y: number }[] = [];
      for (const c of block.children) {
        const w = widths[k++];
        const ccx = left + w / 2;
        // The child's own card sits at the center of its partner row, not of its whole subtree.
        const cu = unit(c, depth + 1);
        const cIdx = cu.order.findIndex((o) => o.pid === c);
        const rowStart = ccx - cu.rowWidth / 2;
        const childCardCx = rowStart + cIdx * (CARD_W + COUPLE_GAP) + CARD_W / 2;
        placeUnit(c, depth + 1, childCardCx, cy, 'descendant');
        tops.push({ x: childCardCx, y: cy });
        left += w + GAP;
      }
      connect([{ x: anchorX, y: anchorY }], tops);
    }
  };

  // ------------------------------------------------------------------- focus row
  if (!people.has(focusId)) return { cards: [], paths: [], bounds: { minX: 0, minY: 0, maxX: 0, maxY: 0 } };
  const focusUnit = unit(focusId, 0);
  placeUnit(focusId, 0, 0, 0, 'focus');
  const focusIdx = focusUnit.order.findIndex((o) => o.pid === focusId);
  const rowLeft = -CARD_W / 2 - focusIdx * (CARD_W + COUPLE_GAP);
  const rowRight = rowLeft + focusUnit.rowWidth;

  const childCenters = [0];
  if (opts.siblings) {
    const focusYear = people.get(focusId)?.birthYear;
    const sibs = siblingsOf(focusId);
    const focusPos = (() => {
      // Siblings arrive sorted by birth; find where the focus person falls among them.
      const all = people.get(focusId)?.famc.map((f) => families.get(f)).find(Boolean)?.children ?? [];
      const i = all.indexOf(focusId);
      if (i >= 0) return i;
      return sibs.filter((s) => (people.get(s)?.birthYear ?? 9999) < (focusYear ?? 9999)).length;
    })();
    const older = sibs.slice(0, focusPos).reverse();
    const younger = sibs.slice(focusPos);
    older.forEach((s, i) => {
      const x = rowLeft - (i + 1) * (CARD_W + GAP);
      addCard(s, x, 0, 'sibling', false, hasChildren(s));
      childCenters.push(x + CARD_W / 2);
    });
    younger.forEach((s, i) => {
      const x = rowRight + GAP + i * (CARD_W + GAP);
      addCard(s, x, 0, 'sibling', false, hasChildren(s));
      childCenters.push(x + CARD_W / 2);
    });
  }
  if (opts.up > 0) placeParents(focusId, 1, 0, 0, childCenters);
  else {
    const focusCard = cards.find((c) => c.role === 'focus');
    if (focusCard) focusCard.moreUp = hasParents(focusId);
  }

  const bounds = cards.reduce(
    (b, c) => ({ minX: Math.min(b.minX, c.x), minY: Math.min(b.minY, c.y), maxX: Math.max(b.maxX, c.x + CARD_W), maxY: Math.max(b.maxY, c.y + CARD_H) }),
    { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity },
  );
  return { cards, paths, bounds };
}
