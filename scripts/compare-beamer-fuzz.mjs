#!/usr/bin/env node
import { parseArgs } from "node:util";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve, join } from "node:path";
import { spawnSync } from "node:child_process";
import { BEAMER_FUZZ_GENERATOR_VERSION, POSTER_GENERATOR_VERSION, generateBeamerFuzzCases } from "./lib/beamer-fuzz-cases.mjs";
import { stageFuzzGraphicsAssets } from "./lib/fuzz-graphics-assets.mjs";
import { runBeamerCampaign } from "./lib/beamer-fuzz-runner.mjs";
import { writeFuzzSources } from "./lib/beamer-fuzz-check.mjs";

const { values } = parseArgs({
  options: {
    mode: { type: "string", default: "compact" },
    seeds: { type: "string", default: "1" },
    jobs: { type: "string", default: "1" },
    "batch-size": { type: "string" },
    help: { type: "boolean" },
    seed: { type: "string", default: "20261105" },
    cases: { type: "string", default: "48" },
    profile: { type: "string", default: "broad" },
    "out-dir": { type: "string", default: "artifacts/beamer-fuzz" },
    "generate-only": { type: "boolean", default: false },
  },
});
if (values.help) {
  console.log(`Usage: npm run compare:beamer-fuzz -- [--profile broad|controls|intricate|images|poster|smoke]
  --seed N --cases N --out-dir DIR
  --mode compact   Compare with TeX and save only a summary and replayable failures (default)
  --mode native    Check native rendering and overlay consistency without comparing to TeX
  --mode full      Save all sources, comparison traces, images and gallery
  --generate-only  Save sources and manifest without rendering
  --seeds N        Run N consecutive seeds with --cases documents each (compact/native)
  --jobs 1|2       Number of render workers (compact/native)
  --batch-size N   Group up to N compatible documents per TeX run (compact, 1–32, default 8)`);
} else {
  const root = resolve(values["out-dir"]);
  const mode = values.mode;
  const jobs = Number(values.jobs), seeds = Number(values.seeds), batchSize = Number(values["batch-size"] ?? (mode === "compact" && !values["generate-only"] ? 8 : 1));
  if (!["compact", "full", "native"].includes(mode)) throw new Error("Unknown fuzz mode");
  if (values["generate-only"] || mode === "full") {
    if (jobs !== 1 || seeds !== 1 || batchSize !== 1 || mode === "native") throw new Error("Full output and generation require a single seed and no worker or batch settings");
    writeCorpus(root);
  } else {
    const report = await runBeamerCampaign({ mode, jobs, seeds, batchSize, seed: Number(values.seed),
      profile: values.profile, cases: Number(values.cases), outDir: root });
    if (report.failed) process.exitCode = 1;
  }
}

function writeCorpus(root) {
  const fixtureRoot = join(root, "cases");
  const cases = generateBeamerFuzzCases({
    seed: Number(values.seed),
    cases: Number(values.cases),
    profile: values.profile,
  });
  mkdirSync(fixtureRoot, { recursive: true });
  stageFuzzGraphicsAssets(fixtureRoot);
  for (const c of cases) writeFuzzSources(fixtureRoot, c);
  const manifest = join(fixtureRoot, "cases.json");
  const coverage = {
    cases: cases.length,
    frames: cases.reduce((sum, c) => sum + 1 + (c.additionalFixtures?.length ?? 0), 0),
    uniqueSources: new Set(cases.map(c => c.source)).size,
    pages: cases.reduce((sum, c) => sum + c.fixture.pages + (c.additionalFixtures ?? []).reduce((n, frame) => n + frame.pages, 0), 0),
    families: Object.fromEntries([...new Set(cases.map(c => c.fixture.family))].sort().map(family => [family, cases.filter(c => c.fixture.family === family).length])),
    structural: {
      recursiveCases: cases.filter(c => c.fixture.choices?.grammar).length,
      nodeCounts: cases.flatMap(c => c.fixture.choices?.grammar ? [c.fixture.choices.grammar.nodes] : []),
      depths: [...new Set(cases.flatMap(c => c.fixture.choices?.grammar ? [c.fixture.choices.grammar.depth] : []))].sort(),
      features: [...new Set(cases.flatMap(c => Object.keys(c.fixture.choices?.grammar?.features ?? {})))].sort(),
      interactions: [...new Set(cases.flatMap(c => c.fixture.choices?.grammar?.pairs ?? []))].sort(),
    },
    documentAxes: Object.fromEntries(["fontSize", "aspectRatio", "theme"].map(axis => [axis, [...new Set(cases.map(c => c.fixture.choices?.[axis]).filter(value => value !== undefined))]])),
    posterAxes: Object.fromEntries(["size", "orientation", "scale", "classSize", "theme"].map(axis => [axis, [...new Set(cases.flatMap(c => c.fixture.choices?.poster ? [c.fixture.choices.poster[axis]] : []))]])),
    projectFiles: cases.reduce((sum, c) => sum + Object.keys(c.files ?? {}).length, 0),
  };
  writeFileSync(join(root, "coverage.json"), JSON.stringify(coverage, null, 2) + "\n");
  writeFileSync(manifest, JSON.stringify({
    formatVersion: 1,
    generatorVersion: values.profile === "smoke" ? 1 : values.profile === "controls" ? 2 : values.profile === "poster" ? POSTER_GENERATOR_VERSION : BEAMER_FUZZ_GENERATOR_VERSION,
    coverage,
    profile: values.profile,
    title: `Beamer fuzz seed ${values.seed}`,
    seed: Number(values.seed),
    fidelity: cases.flatMap(c => [c.fixture, ...(c.additionalFixtures ?? [])]),
    recognition: [],
  }, null, 2) + "\n");
  console.log(`Generated ${cases.length} replayable Beamer cases: ${manifest}`);
  if (!values["generate-only"]) {
    const result = spawnSync(process.execPath, [
      "scripts/compare-beamer-priorities.mjs", "--manifest", manifest,
      "--out-dir", join(root, "comparison"),
    ], { stdio: "inherit" });
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
  }
}
