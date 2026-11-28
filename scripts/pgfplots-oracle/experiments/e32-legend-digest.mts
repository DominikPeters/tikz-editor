/**
 * Legend digest of a case module (E32 onwards): legend node and cell anchors
 * (the harness' legend entry probes) and every painted primitive outside the
 * axis clip inside the legend box, in paint order.
 *   node --import tsx scripts/pgfplots-oracle/experiments/e32-legend-digest.mts ./e32-cases.ts [id-prefix]
 */
import { runExperiment, saveText } from "./lib.js";
import type { PathPrimitive } from "../schema.js";

const modulePath = process.argv[2] ?? "./e32-cases.js";
const mod = (await import(modulePath)) as { CASES: Array<{ id: string; body: string }>; NAME: string; EXTRA_PREAMBLE?: string };
const only = process.argv[3];
const res = runExperiment(mod.NAME, mod.CASES.filter((c) => !only || c.id.startsWith(only)), { quiet: true, ...(mod.EXTRA_PREAMBLE ? { extraPreamble: mod.EXTRA_PREAMBLE } : {}) });
const f = (v: number) => (Math.round(v * 10000) / 10000).toString();
let text = "";
for (const r of res) {
  text += `=== ${r.id}\n`;
  const lg = r.axis?.descriptions?.legend;
  if (!lg) { text += "  (no legend)\n"; continue; }
  const sw = lg.anchors["south west"]!; const ne = lg.anchors["north east"]!;
  text += `legend sw=(${f(sw.x)},${f(sw.y)}) ne=(${f(ne.x)},${f(ne.y)}) w=${f(ne.x - sw.x)} h=${f(ne.y - sw.y)}\n`;
  for (const e of r.axis?.legendEntries ?? []) {
    const a = e.node.anchors;
    text += `  cell ${e.row}-${e.column}: sw=(${f(a["south west"]!.x)},${f(a["south west"]!.y)}) ne=(${f(a["north east"]!.x)},${f(a["north east"]!.y)}) base=${f(a.base!.y)}\n`;
  }
  const inBox = (x: number, y: number) => x >= sw.x - 1 && x <= ne.x + 1 && y >= sw.y - 1 && y <= ne.y + 1;
  for (const p of r.tier2.primitives) {
    if (p.type === "path") {
      const q = p as PathPrimitive;
      if (q.clipDepth > 0) continue;
      if (!q.segments.some((s) => s.op !== "Z" && inBox(s.x, s.y))) continue;
      const segs = q.segments.map((s) => (s.op === "Z" ? "Z" : `${s.op}(${f(s.x)},${f(s.y)})`)).join(" ");
      text += `  #${q.order} ${q.operation} ${q.paint ? `${q.paint.space}[${q.paint.components.map(f).join(",")}]` : ""} lw=${q.lineWidth ?? ""} ${segs.slice(0, 600)}\n`;
    } else if (p.type === "glyphs" && p.glyphs[0] && inBox(p.glyphs[0].x, p.glyphs[0].y)) {
      text += `  #${p.order} glyphs "${p.text}" @(${f(p.glyphs[0].x)},${f(p.glyphs[0].y)})\n`;
    }
  }
}
console.log(saveText(mod.NAME, `digest${only ? `-${only}` : ""}.txt`, text));
