import type { BeamerFuzzCase } from "./beamer-fuzz-cases.mjs";
export function beamerBatches(cases: Iterable<BeamerFuzzCase>, limit: number): Generator<BeamerFuzzCase[]>;
export function singlePassCase(c: BeamerFuzzCase): boolean;
