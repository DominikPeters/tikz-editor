/**
 * Every painted path of the cases of a module (paint order, operation, colour,
 * clip depth, first segments): a quick look at what TeX drew.
 *   node --import tsx scripts/pgfplots-oracle/experiments/e32-prims.mts ./e32-cases.ts <id-prefix>
 */
import { runExperiment } from "./lib.js";

const mod = (await import(process.argv[2] ?? "./e32-cases.js")) as { CASES: Array<{ id: string; body: string }>; NAME: string; EXTRA_PREAMBLE?: string };
const only = process.argv[3] ?? "";
const res = runExperiment(mod.NAME, mod.CASES.filter((c) => c.id.startsWith(only)), { quiet: true, ...(mod.EXTRA_PREAMBLE ? { extraPreamble: mod.EXTRA_PREAMBLE } : {}) });
const f = (v: number) => (Math.round(v * 1000) / 1000).toString();
for (const r of res) {
  console.log(`=== ${r.id}`);
  for (const p of r.tier2.primitives) {
    if (p.type !== "path") continue;
    const segs = p.segments.slice(0, 8).map((s) => (s.op === "Z" ? "Z" : `${s.op}(${f(s.x)},${f(s.y)})`)).join(" ");
    console.log(`${p.order} ${p.operation} [${p.paint?.components.map(f).join(",") ?? ""}] lw=${f(p.lineWidth ?? 0)} clip=${p.clipDepth}${p.clipBox ? `(${f(p.clipBox.minX)},${f(p.clipBox.minY)},${f(p.clipBox.maxX)},${f(p.clipBox.maxY)})` : ""} n=${p.segments.length} ${segs}`);
  }
}
