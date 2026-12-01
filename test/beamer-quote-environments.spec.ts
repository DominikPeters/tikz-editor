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

  it("spaces verse's stanzas by its \\parsep in its own font, and hangs its wrapped lines", async () => {
    // ecti1095's quad is 1.014165 of the size, not ecss1095's 0.99361;
    // \leftmargin is 1.5em wider, each line outdented 1.5em.
    expectLineStarts(await lineStarts(String.raw`\begin{frame}[t]
First line.
\begin{verse}
A verse line\\
another line

Second stanza line\\
and its end
\end{verse}
After.
\end{frame}`), [["ecss1095", 28.45275, 19.29048], ["ecti1095", 50.35281, 30.83197], ["ecti1095", 50.35281, 44.43197],
      ["ecti1095", 50.35281, 66.36081], ["ecti1095", 50.35281, 79.96081], ["ecss1095", 28.45275, 96.56082]]);
    expectLineStarts(await lineStarts(String.raw`\begin{frame}[t]
\begin{verse}
A verse line that is long enough to wrap onto a second line of the verse here\\
Short line
\end{verse}
\end{frame}`), [["ecti1095", 50.35281, 17.23196], ["ecti1095", 67.01046, 30.83197], ["ecti1095", 50.35281, 44.43197]]);
  });

  it("sets a quote in a list item where TeX's box goes", async () => {
    // After the item's text the box is in that paragraph's line, which the
    // list indents; after a blank line it is a box in the vertical list,
    // which the list does not indent. The preview indented both.
    const item = (gap: string) => String.raw`\begin{frame}[t]
\begin{itemize}\item One${gap}\begin{quote}Nested quote jy\end{quote}
\item Three\end{itemize}
\end{frame}`;
    expectLineStarts(await lineStarts(item("\n")), [["msam10", 36.36111, 21.04048], ["ecss1095", 50.35281, 22.29048],
      ["ecsi1095", 72.25286, 33.28176], ["msam10", 36.36111, 52.7604], ["ecss1095", 50.35281, 54.0104]]);
    expectLineStarts(await lineStarts(item("\n\n")), [["msam10", 36.36111, 21.04048], ["ecss1095", 50.35281, 22.29048],
      ["ecsi1095", 50.35281, 33.28176], ["msam10", 36.36111, 52.7604], ["ecss1095", 50.35281, 54.0104]]);
  });

  it("sets a quote that text runs straight into in the line of that text's last word", async () => {
    // `One\begin{quote}`: the box (\textwidth wide, overfull) is on the
    // same line as "One", its bottom on the baseline; the break before it
    // is the item label's \penalty 0 (or a space), so the label stands alone.
    // The preview set "One" on the label's line and the box below it.
    expectLineStarts(await lineStarts(String.raw`\begin{frame}[t]
\begin{itemize}\item One\begin{quote}Nested quote jy\end{quote}\item Two\end{itemize}
\end{frame}`), [["msam10", 36.36111, 21.04048], ["ecsi1095", 90.71299, 33.28176], ["ecss1095", 50.35281, 37.4104],
      ["msam10", 36.36111, 52.7604], ["ecss1095", 50.35281, 54.0104]]);
    expectLineStarts(await lineStarts(String.raw`\begin{frame}[t]
\begin{itemize}\item One\begin{itemize}\item Inner jy\begin{quote}Deep quote\end{quote}\end{itemize}\item Two\end{itemize}
\end{frame}`), [["msam10", 36.36111, 19.44047], ["ecss1095", 50.35281, 20.69047], ["msam10", 59.00006, 33.19047],
      ["ecss1000", 72.25286, 34.69047], ["ecsi1000", 101.42892, 44.63322], ["ecss1000", 72.25286, 48.57719],
      ["msam10", 36.36111, 63.9272], ["ecss1095", 50.35281, 65.1772]]);
    // In a block; what follows the block is spaced from the box's line (depth 0).
    expectLineStarts(await lineStarts(String.raw`\begin{frame}[t]
\begin{block}{B}Text\begin{quote}Nested quote jy\end{quote}\end{block}
After.
\end{frame}`), [["ecss1200", 28.45275, 25.29048], ["ecsi1095", 70.62623, 37.0651], ["ecss1095", 28.45275, 42.19374],
      ["ecss1095", 28.45275, 58.79374]]);
    // Text straight after \end{quote} goes on in the box's overfull line up
    // to its first space (unhyphenated: no glue precedes it); the rest of
    // the paragraph is on the lines below. The preview started a new line.
    expectLineStarts(await lineStarts(String.raw`\begin{frame}[t]
Intro.\par Text\begin{quote}Nested quote jy\end{quote}After more words here.\par Next.
\end{frame}`), [["ecss1095", 28.45275, 19.29048], ["ecsi1095", 70.62623, 31.28176], ["ecss1095", 28.45275, 36.4104],
      ["ecss1095", 356.01605, 36.4104], ["ecss1095", 28.45275, 50.0104], ["ecss1095", 28.45275, 63.61041]]);
    expectLineStarts(await lineStarts(String.raw`\begin{frame}[t]
\begin{itemize}\item One\begin{quote}Quote jy\end{quote}tail gy words\item Two\end{itemize}
\end{frame}`), [["msam10", 36.36111, 21.04048], ["ecsi1095", 90.71299, 32.89376], ["ecss1095", 50.35281, 37.0224],
      ["ecss1095", 376.10281, 37.0224], ["ecss1095", 50.35281, 50.6224], ["msam10", 36.36111, 65.97241], ["ecss1095", 50.35281, 67.22241]]);
    // quotation's first line, indented 1.5em, moves with its box.
    expectLineStarts(await lineStarts(String.raw`\begin{frame}[t]
Text\begin{quotation}Quotation text\end{quotation}\par Next.
\end{frame}`), [["ecsi1095", 86.94625, 17.29376], ["ecss1095", 28.45275, 21.66777], ["ecss1095", 28.45275, 35.26777]]);
  });

  it("paints \\setbeamercolor{quote}'s background and sets its foreground", async () => {
    // latex + dvitype: a 307.29pt rule, as tall as the box (16.12pt),
    // `color push rgb 1 0.8 0.8`; the text in rgb 0 0 1.
    const source = String.raw`\documentclass{beamer}
\usepackage[T1]{fontenc}
\setbeamercolor{quote}{bg=red!20,fg=blue}
\begin{document}
\begin{frame}[t]
First line.\par\begin{quote}Quoted text jy\end{quote}After.
\end{frame}
\end{document}`;
    const render = await withTexGlyphOutlines(() => prepareBeamerDocument(source).renderFrame({ frameIndex: 0 }));
    const json = JSON.stringify(render);
    expect(json).toContain(String.raw`width=\"307.289764\" height=\"16.119939\" fill=\"#ffcccc\"`);
    expect(json).toMatch(/"text":"Quoted","sourceKind":"text","fontId":"ecsi1095","fontAtPt":10\.95,"color":"#0000ff"/u);
    expectLineStarts(buildNativeBeamerPageTrace(render, computerModernTexMetricProvider).lines
      .map(line => [line.glyphs[0]?.fontName ?? "", line.glyphs[0]?.x ?? Number.NaN, line.glyphs[0]?.y ?? Number.NaN] as const),
    [["ecss1095", 28.45275, 19.29048], ["ecsi1095", 50.35281, 31.28176], ["ecss1095", 28.45275, 50.0104]]);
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
