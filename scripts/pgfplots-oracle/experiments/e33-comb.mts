/**
 * E33 comb base digest: for each comb plot path (the stroked path under the
 * axis clip with one moveto/lineto pair per point), the canvas coordinate of
 * the comb base and the data value it stands for (from the axis rectangle and
 * limits), plus the clip box.
 *   E33_SET=a node --import tsx scripts/pgfplots-oracle/experiments/e33-comb.mts
 */
import { rectOf, runExperiment, saveTable } from "./lib.js";
import { CASES, NAME } from "./e33-comb-cases.js";

const res = runExperiment(NAME, CASES, { quiet: true });
const rows: Record<string, unknown>[] = [];
for (const r of res) {
  const rect = rectOf(r.axis); const lim = r.axis?.limits;
  if (!rect || !lim) continue;
  const toY = (cy: number) => lim.ymin + ((cy - rect.y0) / rect.rh) * (lim.ymax - lim.ymin);
  const toX = (cx: number) => lim.xmin + ((cx - rect.x0) / rect.rw) * (lim.xmax - lim.xmin);
  for (const p of r.tier2.primitives) {
    if (p.type !== "path" || p.operation !== "stroke" || p.clipDepth === 0) continue;
    const s = p.segments;
    if (s.length < 4 || s.length % 2 !== 0 || !s.every((seg, i) => seg.op === (i % 2 === 0 ? "M" : "L"))) continue;
    const bases = s.filter((_, i) => i % 2 === 0) as Array<{ x: number; y: number }>;
    const tips = s.filter((_, i) => i % 2 === 1) as Array<{ x: number; y: number }>;
    const vertical = Math.abs(bases[0]!.x - tips[0]!.x) < 1e-3;
    const baseCanvas = vertical ? bases[0]!.y : bases[0]!.x;
    rows.push({
      id: r.id, order: p.order, dir: vertical ? "y" : "x", n: bases.length,
      lim: `${lim.xmin},${lim.xmax},${lim.ymin},${lim.ymax}`,
      rectH: vertical ? rect.rh : rect.rw,
      baseCanvas, baseData: vertical ? toY(baseCanvas) : toX(baseCanvas),
      baseConst: bases.every((b) => Math.abs((vertical ? b.y : b.x) - baseCanvas) < 1e-3),
      clip: p.clipBox ? `${p.clipBox.minX.toFixed(3)},${p.clipBox.minY.toFixed(3)},${p.clipBox.maxX.toFixed(3)},${p.clipBox.maxY.toFixed(3)}` : ""
    });
  }
}
console.log(saveTable(NAME, "bases.tsv", rows));
for (const row of rows) console.log(Object.values(row).map((v) => (typeof v === "number" ? Number(v.toPrecision(7)) : v)).join("\t"));
