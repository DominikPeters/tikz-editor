#!/usr/bin/env node
// Measures how much the generated TeX font data and a built frontend weigh,
// raw and gzipped (a proxy for the desktop installer and for web transfer).
//
//   node scripts/measure-font-bundle.mjs [--dist apps/desktop/dist] [--out artifacts/font-bundle-size.json] [--baseline artifacts/font-bundle-baseline.json]
//
// With --baseline, prints the change against an earlier report.
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { gzipSync } from "node:zlib";

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : fallback;
};
const root = process.cwd();
const fontData = resolve(root, "packages/core/src/text/tex/fonts/data");
const distDir = resolve(root, option("--dist", "apps/desktop/dist"));
const outPath = resolve(root, option("--out", "artifacts/font-bundle-size.json"));
const baselinePath = option("--baseline", null);

function files(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    return statSync(path).isDirectory() ? files(path) : [path];
  });
}

function measure(paths) {
  let raw = 0;
  let gzip = 0;
  for (const path of paths) {
    const bytes = readFileSync(path);
    raw += bytes.length;
    gzip += gzipSync(bytes, { level: 9 }).length;
  }
  return { files: paths.length, raw, gzip };
}

const all = files(fontData);
const texFileFaces = join(fontData, "tex-file-faces.generated.ts");
const eager = all.filter((path) => dirname(path) === fontData && path !== texFileFaces);
const outlines = all.filter((path) => path.startsWith(join(fontData, "outlines") + "/"));
const encoded = all.filter((path) => path.startsWith(join(fontData, "encoded") + "/"));
const bbm = all.filter((path) => path.startsWith(join(fontData, "bbm") + "/"));
const lazyMetrics = all.filter((path) => path.startsWith(join(fontData, "lazy-metrics") + "/"));
const pdflatexTextIndex = join(fontData, "pdflatex-text", "index.generated.ts");
const dist = files(distDir);
const report = {
  source: {
    eagerMetrics: measure(eager),
    outlines: measure(outlines),
    encodedFonts: measure(encoded),
    bbmFonts: measure(bbm),
    lazyMetrics: measure(lazyMetrics),
    texFileFaces: measure(all.filter((path) => path === texFileFaces)),
    pdflatexTextIndex: measure(all.filter((path) => path === pdflatexTextIndex)),
  },
  dist: existsSync(distDir) ? {
    dir: relative(root, distDir),
    total: measure(dist),
    javascript: measure(dist.filter((path) => path.endsWith(".js"))),
  } : null,
};

mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, `${JSON.stringify(report, null, 2)}\n`);

const baseline = baselinePath && existsSync(baselinePath) ? JSON.parse(readFileSync(baselinePath, "utf8")) : null;
const kb = (bytes) => `${(bytes / 1024).toFixed(1)} KB`;
const delta = (now, before) => before === undefined ? "" : ` (${now >= before ? "+" : ""}${kb(now - before)})`;
const rows = [
  ["source: eager metric table", report.source.eagerMetrics, baseline?.source?.eagerMetrics],
  ["source: lazy metrics (cmmib8, …)", report.source.lazyMetrics, baseline?.source?.lazyMetrics],
  ["source: lazy outlines", report.source.outlines, baseline?.source?.outlines],
  ["source: encoded fonts (T1/T2A/TS1)", report.source.encodedFonts, baseline?.source?.encodedFonts],
  ["source: font package faces (times…)", report.source.texFileFaces, baseline?.source?.texFileFaces],
  ["source: bbm fonts (\\mathbbm)", report.source.bbmFonts, baseline?.source?.bbmFonts],
  ["source: pdfLaTeX OT1/lmodern face table", report.source.pdflatexTextIndex, baseline?.source?.pdflatexTextIndex],
  ...(report.dist ? [
    [`dist: ${report.dist.dir} total`, report.dist.total, baseline?.dist?.total],
    [`dist: ${report.dist.dir} js`, report.dist.javascript, baseline?.dist?.javascript],
  ] : []),
];
for (const [label, now, before] of rows) {
  console.log(`${label.padEnd(40)} ${String(now.files).padStart(4)} files  raw ${kb(now.raw)}${delta(now.raw, before?.raw)}  gzip ${kb(now.gzip)}${delta(now.gzip, before?.gzip)}`);
}
console.log(`Wrote ${relative(root, outPath)}`);
