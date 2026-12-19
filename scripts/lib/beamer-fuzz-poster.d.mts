import type { BeamerFuzzCase } from "./beamer-fuzz-cases.mjs";

export const POSTER_GENERATOR_VERSION: number;
export const POSTER_FAMILIES: readonly string[];
export const REJECTED_HEADLINE_FORMS: readonly string[];
export const POSTER_AXES: {
  size: readonly string[]; orientation: readonly string[]; scale: readonly string[]; classSize: readonly number[]; theme: readonly string[];
};

export type PosterBlockTemplateStyle = "rule" | "plain";
export type PosterBlockTemplates = { block?: PosterBlockTemplateStyle; alerted?: PosterBlockTemplateStyle; example?: PosterBlockTemplateStyle };
export type PosterPlan = {
  version: number; seed: number; index: number; family: string; themeName: string;
  size: string; orientation: string; scale: string; classSize: number; theme: string;
  local: null | {
    headline: { form: "stack" | "columns" | "bar"; rejected: string | null; logo: boolean };
    footline: boolean; nestedColor: boolean; modes: boolean; switchForm: boolean; indirectLoad: boolean;
    blockTemplates: PosterBlockTemplates; defineBefore: boolean; defineAfter: boolean;
  };
  custom: [number, number] | null;
  mainModeNoise: boolean;
  columns: { kind: string; title: string; body: { kind: string; family?: string; text: string; images?: number; paintSpanCm?: number; witnesses: string[] } }[][];
  separators: "macro" | "explicit" | "none"; align: string; vfill: boolean;
  colorbox: { column: number; text: string } | null;
  inputBlock: number | null; preambleInput: boolean; logoAddto: "preamble" | "body" | null;
};
export type PosterMaterializeOptions = {
  inlineTheme?: boolean; modes?: boolean; splitInput?: boolean; customSize?: boolean;
  blockTemplates?: PosterBlockTemplates; blockKind?: string;
};
export function generatePosterPlans(options: { seed: number; cases: number; offset?: number }): PosterPlan[];
export function materializePosterPlan(plan: PosterPlan, options?: PosterMaterializeOptions): {
  source: string; files: Record<string, string>; images: number; paint: string[]; witnesses: string[]; blockKinds: string[];
};
export function iteratePosterBeamerCases(options: { seed: number; cases: number; offset?: number }): Generator<BeamerFuzzCase>;
