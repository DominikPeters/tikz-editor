/**
 * E30: the `fillbetween` library (behaviour section AE). Prints a digest per
 * case (paths in data units, paint, width, clip depth; glyph runs) for the
 * set chosen by `E30_SET` (see e30-cases.ts). `E30_MAX` raises the number of
 * segments printed per path.
 */
import { lastFailures, runExperiment } from "./lib.js";
import { digest } from "./digest.js";
import { CASES, NAME, EXTRA_PREAMBLE } from "./e30-cases.js";

const res = runExperiment(NAME, CASES, { probes: ["limits", "map", "axisAnchors", "descriptions"], extraPreamble: EXTRA_PREAMBLE });
for (const r of res) {
  const anchors = r.axis?.anchors;
  const ne = anchors?.["outer north east"]; const sw = anchors?.["outer south west"];
  const map = r.axis?.map ? ` map o=(${r.axis.map.origin.x.toFixed(4)},${r.axis.map.origin.y.toFixed(4)}) u=(${r.axis.map.xUnit.x.toFixed(5)},${r.axis.map.yUnit.y.toFixed(5)})` : "";
  console.log(`== ${r.id}${ne && sw ? `  outer [${sw.x.toFixed(3)},${sw.y.toFixed(3)}]-[${ne.x.toFixed(3)},${ne.y.toFixed(3)}]` : ""}${r.bbox ? ` bbox [${r.bbox.minX.toFixed(3)},${r.bbox.minY.toFixed(3)}]-[${r.bbox.maxX.toFixed(3)},${r.bbox.maxY.toFixed(3)}]` : ""}${map}\n${digest(r, { max: Number(process.env.E30_MAX ?? 40) })}`);
}
for (const f of lastFailures) console.log(`!! ${f.id}: ${f.error}`);
