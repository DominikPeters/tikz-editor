import type { PgfRandom } from "./rng.js";
import type { PgfMathDeclaredFunction, PgfMathTextMeasurer } from "./compile.js";

export type PgfMathTrigFormat = "deg" | "rad";

/** What the enclosing TeX groups set: `declare function` and `/pgf/trig format`. */
export type PgfMathScope = {
  functions?: ReadonlyMap<string, PgfMathDeclaredFunction>;
  trigFormat?: PgfMathTrigFormat;
};

export type PgfMathRuntime = {
  rng: PgfRandom;
  /** Read at each evaluation, so it follows the current scope. */
  scope?: () => PgfMathScope | null;
  measureText?: PgfMathTextMeasurer;
  /**
   * Dimension registers the host knows (`textwidth` for `\textwidth`), pt.
   * pgfmath reads a register as an operand with units, and a number right
   * before it as a factor (`0.5\linewidth`, pgfmathparser.code.tex).
   */
  registers?: Readonly<Record<string, number>>;
  /**
   * Called when an evaluation computed a value TeX would reject (fixed mode
   * past ±16384: "Dimension too large"), with the expression. It may be
   * called many times per expression (once per plot sample).
   */
  onWarning?: (warning: "overflow", expression: string) => void;
};

let currentRuntime: PgfMathRuntime | null = null;

export function withPgfMathRuntime<T>(runtime: PgfMathRuntime | null, fn: () => T): T {
  const previous = currentRuntime;
  currentRuntime = runtime;
  try {
    return fn();
  } finally {
    currentRuntime = previous;
  }
}

export function getCurrentPgfMathRuntime(): PgfMathRuntime | null {
  return currentRuntime;
}

const REGISTER_PATTERN = /(\d+\.?\d*|\.\d+)?\s*\\([A-Za-z@]+)/gu;

/**
 * Replaces the dimension registers the runtime knows with their values:
 * `\linewidth` reads as `(Xpt)` and `0.5\linewidth` as one operand, TeX's
 * `\pgfmath@dimen=0.5\linewidth` (the factor rounded to 2^-16, the product
 * truncated to sp).
 */
export function substitutePgfMathRegisters(input: string, registers: Readonly<Record<string, number>> | undefined = currentRuntime?.registers): string {
  if (!registers || !input.includes("\\")) return input;
  return input.replace(REGISTER_PATTERN, (match, factor: string | undefined, name: string) => {
    const value = registers[name];
    if (value === undefined) return match;
    const sp = Math.round(value * 65536);
    if (factor === undefined) return `(${sp / 65536}pt)`;
    const scaled = Math.round(Number(factor) * 65536) / 65536;
    return `(${Math.trunc(sp * scaled) / 65536}pt)`;
  });
}

/** Whether `input` names a dimension register the runtime knows (it then declares units). */
export function mentionsPgfMathRegister(input: string): boolean {
  const registers = currentRuntime?.registers;
  if (!registers || !input.includes("\\")) return false;
  for (const match of input.matchAll(REGISTER_PATTERN)) {
    if (registers[match[2] ?? ""] !== undefined) return true;
  }
  return false;
}
