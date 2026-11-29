/**
 * E28: groupplots (behaviour AD), exploration runner: prints the cell boxes
 * (`group c<i>r<j>` anchors) per case of a set in e28-sets.ts.
 *   node --import tsx scripts/pgfplots-oracle/experiments/e28-group-explore.mts [set]
 * DIGEST=<case id part> prints the Tier 2 digest of matching cases.
 */
import { lastFailures, runExperiment } from "./lib.js";
import { digest } from "./digest.js";
import { SETS } from "./e28-sets.js";

const set = process.argv[2] ?? "a";
const cases = (SETS[set] ?? []).map(([id, body]) => ({ id: `${set}-${id}`, body }));
const res = runExperiment(`e28-group-${set}`, cases, { probes: ["pictureBox"], extraPreamble: "\\usepgfplotslibrary{groupplots}" });
const f = (v: number) => v.toFixed(3);
for (const r of res) {
  console.log(`== ${r.id} bbox ${r.bbox ? `${f(r.bbox.minX)},${f(r.bbox.minY)} ${f(r.bbox.maxX)},${f(r.bbox.maxY)}` : "-"}`);
  const names = [...new Set(Object.keys(r.pts).map((k) => k.split("|")[0]!))];
  for (const n of names) {
    const sw = r.pts[`${n}|south west`]; const ne = r.pts[`${n}|north east`]; const osw = r.pts[`${n}|outer south west`]; const one = r.pts[`${n}|outer north east`];
    if (!sw || !ne) { console.log(`  ${n}: missing`); continue; }
    if (process.env.DIGEST) continue;
    console.log(`  ${n.padEnd(16)} box [${f(sw.x)},${f(sw.y)}]-[${f(ne.x)},${f(ne.y)}] (${f(ne.x - sw.x)}x${f(ne.y - sw.y)})  outer [${osw ? `${f(osw.x)},${f(osw.y)}` : "-"}]-[${one ? `${f(one.x)},${f(one.y)}` : "-"}]`);
  }
}
for (const r of res) if (r.x.length > 0) console.log(`  ${r.id} x: ${r.x.map(([k, v]) => `${k}=${v}`).join("; ")}`);
for (const r of res) if (process.env.DIGEST && r.id.includes(process.env.DIGEST)) console.log(`## ${r.id}\n${digest(r, { data: false, max: 6 })}`);
for (const x of lastFailures) console.log(`!! ${x.id}: ${x.error}`);
