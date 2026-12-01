import { loadAllTexGlyphOutlines } from "../../packages/core/src/text/tex/fonts/glyph-outlines.js";
import { loadAllLazyMetricTexFonts } from "../../packages/core/src/text/tex/fonts/lazy-metric-fonts.js";

// Renders without a text engine still paint glyphs, as in the app once fonts load.
await Promise.all([loadAllTexGlyphOutlines(), loadAllLazyMetricTexFonts()]);
