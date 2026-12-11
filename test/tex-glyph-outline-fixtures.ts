import { TEX_GLYPH_OUTLINE_LOADERS } from "../packages/core/src/text/tex/fonts/data/outlines/index.generated.js";
import { parseGeneratedTexGlyphOutlines } from "../packages/core/src/text/tex/fonts/generated-data.js";

const bundledOutlines = await Promise.all(Object.entries(TEX_GLYPH_OUTLINE_LOADERS).map(async ([fontId, load]) =>
  [fontId, parseGeneratedTexGlyphOutlines((await load()).default)] as const
));

/** Seed the current test module graph with immutable paths without sharing its font registry. */
export async function installBundledGlyphOutlines(): Promise<void> {
  const { installTexGlyphOutlines } = await import("../packages/core/src/text/tex/fonts/glyph-outlines.js");
  for (const [fontId, paths] of bundledOutlines) installTexGlyphOutlines(fontId, paths);
}
