import { describe, expect, it, vi } from "vitest";

import * as glyphOutlines from "../packages/core/src/text/tex/fonts/glyph-outlines.js";
import { checkPosterRelations, POSTER_RELATIONS, type PrepareBeamer } from "./beamer-poster-relations.js";

// Each sabotage reintroduces one bug of the 2026-11-26 review the way the code
// had it. The relation meant to catch it must, within the metamorphic spec's
// budget, or the poster profile lacks reach (design/beamerposter-fuzzing.md).

const GLYPH_OUTLINES = "../packages/core/src/text/tex/fonts/glyph-outlines.js";
type ModuleMock = { path: string; factory: (importOriginal: () => Promise<unknown>) => unknown };

/** `prepareBeamerDocument` from a module graph of its own with `mocks` in place. */
async function sabotagedPrepare(mocks: readonly ModuleMock[]): Promise<PrepareBeamer> {
  vi.resetModules();
  vi.doMock(GLYPH_OUTLINES, () => glyphOutlines);
  for (const mock of mocks) vi.doMock(mock.path, mock.factory as never);
  try {
    return (await import("../packages/core/src/beamer/index.js")).prepareBeamerDocument;
  } finally {
    vi.resetModules();
    vi.doUnmock(GLYPH_OUTLINES);
    for (const mock of mocks) vi.doUnmock(mock.path);
  }
}

/** The mode switch handling before the review: every `\mode<…>` blanked, every braced body kept. */
function keepEveryModeBody(text: string, from = 0, to = text.length): string {
  const chars = text.split("");
  for (const match of text.slice(0, to).matchAll(/\\mode\s*<[^>]*>/gu)) {
    if (match.index < from) continue;
    for (let index = match.index; index < match.index + match[0].length; index += 1) chars[index] = " ";
    let open = match.index + match[0].length;
    while (open < to && /\s/u.test(chars[open] ?? "")) open += 1;
    if (chars[open] !== "{") continue;
    let depth = 0;
    for (let index = open; index < to; index += 1) {
      const char = chars[index];
      if (char === "\\") { index += 1; continue; }
      if (char === "%") { while (index < to && chars[index] !== "\n") index += 1; continue; }
      if (char === "{") depth += 1;
      if (char === "}" && --depth === 0) { chars[open] = " "; chars[index] = " "; break; }
    }
  }
  return chars.join("");
}

const SABOTAGES: { name: string; relation: string; mocks: ModuleMock[] }[] = [
  {
    name: "local themes are read after the main preamble",
    relation: "inline theme",
    mocks: [{
      path: "../packages/core/src/beamer/theme/resolve.js",
      factory: async (importOriginal) => {
        const original = await importOriginal() as typeof import("../packages/core/src/beamer/theme/resolve.js");
        return { ...original, resolveBeamerTheme: ((...args) => {
          const theme = original.resolveBeamerTheme(...args);
          const units = theme.interpreted?.units;
          if (!units) return theme;
          // The theme files' text first, then the whole main preamble.
          const reordered = [...units.filter(unit => unit.file !== null), ...units.filter(unit => unit.file === null)];
          return { ...theme, interpreted: { ...theme.interpreted!, units: reordered } };
        }) as typeof original.resolveBeamerTheme };
      },
    }],
  },
  {
    name: "\\mode bodies are kept whatever the mode",
    relation: "mode noise",
    mocks: [{
      path: "../packages/core/src/beamer/modes.js",
      factory: async (importOriginal) => {
        const original = await importOriginal() as typeof import("../packages/core/src/beamer/modes.js");
        return { ...original, applyBeamerModes: ((text, _mode, from, to) => keepEveryModeBody(text, from, to)) as typeof original.applyBeamerModes };
      },
    }],
  },
  {
    name: "alerted and example block templates apply only with the normal block's",
    relation: "block family relabel",
    mocks: [{
      path: "../packages/core/src/beamer/theme/template-block.js",
      factory: async (importOriginal) => {
        const original = await importOriginal() as typeof import("../packages/core/src/beamer/theme/template-block.js");
        return { ...original, interpretBlockTemplate: ((input) => original.interpretedBlockPair(input.theme, "block")
          ? original.interpretBlockTemplate(input) : null) as typeof original.interpretBlockTemplate };
      },
    }],
  },
];

describe("poster relations catch the review's bugs", () => {
  it("a module graph of its own without sabotage satisfies them", async () => {
    const relations = POSTER_RELATIONS.filter(relation => SABOTAGES.some(sabotage => sabotage.relation === relation.name));
    const { violations } = await checkPosterRelations(await sabotagedPrepare([]), { seed: 20261127, cases: 11, relations });
    expect(violations.map(v => `${v.relation} on case ${v.plan.index}: ${v.difference}`)).toEqual([]);
  }, 120_000);

  for (const sabotage of SABOTAGES) {
    it(sabotage.name, async () => {
      const relations = POSTER_RELATIONS.filter(relation => relation.name === sabotage.relation);
      expect(relations).toHaveLength(1);
      const { violations } = await checkPosterRelations(await sabotagedPrepare(sabotage.mocks), { seed: 20261127, cases: 11, relations });
      expect(violations.length).toBeGreaterThan(0);
    }, 120_000);
  }
});
