import { mkdtempSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import * as beamer from "../packages/core/src/beamer/index.js";
import { computerModernTexMetricProvider } from "../packages/core/src/text/tex/index.js";
import { generateBeamerFuzzCases, iterateBeamerFuzzCases } from "../scripts/lib/beamer-fuzz-cases.mjs";
import { checkFuzzBatch } from "../scripts/lib/beamer-fuzz-check.mjs";
import { beamerBatches, singlePassCase } from "../scripts/lib/beamer-fuzz-oracle.mjs";
import { sampleRgb } from "../scripts/lib/beamer-paint-compare.mjs";

describe("Beamer fuzz campaigns", () => {
  it("streams a large campaign without changing the prefix of a nightly seed", () => {
    const short = generateBeamerFuzzCases({ seed: 90, cases: 45 });
    const large = iterateBeamerFuzzCases({ seed: 90, cases: 500000 });
    for (const c of short) expect(large.next().value).toEqual(c);
  });

  it("groups compatible documents and flushes partial batches", () => {
    const cases = [
      ...generateBeamerFuzzCases({ seed: 90, cases: 23, profile: "smoke" }),
      ...generateBeamerFuzzCases({ seed: 90, cases: 45 }),
      ...generateBeamerFuzzCases({ seed: 92, cases: 4, profile: "poster" }),
    ];
    const batches = [...beamerBatches(cases, 8)];
    expect(batches.flat().map(c => c.id).sort()).toEqual(cases.map(c => c.id).sort());
    expect(batches.some(batch => batch.length === 8)).toBe(true);
    expect(batches.some(batch => batch.length > 1 && batch[0].additionalFixtures)).toBe(true);
    for (const batch of batches) {
      expect(batch.length).toBeLessThanOrEqual(8);
      if (batch.length === 1) continue;
      const prefix = batch[0].additionalFixtures ? "\\title{" : "\\begin{document}";
      expect(new Set(batch.map(c => c.source.split(prefix)[0])).size).toBe(1);
      expect(batch.every(c => !c.files && !c.source.includes("remember picture") &&
        !c.fixture.family.includes("date") && singlePassCase(c))).toBe(true);
    }
    expect([...beamerBatches(cases, 1)]).toEqual(cases.map(c => [c]));
  });

  it("keeps navigation, remembered positions and references on two passes", () => {
    const slides = generateBeamerFuzzCases({ seed: 90, cases: 45 });
    const posters = generateBeamerFuzzCases({ seed: 90, cases: 24, profile: "poster" });
    expect(singlePassCase(slides[0])).toBe(true);
    expect(singlePassCase(slides[21])).toBe(false);
    expect(singlePassCase(posters.find(c => c.fixture.choices.theme === "Berlin")!)).toBe(false);
    expect(singlePassCase({ ...slides[0], files: { "body.tex": "\\ref{fig:1}" } })).toBe(false);
    const images = generateBeamerFuzzCases({ seed: 90, cases: 8, profile: "images" });
    expect([...beamerBatches(images, 8)]).toEqual([images]);
  });

  it.skipIf(process.env.BEAMER_ORACLE_TESTS !== "1")("preserves Madrid footers and macro scope across decks with different frame counts", async () => {
    const scratch = mkdtempSync(join(tmpdir(), "beamer-decks-"));
    try {
      const pair = generateBeamerFuzzCases({ seed: 90, cases: 45 }).slice(36, 38);
      const core = { ...beamer, computerModernTexMetricProvider };
      const checked = await checkFuzzBatch(core, scratch, pair, "compact");
      expect(checked.retried).toBeFalsy();
      expect(checked.results.map(frames => frames.length)).toEqual([3, 4]);
      expect(checked.results.flatMap(frames => frames.flatMap(frame => frame.failures))).toEqual([]);
      expect(readdirSync(scratch)).toEqual([]);
    } finally { rmSync(scratch, { recursive: true, force: true }); }
  }, 120000);

  it("checks native overlays and reports bad page counts without any TeX artifacts", async () => {
    const scratch = mkdtempSync(join(tmpdir(), "beamer-native-"));
    try {
      const c = generateBeamerFuzzCases({ seed: 90, cases: 45 })[5];
      const core = { ...beamer, computerModernTexMetricProvider };
      const { results } = await checkFuzzBatch(core, scratch, [c], "native");
      expect(results).toEqual([[{ id: c.id, pages: 5, rasters: 0, failures: [] }]]);
      const wrong = { ...c, fixture: { ...c.fixture, pages: 4 } };
      const bad = await checkFuzzBatch(core, scratch, [wrong], "native");
      expect(bad.results[0][0].failures).toEqual(["Native pages=5, expected 4"]);
      expect(readdirSync(scratch)).toEqual([]);
    } finally { rmSync(scratch, { recursive: true, force: true }); }
  });

  it("isolates batch errors and cleans up the scratch documents", async () => {
    const scratch = mkdtempSync(join(tmpdir(), "beamer-retry-"));
    try {
      const pair = generateBeamerFuzzCases({ seed: 90, cases: 23, profile: "smoke" }).slice(0, 2);
      const attempts: string[] = [];
      const core = { ...beamer, computerModernTexMetricProvider,
        scanBeamerDocument(source: string): never {
          attempts.push(source);
          throw new Error("Cannot scan this input");
        },
      };
      const checked = await checkFuzzBatch(core, scratch, pair, "compact");
      expect(checked.retried).toBe(true);
      expect(attempts[0].match(/\\begin\{frame\}/gu)).toHaveLength(2);
      expect(attempts.slice(1)).toEqual(pair.map(c => c.source));
      expect(checked.results.map(results => results[0].failures)).toEqual([["Cannot scan this input"], ["Cannot scan this input"]]);
      expect(readdirSync(scratch)).toEqual([]);
    } finally { rmSync(scratch, { recursive: true, force: true }); }
  });

  it("averages all nine RGB triples and clips the window at a page corner", () => {
    const pixels = new Uint8Array(27);
    pixels.set([255, 18, 9]);
    pixels.set([0, 0, 90], 24);
    expect(sampleRgb(pixels, 3, 3, 1, 1)).toEqual([28.3333, 2, 11]);
    expect(sampleRgb(pixels, 3, 3, 0, 0)).toEqual([63.75, 4.5, 2.25]);
    expect(() => sampleRgb(pixels, 3, 3, 5, 5)).toThrow();
  });
});
