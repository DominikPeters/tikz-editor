import { describe, expect, it } from "vitest";
import { buildNativeBeamerPageTrace } from "../scripts/lib/beamer-frame-compare.mjs";
import { prepareBeamerDocument } from "../packages/core/src/beamer/index.js";
import { withTexGlyphOutlines } from "../packages/core/src/text/tex/fonts/glyph-outlines.js";
import { computerModernTexMetricProvider } from "../packages/core/src/text/tex/index.js";

// beamerbaselocalstructure.sty's quote, quotation and verse: the font
// (\itshape; verse \rmfamily\itshape), and the list inside
// \beamercolorbox[vmode]: one box in the frame's vertical list (\lineskip
// above it when it is taller than \baselineskip, depth 0 below), \topsep
// (3pt, 6pt at \small) inside at both ends, \leftmargin (2em) on both
// sides, justified. Expected first glyphs of each line are latex + dvitype's
// (T1, TeX Live 2023): font, x and y in pt from the page's top left.
async function lineStarts(frames: string, frameIndex = 0): Promise<(readonly [string, number, number])[]> {
  const prepared = prepareBeamerDocument(String.raw`\documentclass{beamer}
\usepackage[T1]{fontenc}
\begin{document}
${frames}
\end{document}`);
  const render = await withTexGlyphOutlines(() => prepared.renderFrame({ frameIndex }));
  expect(render.diagnostics).toEqual([]);
  return buildNativeBeamerPageTrace(render, computerModernTexMetricProvider).lines
    .map(line => [line.glyphs[0]?.fontName ?? "", line.glyphs[0]?.x ?? Number.NaN, line.glyphs[0]?.y ?? Number.NaN] as const);
}

function expectLineStarts(actual: readonly (readonly [string, number, number])[], tex: readonly (readonly [string, number, number])[]): void {
  expect(actual.map(([font]) => font)).toEqual(tex.map(([font]) => font));
  actual.forEach(([, x, y], index) => {
    expect(Math.abs(x - (tex[index]?.[1] ?? Number.NaN))).toBeLessThan(1e-3);
    expect(Math.abs(y - (tex[index]?.[2] ?? Number.NaN))).toBeLessThan(1e-3);
  });
}

describe("Beamer's quote environments", () => {
  it("sets quote in italic in its own box", async () => {
    // The preview set it upright with LaTeX's article spacing, 12.6pt lower,
    // and broke the line before "line" (ragged right).
    expectLineStarts(await lineStarts(String.raw`\begin{frame}[t]
First line.\par\begin{quote}Quoted text that is long enough to wrap onto a second line in the quote environment here.\end{quote}After.
\end{frame}`), [["ecss1095", 28.45275, 19.29048], ["ecsi1095", 50.35281, 31.28176], ["ecsi1095", 50.35281, 44.88177],
      ["ecss1095", 28.45275, 63.61041]]);
  });

  it("indents quotation's paragraphs by 1.5em of their font", async () => {
    expectLineStarts(await lineStarts(String.raw`\begin{frame}[t]
First line.\par\begin{quotation}Quoted text that is long enough to wrap onto a second line in the environment.

Second paragraph.\end{quotation}After.
\end{frame}`), [["ecss1095", 28.45275, 19.29048], ["ecsi1095", 66.67283, 31.28176], ["ecsi1095", 50.35281, 44.88177],
      ["ecsi1095", 66.67283, 58.48178], ["ecss1095", 28.45275, 77.21041]]);
  });

  it("takes \\small's \\topsep at \\small", async () => {
    expectLineStarts(await lineStarts(String.raw`\begin{frame}[t]{Title}
\small
\begin{quotation}
Small quotation that is long enough to wrap to a second line in the box.
\end{quotation}
\end{frame}`), [["ecss1440", 8.53591, 21.29531], ["ecsi1000", 65.34915, 43.08569], ["ecsi1000", 50.35281, 55.08569]]);
  });

  it("sets verse in Roman italic, a line per \\\\", async () => {
    // The preview left verse out of the frame.
    expectLineStarts(await lineStarts(String.raw`\begin{frame}[t]
First line.\par\begin{verse}A verse line\\ another verse line\end{verse}After.
\end{frame}`), [["ecss1095", 28.45275, 19.29048], ["ecti1095", 50.35281, 30.83197], ["ecti1095", 50.35281, 44.43197],
      ["ecss1095", 28.45275, 61.03198]]);
  });

  it("places a quote that starts the frame, or two in a row, as boxes", async () => {
    expectLineStarts(await lineStarts(String.raw`\begin{frame}[t]
\begin{quote}Quoted text\end{quote}
\end{frame}`), [["ecsi1095", 50.35281, 17.68176]]);
    expectLineStarts(await lineStarts(String.raw`\begin{frame}
\begin{quote}Centered frame quote\end{quote}
\end{frame}`), [["ecsi1095", 50.35281, 112.80198]]);
    expectLineStarts(await lineStarts(String.raw`\begin{frame}
\begin{quote}One quote.\end{quote}
\begin{quote}Two quote jy.\end{quote}
\end{frame}`), [["ecsi1095", 50.35281, 105.87641], ["ecsi1095", 50.35281, 122.60833]]);
  });
});
