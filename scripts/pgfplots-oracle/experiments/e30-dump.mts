/**
 * E30 helper: prints the fill paths of chosen cases at full precision, in
 * data units (from the cache; run e30-fillbetween.mts first).
 *   E30_SET=s node --import tsx e30-dump.mts <id-prefix> [pt]
 */
import { runExperiment } from "./lib.js";
import { dataOf } from "./digest.js";
import { CASES, NAME, EXTRA_PREAMBLE } from "./e30-cases.js";

const prefix = process.argv[2] ?? "";
const inPt = process.argv[3] === "pt";
const res = runExperiment(NAME, CASES.filter((c) => c.id.startsWith(prefix)), { probes: ["limits", "map", "axisAnchors", "descriptions"], extraPreamble: EXTRA_PREAMBLE, quiet: true });
for (const r of res) {
  const toData = inPt ? null : dataOf(r.axis);
  console.log(`== ${r.id}`);
  for (const p of r.tier2.primitives) {
    if (p.type !== "path" || (p.operation !== "fill" && !(process.env.STROKES && p.operation === "stroke" && (p.lineWidth ?? 0) > 0.3))) continue;
    const parts = p.segments.map((s) => {
      if (s.op === "Z") return "Z";
      const f = (x: number, y: number) => { const [u, v] = toData ? toData(x, y) : [x, y]; return `${u.toFixed(5)},${v.toFixed(5)}`; };
      return s.op === "C" ? `C${f(s.x1, s.y1)} ${f(s.x2, s.y2)} ${f(s.x, s.y)}` : `${s.op}${f(s.x, s.y)}`;
    });
    console.log(`${p.order} ${p.paint?.components.join(",")} ${parts.join(" ")}`);
  }
}
