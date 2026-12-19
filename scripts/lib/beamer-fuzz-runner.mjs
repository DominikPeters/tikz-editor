import { appendFileSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { Worker } from "node:worker_threads";
import { ensureDistBuildFresh } from "../ensure-dist-build.mjs";
import { BEAMER_FUZZ_GENERATOR_VERSION, POSTER_GENERATOR_VERSION, iterateBeamerFuzzCases } from "./beamer-fuzz-cases.mjs";
import { writeFuzzSources } from "./beamer-fuzz-check.mjs";
import { beamerBatches } from "./beamer-fuzz-oracle.mjs";
import { stageFuzzGraphicsAssets } from "./fuzz-graphics-assets.mjs";

function* campaignCases({ seed, seeds, profile, cases }) {
  for (let i = 0; i < seeds; i++) yield* iterateBeamerFuzzCases({ seed: seed + i, profile, cases });
}

function runBatch(worker, batch, timeout) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => fail(new Error(`Worker exceeded ${timeout}ms`)), timeout);
    const cleanup = () => {
      clearTimeout(timer);
      worker.off("error", fail);
      worker.off("exit", exit);
      worker.off("message", done);
    };
    const fail = error => { cleanup(); reject(error); };
    const exit = code => fail(new Error(`Worker exited with code ${code}`));
    const done = value => { cleanup(); resolve(value); };
    worker.once("error", fail);
    worker.once("exit", exit);
    worker.once("message", done);
    worker.postMessage(batch);
  });
}

function saveFailure(root, c, frames) {
  const directory = join(root, c.id);
  writeFuzzSources(directory, c);
  if (c.source.includes("fuzz-images")) stageFuzzGraphicsAssets(directory);
  const manifest = { formatVersion: 1, title: c.id, fidelity: [c.fixture, ...(c.additionalFixtures ?? [])], recognition: [] };
  writeFileSync(join(directory, "cases.json"), JSON.stringify(manifest) + "\n");
  appendFileSync(join(root, "failures.jsonl"), JSON.stringify({ id: c.id, frames }) + "\n");
}

/** Stream inputs and consume only one outstanding batch per worker. The
 * checkpoint size depends on the grammar, never the number of cases. */
export async function runBeamerCampaign(options) {
  const { outDir, mode, jobs, batchSize, seed, seeds, cases } = options;
  if (![jobs, batchSize, seeds, cases].every(n => Number.isSafeInteger(n) && n > 0) ||
      !Number.isSafeInteger(seed) || !Number.isSafeInteger(seed + (seeds - 1)) || !Number.isSafeInteger(cases * seeds) ||
      jobs > 2 || batchSize > 32 || (mode === "native" && batchSize !== 1)) throw new Error("Invalid campaign size, seed, jobs or batch size");
  const batches = beamerBatches(campaignCases(options), batchSize);
  mkdirSync(outDir, { recursive: true });
  const start = performance.now();
  const generatorVersion = { smoke: 1, controls: 2, poster: POSTER_GENERATOR_VERSION }[options.profile] ?? BEAMER_FUZZ_GENERATOR_VERSION;
  const report = { formatVersion: 1, generatorVersion, status: "running", ...options, expectedDocuments: cases * seeds,
    documents: 0, passed: 0, failed: 0, frames: 0, pages: 0, rasterPages: 0, batches: 0, batchRetries: 0, families: {} };
  const path = join(outDir, "report.json");
  let nextCheckpoint = 0;
  const checkpoint = () => {
    report.elapsedMs = Math.round(performance.now() - start);
    writeFileSync(path + ".tmp", JSON.stringify(report, null, 2) + "\n");
    renameSync(path + ".tmp", path);
    nextCheckpoint = performance.now() + 10000;
  };
  const record = (c, frames) => {
    report.documents++;
    report.families[c.fixture.family] = (report.families[c.fixture.family] ?? 0) + 1;
    for (const frame of frames) {
      report.frames++;
      report.pages += frame.pages;
      report.rasterPages += frame.rasters;
    }
    const failure = frames.find(f => f.failures.length);
    if (failure) {
      report.failed++;
      report.failureDirectory ??= relative(outDir, mkdtempSync(join(outDir, "failures-")));
      const root = join(outDir, report.failureDirectory);
      saveFailure(root, c, frames);
      console.error(`[beamer-fuzz] ${failure.id}: ${failure.failures[0].slice(0, 300)}\nReplay: node scripts/compare-beamer-priorities.mjs --manifest "${join(root, c.id, "cases.json")}" --out-dir "${join(root, c.id, "comparison")}"`);
    } else report.passed++;
    if (failure || performance.now() >= nextCheckpoint) {
      checkpoint();
      console.log(`[beamer-fuzz] ${report.documents}/${report.expectedDocuments} documents, ${report.failed} failed`);
    }
  };

  let aborted = false;
  const consume = async () => {
    const scratch = mkdtempSync(join(tmpdir(), "beamer-fuzz-"));
    let worker;
    let processed = 0;
    try {
      while (!aborted) {
        const { value: batch, done } = batches.next();
        if (done) return;
        // Release renderer caches between long stretches of independent
        // documents. Rotate only between batches, never inside a deck.
        if (processed >= 2000) {
          await worker.terminate();
          worker = undefined;
          processed = 0;
        }
        worker ??= new Worker(new URL("./beamer-fuzz-worker.mjs", import.meta.url), {
          workerData: { scratch, mode }, env: { ...process.env, MAGICK_THREAD_LIMIT: "1", OMP_NUM_THREADS: "1" },
        });
        let response;
        try {
          response = await runBatch(worker, batch, mode === "native" ? 60000 : 300000 * batch.length);
        } catch (error) {
          for (const c of batch) record(c, [{ id: c.id, pages: 0, rasters: 0, failures: [error.message] }]);
          throw error;
        }
        processed += batch.length;
        report.batches++;
        if (response.retried) report.batchRetries++;
        for (const [i, c] of batch.entries()) record(c, response.results[i]);
      }
    } catch (error) {
      aborted = true;
      throw error;
    } finally {
      await worker?.terminate();
      rmSync(scratch, { recursive: true, force: true });
    }
  };

  checkpoint();
  try {
    ensureDistBuildFresh(fileURLToPath(new URL("../../", import.meta.url)));
    const workers = await Promise.allSettled(Array.from({ length: jobs }, consume));
    for (const worker of workers) if (worker.status === "rejected") throw worker.reason;
    if (report.documents !== report.expectedDocuments) throw new Error("Incomplete generated corpus");
    report.status = "complete";
    return report;
  } catch (error) {
    report.status = "error";
    report.error = error.message;
    throw error;
  } finally {
    checkpoint();
    console.log(`[beamer-fuzz] ${mode}: ${report.passed}/${report.documents} documents passed, ${report.pages} pages. ${path}`);
  }
}
