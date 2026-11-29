/**
 * Path geometry of `\addplot fill between` (behaviour AE, design/pgfplots-behaviour.md):
 * the region between two named paths, split at their intersections, and soft
 * clipping. Pure functions on paths in the axis' local canvas coordinates (pt).
 *
 * Written from the pgfplots manual (pgfplots.libs.fillbetween.tex) and the
 * measurements of experiment E30; no pgfplots source was read. Intersections
 * follow PGF's `intersections` library (LPPL, pgflibraryintersections.code.tex),
 * which `split` and `soft clip` use (manual): exact for two lines, a 0.1pt
 * subdivision for curves, so split points on curves match TeX's (AE4).
 */

export type FbPoint = { x: number; y: number };
export type FbSegment = { kind: "L"; to: FbPoint } | { kind: "C"; c1: FbPoint; c2: FbPoint; to: FbPoint };
/** A subpath: a moveto and the segments after it. */
export type FbSubpath = { start: FbPoint; segments: FbSegment[]; closed: boolean };
export type FbPath = FbSubpath[];

export type FbCommand =
  | { kind: "M"; to: FbPoint }
  | { kind: "L"; to: FbPoint }
  | { kind: "C"; c1: FbPoint; c2: FbPoint; to: FbPoint }
  | { kind: "Z" };

/** A rectangle from the corner (x0, y0) to the corner (x1, y1) (not normalised: the order of a `rectangle` path as written). */
export type FbRect = { x0: number; y0: number; x1: number; y1: number };

const samePoint = (a: FbPoint, b: FbPoint): boolean => a.x === b.x && a.y === b.y;

/** Reads moveto/lineto/curveto/closepath commands into subpaths (a segment after a closepath starts a subpath at the closed one's start). */
export function pathFromCommands(commands: readonly FbCommand[]): FbPath {
  const path: FbPath = [];
  let current: FbSubpath | null = null;
  for (const command of commands) {
    if (command.kind === "M") {
      current = { start: command.to, segments: [], closed: false };
      path.push(current);
      continue;
    }
    if (command.kind === "Z") {
      if (current) current.closed = true;
      continue;
    }
    if (!current || current.closed) {
      const start: FbPoint = current ? current.start : command.to;
      current = { start, segments: [], closed: false };
      path.push(current);
    }
    current.segments.push(command.kind === "L" ? { kind: "L", to: command.to } : { kind: "C", c1: command.c1, c2: command.c2, to: command.to });
  }
  return path;
}

export function pathToCommands(path: FbPath, close: boolean): FbCommand[] {
  const out: FbCommand[] = [];
  path.forEach((sub, index) => {
    out.push({ kind: "M", to: sub.start });
    for (const segment of sub.segments) out.push(segment.kind === "L" ? { kind: "L", to: segment.to } : { kind: "C", c1: segment.c1, c2: segment.c2, to: segment.to });
    if (sub.closed || (close && index === path.length - 1)) out.push({ kind: "Z" });
  });
  return out;
}

export function subpathEnd(sub: FbSubpath): FbPoint {
  return sub.segments.at(-1)?.to ?? sub.start;
}

export function isClosedPath(path: FbPath): boolean {
  return path.some((sub) => sub.closed);
}

/**
 * `inner moveto=connect` (manual): inner movetos become linetos; movetos with
 * nothing after them are dropped (adjacent movetos collapse, an empty moveto
 * at the end disappears).
 */
export function connectInnerMovetos(path: FbPath): FbPath {
  const subs = path.filter((sub) => sub.segments.length > 0);
  const first = subs[0];
  if (!first) return path.length > 0 && path[0] ? [{ ...path[0], segments: [] }] : [];
  const out: FbSubpath = { start: first.start, segments: [...first.segments], closed: false };
  for (const sub of subs.slice(1)) {
    const end = subpathEnd(out);
    if (!samePoint(end, sub.start)) out.segments.push({ kind: "L", to: sub.start });
    out.segments.push(...sub.segments);
  }
  return [out];
}

export function reversePath(path: FbPath): FbPath {
  return [...path].reverse().map((sub) => {
    const points = [sub.start, ...sub.segments.map((segment) => segment.to)];
    const segments: FbSegment[] = [];
    for (let i = sub.segments.length - 1; i >= 0; i -= 1) {
      const segment = sub.segments[i];
      const to = points[i];
      if (!segment || !to) continue;
      segments.push(segment.kind === "L" ? { kind: "L", to } : { kind: "C", c1: segment.c2, c2: segment.c1, to });
    }
    return { start: points[points.length - 1] ?? sub.start, segments, closed: sub.closed };
  });
}

/**
 * The direction `reverse=auto` compares (manual `fill between/reverse`): the
 * sign of x between the first two points, or of y when their x are equal; 0
 * when the path has fewer than two distinct first points.
 */
export function pathDirection(path: FbPath): number {
  const sub = path[0];
  const second = sub?.segments[0]?.to;
  if (!sub || !second) return 0;
  const dx = second.x - sub.start.x;
  if (dx !== 0) return Math.sign(dx);
  return Math.sign(second.y - sub.start.y);
}

/**
 * Appends `tail` to `head` the way fill between joins its inputs: the first
 * moveto of `tail` becomes a lineto, dropped when it repeats the current point
 * (E30 `same-end`, split segments); later subpaths of `tail` keep their movetos.
 */
export function joinPaths(head: FbPath, tail: FbPath): FbPath {
  const last = head[head.length - 1];
  const [first, ...rest] = tail;
  if (!last) return tail.map((sub) => ({ ...sub, segments: [...sub.segments] }));
  if (!first) return head;
  const joined: FbSubpath = { ...last, segments: [...last.segments] };
  if (!samePoint(subpathEnd(joined), first.start)) joined.segments.push({ kind: "L", to: first.start });
  joined.segments.push(...first.segments);
  return [...head.slice(0, -1), joined, ...rest.map((sub) => ({ ...sub, segments: [...sub.segments] }))];
}

// ---------------------------------------------------------------------------
// Segment evaluation and subdivision

type Flat = { from: FbPoint; segment: FbSegment; sub: number; index: number };

function flatten(path: FbPath): Flat[] {
  const out: Flat[] = [];
  path.forEach((sub, subIndex) => {
    let from = sub.start;
    for (const segment of sub.segments) {
      out.push({ from, segment, sub: subIndex, index: out.length });
      from = segment.to;
    }
  });
  return out;
}

function lerp(a: FbPoint, b: FbPoint, t: number): FbPoint {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}

function pointAt(from: FbPoint, segment: FbSegment, t: number): FbPoint {
  if (segment.kind === "L") return lerp(from, segment.to, t);
  const u = 1 - t;
  const a = u * u * u; const b = 3 * u * u * t; const c = 3 * u * t * t; const d = t * t * t;
  return {
    x: a * from.x + b * segment.c1.x + c * segment.c2.x + d * segment.to.x,
    y: a * from.y + b * segment.c1.y + c * segment.c2.y + d * segment.to.y
  };
}

/** The part of a segment between parameters t0 < t1 (de Casteljau for curves). */
function subSegment(from: FbPoint, segment: FbSegment, t0: number, t1: number): { from: FbPoint; segment: FbSegment } {
  if (segment.kind === "L") return { from: lerp(from, segment.to, t0), segment: { kind: "L", to: lerp(from, segment.to, t1) } };
  const split = (p0: FbPoint, p1: FbPoint, p2: FbPoint, p3: FbPoint, t: number) => {
    const a = lerp(p0, p1, t); const b = lerp(p1, p2, t); const c = lerp(p2, p3, t);
    const d = lerp(a, b, t); const e = lerp(b, c, t); const f = lerp(d, e, t);
    return { left: [p0, a, d, f] as const, right: [f, e, c, p3] as const };
  };
  let p: readonly [FbPoint, FbPoint, FbPoint, FbPoint] = [from, segment.c1, segment.c2, segment.to];
  if (t1 < 1) p = split(p[0], p[1], p[2], p[3], t1).left;
  if (t0 > 0) p = split(p[0], p[1], p[2], p[3], t1 > 0 ? t0 / t1 : 0).right;
  return { from: p[0], segment: { kind: "C", c1: p[1], c2: p[2], to: p[3] } };
}

function segmentBox(from: FbPoint, segment: FbSegment): FbRect {
  const xs = segment.kind === "L" ? [from.x, segment.to.x] : [from.x, segment.c1.x, segment.c2.x, segment.to.x];
  const ys = segment.kind === "L" ? [from.y, segment.to.y] : [from.y, segment.c1.y, segment.c2.y, segment.to.y];
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
}

// ---------------------------------------------------------------------------
// Intersections, as PGF's `intersections` library computes them
// (pgflibraryintersections.code.tex, LPPL): two line segments exactly; a pair
// with a curve by subdividing both (a line becomes the cubic with control
// points at its thirds) until both bounding boxes are below 0.1pt, the
// solution being the mean of the two boxes and its times the middles of the
// two parameter cells; a solution closer than 1pt (in x and y) to an
// earlier one is a duplicate.

export type FbIntersection = { first: number; second: number; point: FbPoint };

const PGF_TOLERANCE = 0.1;
const PGF_DUPLICATE = 1;

type Quad = readonly [FbPoint, FbPoint, FbPoint, FbPoint];

function cubicOf(from: FbPoint, segment: FbSegment): Quad {
  if (segment.kind === "C") return [from, segment.c1, segment.c2, segment.to];
  return [from, lerp(from, segment.to, 1 / 3), lerp(from, segment.to, 2 / 3), segment.to];
}

function halves(q: Quad): [Quad, Quad] {
  const a = lerp(q[0], q[1], 0.5); const b = lerp(q[1], q[2], 0.5); const c = lerp(q[2], q[3], 0.5);
  const d = lerp(a, b, 0.5); const e = lerp(b, c, 0.5); const f = lerp(d, e, 0.5);
  return [[q[0], a, d, f], [f, e, c, q[3]]];
}

function quadBox(q: Quad): FbRect {
  return {
    x0: Math.min(q[0].x, q[1].x, q[2].x, q[3].x), x1: Math.max(q[0].x, q[1].x, q[2].x, q[3].x),
    y0: Math.min(q[0].y, q[1].y, q[2].y, q[3].y), y1: Math.max(q[0].y, q[1].y, q[2].y, q[3].y)
  };
}

type Found = { point: FbPoint; ta: number; tb: number };

function isDuplicate(found: readonly Found[], point: FbPoint): boolean {
  return found.some((other) => Math.abs(other.point.x - point.x) < PGF_DUPLICATE && Math.abs(other.point.y - point.y) < PGF_DUPLICATE);
}

/** `\pgf@iflinesintersect`: a bounding-box test widened by the tolerance, then the exact crossing with 0 <= s, t <= 1. */
function pgfLineSolution(a0: FbPoint, a1: FbPoint, b0: FbPoint, b1: FbPoint): { ta: number; tb: number; point: FbPoint } | null {
  const boxA = { x0: Math.min(a0.x, a1.x), x1: Math.max(a0.x, a1.x), y0: Math.min(a0.y, a1.y), y1: Math.max(a0.y, a1.y) };
  const boxB = { x0: Math.min(b0.x, b1.x), x1: Math.max(b0.x, b1.x), y0: Math.min(b0.y, b1.y), y1: Math.max(b0.y, b1.y) };
  if (boxB.x1 + PGF_TOLERANCE < boxA.x0 || boxB.x0 - PGF_TOLERANCE > boxA.x1 || boxB.y1 + PGF_TOLERANCE < boxA.y0 || boxB.y0 - PGF_TOLERANCE > boxA.y1) return null;
  const rx = a1.x - a0.x; const ry = a1.y - a0.y;
  const sx = b1.x - b0.x; const sy = b1.y - b0.y;
  const den = rx * sy - ry * sx;
  if (den === 0) return null;
  const qx = b0.x - a0.x; const qy = b0.y - a0.y;
  const t = (qx * sy - qy * sx) / den;
  const u = (qx * ry - qy * rx) / den;
  if (t < 0 || t > 1 || u < 0 || u > 1) return null;
  return { ta: t, tb: u, point: lerp(a0, a1, t) };
}

/** `\pgf@intersectionofcurves`: subdivision, the second curve first, alternating. */
function pgfCurveSolutions(a: Quad, b: Quad, found: Found[], offsetA: number, offsetB: number): void {
  let budget = 200_000;
  const visit = (qa: Quad, ta0: number, ta1: number, qb: Quad, tb0: number, tb1: number, splitB: boolean, depth: number): void => {
    if ((budget -= 1) < 0) return;
    const boxA = quadBox(qa); const boxB = quadBox(qb);
    if (boxA.x1 < boxB.x0 || boxA.x0 > boxB.x1 || boxA.y1 < boxB.y0 || boxA.y0 > boxB.y1) return;
    if (boxA.x1 - boxA.x0 < PGF_TOLERANCE && boxB.x1 - boxB.x0 < PGF_TOLERANCE && boxA.y1 - boxA.y0 < PGF_TOLERANCE && boxB.y1 - boxB.y0 < PGF_TOLERANCE) {
      const point = { x: (boxA.x0 + boxA.x1 + boxB.x0 + boxB.x1) / 4, y: (boxA.y0 + boxA.y1 + boxB.y0 + boxB.y1) / 4 };
      if (!isDuplicate(found, point)) found.push({ point, ta: offsetA + (ta0 + ta1) / 2, tb: offsetB + (tb0 + tb1) / 2 });
      return;
    }
    if (depth > 64) return;
    if (splitB) {
      const [left, right] = halves(qb); const mid = (tb0 + tb1) / 2;
      visit(qa, ta0, ta1, left, tb0, mid, false, depth + 1);
      visit(qa, ta0, ta1, right, mid, tb1, false, depth + 1);
    } else {
      const [left, right] = halves(qa); const mid = (ta0 + ta1) / 2;
      visit(left, ta0, mid, qb, tb0, tb1, true, depth + 1);
      visit(right, mid, ta1, qb, tb0, tb1, true, depth + 1);
    }
  };
  visit(a, 0, 1, b, 0, 1, true, 0);
}

/**
 * The crossings of two paths in PGF's order (segments of the first path,
 * then of the second), duplicates within 1pt dropped, sorted along the first
 * path; each has its global times (segment index + time). A crossing at an
 * end of a path cuts it into an empty piece (E30 `split-shared-start`,
 * `a-starts-on-b`; see `fillBetweenRegion`).
 */
export function pathIntersections(first: FbPath, second: FbPath): FbIntersection[] {
  const a = flatten(first); const b = flatten(second);
  const found: Found[] = [];
  for (const fa of a) {
    for (const fb of b) {
      if (fa.segment.kind === "L" && fb.segment.kind === "L") {
        const hit = pgfLineSolution(fa.from, fa.segment.to, fb.from, fb.segment.to);
        if (hit && !isDuplicate(found, hit.point)) found.push({ point: hit.point, ta: fa.index + hit.ta, tb: fb.index + hit.tb });
        continue;
      }
      pgfCurveSolutions(cubicOf(fa.from, fa.segment), cubicOf(fb.from, fb.segment), found, fa.index, fb.index);
    }
  }
  return found
    .map((hit) => ({ first: hit.ta, second: hit.tb, point: hit.point }))
    .sort((p, q) => p.first - q.first);
}

/**
 * Where each cut of one segment falls. A line is cut at the solution point.
 * A curve is cut by de Casteljau; when one curve has several cuts, each later
 * cut's time is applied to what is left of the curve after the previous cut
 * (measured, E30 `softclip-rect-smooth`: the exit of a curve that enters and
 * leaves the clip in one segment lies beyond the clip), so the parameter of
 * cut j is a_j = a_{j-1} + t_j (1 - a_{j-1}).
 */
function cutParameters(segment: FbSegment, times: readonly number[]): number[] {
  if (segment.kind === "L") return [...times];
  const out: number[] = [];
  let previous = 0;
  for (const t of times) {
    const actual = out.length === 0 ? t : previous + t * (1 - previous);
    out.push(actual);
    previous = actual;
  }
  return out;
}

type SegmentCut = { segment: number; t: number; point: FbPoint };

/**
 * Cuts a path into `cuts.length + 1` pieces (each a path, possibly of
 * several subpaths). `cuts` are grouped by segment in path order; within a
 * segment they apply in the order given. A piece ending in a cut ends on the
 * line at the solution point, or on the curve where it is cut; the next piece
 * starts with a moveto to the solution point. `probes` holds, per piece, a
 * point of the original path inside the piece (to tell inside from outside).
 */
function cutPath(path: FbPath, cuts: readonly SegmentCut[]): { pieces: FbPath[]; probes: Array<FbPoint | null> } {
  const pieces: FbPath[] = [[]];
  const probes: Array<FbPoint | null> = [null];
  const piece = (): FbPath => pieces[pieces.length - 1] ?? [];
  let next = 0;
  let index = 0;
  for (const sub of path) {
    if (sub.segments.length === 0) { piece().push({ start: sub.start, segments: [], closed: false }); continue; }
    let open: FbSubpath | null = null;
    const ensure = (start: FbPoint): FbSubpath => {
      if (!open) { open = { start, segments: [], closed: false }; piece().push(open); }
      return open;
    };
    let from = sub.start;
    for (const segment of sub.segments) {
      const here: SegmentCut[] = [];
      while (next < cuts.length && cuts[next]?.segment === index) { const cut = cuts[next]; if (cut) here.push(cut); next += 1; }
      const params = cutParameters(segment, here.map((cut) => cut.t));
      let t0 = 0;
      let o0 = 0;
      let start = from;
      here.forEach((cut, j) => {
        const t = params[j] ?? 0;
        if (probes[probes.length - 1] === null) probes[probes.length - 1] = pointAt(from, segment, (o0 + cut.t) / 2);
        if (Math.abs(t - t0) > 1e-12) {
          const part = t > t0 ? subSegment(from, segment, t0, t) : null;
          ensure(start).segments.push(segment.kind === "L" || !part ? { kind: "L", to: cut.point } : part.segment);
        } else ensure(start);
        pieces.push([]);
        probes.push(null);
        open = { start: cut.point, segments: [], closed: false };
        piece().push(open);
        start = cut.point;
        t0 = t;
        o0 = cut.t;
      });
      // A cut at the end of the segment leaves the next piece to the next segment for its probe.
      if (probes[probes.length - 1] === null && o0 < 1 - 1e-12) probes[probes.length - 1] = pointAt(from, segment, (o0 + 1) / 2);
      if (t0 === 0) ensure(start).segments.push(segment);
      else if (segment.kind === "L") { if (o0 < 1 - 1e-12) ensure(start).segments.push({ kind: "L", to: segment.to }); }
      else if (t0 < 1 - 1e-12) ensure(start).segments.push(subSegment(from, segment, t0, 1).segment);
      from = segment.to;
      index += 1;
    }
  }
  return { pieces, probes };
}

/** The segment a global time falls on; a time at a vertex belongs to the segment it ends. */
function segmentCut(time: number, count: number, point: FbPoint): SegmentCut {
  const segment = Math.max(0, Math.min(count - 1, Number.isInteger(time) && time > 0 ? time - 1 : Math.floor(time)));
  return { segment, t: Math.min(1, Math.max(0, time - segment)), point };
}

/** Cuts a path at intersections (`times` on this path, sorted) into `times.length + 1` pieces. */
export function splitPathAt(path: FbPath, times: readonly number[], points: readonly FbPoint[]): FbPath[] {
  const count = flatten(path).length;
  return cutPath(path, times.map((time, i) => segmentCut(time, count, points[i] ?? { x: 0, y: 0 }))).pieces;
}

// ---------------------------------------------------------------------------
// Soft clip

/**
 * `soft clip` (manual `fill between/soft clip`, measured E30 `softclip-*`):
 * the parts of the path inside the rectangle, cut where the path crosses the
 * rectangle (PGF's intersections, as for `split`); each part after a cut
 * starts with a moveto. Nothing is added along the boundary. Within one
 * segment the cuts apply in the order PGF finds them (rectangle edges in
 * order), not sorted along the segment (E30 `clip-normal-corners`: a line
 * entering through the bottom and leaving through the right edge gives its
 * piece from the right edge to the bottom).
 */
export function softClipPath(path: FbPath, rect: FbRect): FbPath {
  const scale = Math.max(1, Math.abs(rect.x1 - rect.x0), Math.abs(rect.y1 - rect.y0));
  const eps = 1e-9 * scale;
  const lo = { x: Math.min(rect.x0, rect.x1), y: Math.min(rect.y0, rect.y1) };
  const hi = { x: Math.max(rect.x0, rect.x1), y: Math.max(rect.y0, rect.y1) };
  const inside = (q: FbPoint) => q.x >= lo.x - eps && q.x <= hi.x + eps && q.y >= lo.y - eps && q.y <= hi.y + eps;
  // PGF's rectangle (`\pgf@intersect@token@rect`): from the first corner along x = x0 to y1 first.
  const boundary = flatten([{ start: { x: rect.x0, y: rect.y0 }, closed: true, segments: [
    { kind: "L", to: { x: rect.x0, y: rect.y1 } }, { kind: "L", to: { x: rect.x1, y: rect.y1 } },
    { kind: "L", to: { x: rect.x1, y: rect.y0 } }, { kind: "L", to: { x: rect.x0, y: rect.y0 } }
  ] }]);
  const flat = flatten(path);
  const found: Found[] = [];
  const cuts: SegmentCut[] = [];
  // The input path is the first argument of the intersection (E30 `softclip-rect-smooth`: its cut times match TeX's).
  for (const fa of flat) {
    const before = found.length;
    for (const fb of boundary) {
      if (fa.segment.kind === "L" && fb.segment.kind === "L") {
        const hit = pgfLineSolution(fa.from, fa.segment.to, fb.from, fb.segment.to);
        if (hit && !isDuplicate(found, hit.point)) found.push({ point: hit.point, ta: fa.index + hit.ta, tb: 0 });
        continue;
      }
      pgfCurveSolutions(cubicOf(fa.from, fa.segment), cubicOf(fb.from, fb.segment), found, fa.index, 0);
    }
    for (const hit of found.slice(before)) {
      const t = hit.ta - fa.index;
      // A cut at the very start or end of the path cuts nothing off.
      if ((fa.index === 0 && t <= 1e-12) || (fa.index === flat.length - 1 && t >= 1 - 1e-12)) continue;
      cuts.push({ segment: fa.index, t, point: hit.point });
    }
  }
  const { pieces, probes } = cutPath(path, cuts);
  const out: FbPath = [];
  pieces.forEach((piece, i) => {
    const probe = probes[i] ?? piece[0]?.start;
    if (probe && inside(probe)) out.push(...piece.filter((sub) => sub.segments.length > 0));
  });
  return out;
}

export function pathBounds(path: FbPath): FbRect | null {
  let box: FbRect | null = null;
  for (const sub of path) {
    let from = sub.start;
    const add = (r: FbRect) => { box = box ? { x0: Math.min(box.x0, r.x0), y0: Math.min(box.y0, r.y0), x1: Math.max(box.x1, r.x1), y1: Math.max(box.y1, r.y1) } : r; };
    add({ x0: from.x, y0: from.y, x1: from.x, y1: from.y });
    for (const segment of sub.segments) { add(segmentBox(from, segment)); from = segment.to; }
  }
  return box;
}
