import type { BeamerFuzzCase } from "./beamer-fuzz-cases.mjs";
import type { BeamerCoreRenderer } from "../compare-beamer-frame.mjs";
export function writeFuzzSources(directory: string, c: BeamerFuzzCase): void;
export function checkFuzzBatch(core: BeamerCoreRenderer, scratch: string, batch: BeamerFuzzCase[], mode: "native" | "compact"): Promise<{
  results: { id: string; pages: number; rasters: number; failures: string[] }[][];
  retried?: boolean;
}>;
