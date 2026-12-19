import { parentPort, workerData } from "node:worker_threads";
import { loadCoreRenderer } from "../compare-beamer-frame.mjs";
import { checkFuzzBatch } from "./beamer-fuzz-check.mjs";
import { stageFuzzGraphicsAssets } from "./fuzz-graphics-assets.mjs";

const { scratch, mode } = workerData;
const core = await loadCoreRenderer();
if (mode === "native") stageFuzzGraphicsAssets(scratch);
parentPort.on("message", async batch => {
  parentPort.postMessage(await checkFuzzBatch(core, scratch, batch, mode));
});
