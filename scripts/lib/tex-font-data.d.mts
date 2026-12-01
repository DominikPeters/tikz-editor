import type { GeneratedTexFont, TexGlyphOutlines } from "../../packages/core/src/text/tex/fonts/types.js";

export const TEX_FONT_DATA_PATH: string;
export const TEX_FONT_OUTLINES_DIR: string;
/** Fonts whose metrics are a module each in `lazy-metrics/` beside the table, loaded on demand. */
export const LAZY_TEX_FONT_IDS: ReadonlySet<string>;

/** Reads serialized generator data; callers must validate it before using domain types. */
export function readTexFontData(path?: string, outlinesDir?: string, lazyDir?: string): unknown;
export function writeTexFontData(
  fonts: Readonly<Record<string, GeneratedTexFont & { readonly glyphs?: TexGlyphOutlines }>>,
  path?: string,
  outlinesDir?: string,
  lazyDir?: string,
  lazyIds?: ReadonlySet<string>
): void;
