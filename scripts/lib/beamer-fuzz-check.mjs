import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import { comparatorProjectFiles, rasterizeBeamerPage } from "../compare-beamer-frame.mjs";
import { corpusGraphicsResolver } from "./beamer-corpus.mjs";
import { execOracleTool } from "./oracle-tool-process.mjs";
import { compileFuzzDeck } from "./beamer-fuzz-oracle.mjs";
import { buildNativeBeamerPageTrace, compareBeamerPageTraces, normalizeOracleBeamerPageTrace } from "./beamer-frame-compare.mjs";
import { measureBeamerPaint } from "./beamer-paint-compare.mjs";
import { priorityFidelityFailures, priorityOracleFailures } from "./beamer-priority-contracts.mjs";
import { stageFuzzGraphicsAssets } from "./fuzz-graphics-assets.mjs";

export function writeFuzzSources(directory, c) {
  mkdirSync(directory, { recursive: true });
  for (const [file, contents] of [[c.fixture.file, c.source], ...Object.entries(c.files ?? {})]) {
    if (basename(file) !== file || file.includes("..") || file.includes("\\")) throw new Error("Invalid generated filename");
    writeFileSync(join(directory, file), contents);
  }
}

function nativeFailures(render, fixture, index) {
  const failures = [];
  const { svg, viewBox } = render.svg;
  if (!svg.includes("<svg") || /\b(?:NaN|Infinity)\b|data-tex-literal=/u.test(svg)) failures.push("Invalid SVG or literal TeX");
  if (!(viewBox.width > 0 && viewBox.height > 0) || !Number.isFinite(viewBox.width + viewBox.height)) failures.push("Invalid page extent");
  for (const item of render.layout.items) {
    if (item.kind === "unsupported") failures.push("Unsupported item");
    if (item.bounds && ![item.bounds.x, item.bounds.y, item.bounds.width, item.bounds.height].every(Number.isFinite)) {
      failures.push(`Invalid bounds for ${item.id}`);
    }
  }
  const images = fixture.imagesByPage?.[index] ?? fixture.images;
  if (images !== undefined && (svg.match(/<image\b/gu) ?? []).length !== images) failures.push(`Expected ${images} images`);
  return failures;
}

function comparePage(core, directory, fixture, oracle, render, index, result) {
  const native = buildNativeBeamerPageTrace(render, core.computerModernTexMetricProvider);
  const reference = normalizeOracleBeamerPageTrace(oracle.pageTrace.pages[index], oracle.tex.pages[index]);
  const structural = compareBeamerPageTraces(native, reference);
  const width = fixture.width ?? 1600;
  const height = Math.round(width * render.svg.viewBox.height / render.svg.viewBox.width);
  const measurements = measureBeamerPaint(render, native, reference, width, height, fixture, () => {
    const svg = join(directory, "renderer.svg");
    writeFileSync(svg, render.svg.svg);
    result.rasters++;
    const page = oracle.firstPage + index;
    const helper = process.env.TIKZ_BEAMER_RASTER;
    if (!helper) return rasterizeBeamerPage(directory, svg, oracle.pdfPath, page, width, height);
    const size = width * height * 3;
    let pair;
    try {
      pair = execOracleTool(helper, [svg, oracle.pdfPath, String(page), String(width), String(height)], { maxBuffer: 2 * size + 1 });
    } catch (error) {
      // The helper declines non-integral box filters. All tool errors, including
      // timeouts, still fail the check.
      if (error.status !== 3) throw error;
      return rasterizeBeamerPage(directory, svg, oracle.pdfPath, page, width, height);
    }
    if (pair.length !== 2 * size) throw new Error("Invalid Beamer raster size");
    return { nativePixels: pair.subarray(0, size), oraclePixels: pair.subarray(size) };
  });
  return priorityFidelityFailures({
    input: { pageCount: result.pages }, oracle: { page: oracle.pdf }, structural, ...measurements,
  }, fixture, (render.svg.svg.match(/<image\b/gu) ?? []).length, index + 1);
}

async function checkDocument(core, directory, c, references) {
  const fixtures = [c.fixture, ...(c.additionalFixtures ?? [])];
  const path = join(directory, c.fixture.file);
  const files = c.files && await comparatorProjectFiles(core, c.source, directory);
  const prepared = core.prepareBeamerDocument(c.source, files ? { projectFiles: files } : {});
  const results = [];
  for (const [i, fixture] of fixtures.entries()) {
    const result = { id: fixture.id, pages: 0, rasters: 0, failures: [] };
    results.push(result);
    try {
      const graphics = corpusGraphicsResolver(c.source, path, directory);
      const options = { frameIndex: fixture.frame - 1, graphicsResolver: graphics.resolver };
      const { pages } = await prepared.renderFramePages(options);
      result.pages = pages.length;
      const oracle = references?.[i];
      if (references && !oracle) throw new Error("Missing frame reference");
      if (oracle) result.failures.push(...priorityOracleFailures(oracle, fixture));
      if (pages.length !== fixture.pages) result.failures.push(`Native pages=${pages.length}, expected ${fixture.pages}`);
      if (result.failures.length) continue;
      for (const [index, render] of pages.entries()) {
        const failures = oracle ? comparePage(core, directory, fixture, oracle, render, index, result) : nativeFailures(render, fixture, index);
        for (const diagnostic of render.diagnostics) failures.push(`Diagnostic ${diagnostic.code}`);
        for (const message of failures) result.failures.push(`State ${index + 1}: ${message}`);
      }
      // A direct jump to the last overlay must agree with sequential playback.
      if (!oracle && pages.length > 1) {
        const direct = await prepared.renderFrame({ ...options, step: pages.length });
        if (direct.svg.svg !== pages.at(-1).svg.svg) result.failures.push("Direct and sequential overlay SVGs differ");
      }
      for (const asset of graphics.report()) if (asset.status !== "resolved") result.failures.push(`Asset ${asset.filename}: ${asset.status}`);
    } catch (error) {
      if (error.code === "ENOENT") throw error;
      result.failures.push(error.message);
    }
  }
  return results;
}

async function checkBatch(core, scratch, batch, mode) {
  // Native runs reuse the worker's fixed graphics fixtures. Keep each TeX
  // job and poster project isolated so .aux and local files never leak.
  const isolated = mode !== "native" || batch[0].files;
  const directory = isolated ? mkdtempSync(join(scratch, "deck-")) : scratch;
  try {
    if (isolated) {
      if (batch.some(c => c.source.includes("fuzz-images"))) stageFuzzGraphicsAssets(directory);
      for (const c of batch) if (c.files) writeFuzzSources(directory, c);
    }
    const deck = mode === "native" ? null : compileFuzzDeck(core, batch, directory);
    const results = [];
    let offset = 0;
    for (const c of batch) {
      const count = 1 + (c.additionalFixtures?.length ?? 0);
      results.push(await checkDocument(core, directory, c, deck?.slice(offset, offset + count)));
      offset += count;
    }
    return results;
  } finally {
    if (isolated) rmSync(directory, { recursive: true, force: true });
  }
}

export async function checkFuzzBatch(core, scratch, batch, mode) {
  try {
    const results = await checkBatch(core, scratch, batch, mode);
    if (batch.length === 1 || results.every(frames => frames.every(f => !f.failures.length))) return { results };
  } catch (error) {
    // A missing executable would otherwise produce a failure archive for
    // every remaining document in a potentially very large campaign.
    if (error.code === "ENOENT") throw error;
    if (batch.length === 1) {
      const detail = error.stdout?.toString().slice(-1500) ?? "";
      return { results: [[{ id: batch[0].id, pages: 0, rasters: 0, failures: [error.message + detail] }]] };
    }
  }
  // Recover the independent result of every member on any batch failure.
  const results = [];
  for (const c of batch) results.push((await checkFuzzBatch(core, scratch, [c], mode)).results[0]);
  return { results, retried: true };
}
