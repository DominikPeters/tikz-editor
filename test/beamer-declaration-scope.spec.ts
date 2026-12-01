import { describe, expect, it } from "vitest";
import { buildNativeBeamerPageTrace } from "../scripts/lib/beamer-frame-compare.mjs";
import { prepareBeamerDocument } from "../packages/core/src/beamer/index.js";
import { withTexGlyphOutlines } from "../packages/core/src/text/tex/fonts/glyph-outlines.js";
import { computerModernTexMetricProvider } from "../packages/core/src/text/tex/index.js";

// How far a size or font declaration in a frame reaches, and what it
// changes. Expected baselines and fonts are latex + dvitype's (T1, TeX Live
// 2023), in pt from the page's top; each line is given by its first glyph.
async function glyphLines(frame: string): Promise<{ readonly font: string; readonly y: number; readonly fonts: readonly string[] }[]> {
  const prepared = prepareBeamerDocument(String.raw`\documentclass{beamer}
\usepackage[T1]{fontenc}
\begin{document}
${frame}
\end{document}`);
  const render = await withTexGlyphOutlines(() => prepared.renderFrame({ frameIndex: 0 }));
  expect(render.diagnostics).toEqual([]);
  return buildNativeBeamerPageTrace(render, computerModernTexMetricProvider).lines
    .map(line => ({ font: line.glyphs[0]?.fontName ?? "", y: line.glyphs[0]?.y ?? Number.NaN, fonts: line.glyphs.map(glyph => glyph.fontName) }));
}

async function baselines(frame: string): Promise<(readonly [string, number])[]> {
  return (await glyphLines(frame)).map(line => [line.font, line.y] as const);
}

function expectBaselines(actual: readonly (readonly [string, number])[], tex: readonly (readonly [string, number])[]): void {
  expect(actual.map(([font]) => font)).toEqual(tex.map(([font]) => font));
  actual.forEach(([, y], index) => expect(Math.abs(y - (tex[index]?.[1] ?? Number.NaN))).toBeLessThan(1e-3));
}

// beamer.cls sets the whole document \raggedright, so `\\` is LaTeX's
// \@centercr: it ends the paragraph (\par) at the size in force there. The
// lines before it take that size's \baselineskip, the glue above the first
// of them too, and the size declarations before it stay in force on the next
// line.
describe("\\\\ in Beamer frames", () => {
  it("ends a \\tiny first line's paragraph at \\tiny's baselineskip", async () => {
    // The glue above the first line is \tiny's 7pt baselineskip less its
    // height, not \normalsize's 13.6pt: the centred block sat 3.96pt lower.
    expectBaselines(await baselines(String.raw`\begin{frame}
\tiny First line.\\ \normalsize Second line.\par Third.
\end{frame}`), [["ecss0600", 100.97865], ["ecss1095", 114.57865], ["ecss1095", 128.17866]]);
  });

  it("keeps the size declared before it on the next line", async () => {
    // The preview set the second and third lines in \normalsize.
    expectBaselines(await baselines(String.raw`\begin{frame}
\tiny First tiny line.\\ Second line.\\ Third line.
\end{frame}`), [["ecss0600", 106.25866], ["ecss0600", 113.25866], ["ecss0600", 120.25866]]);
  });

  it("spaces each line by the baselineskip of the paragraph it ends", async () => {
    // \tiny lines 7pt apart within a paragraph that ends in \normalsize.
    expectBaselines(await baselines(String.raw`\begin{frame}[t]
First line.\\ \tiny Second line.\\ Third line.\\ \normalsize Fourth line.\par Fifth.
\end{frame}`), [["ecss1095", 19.29048], ["ecss0600", 26.29048], ["ecss0600", 33.29048], ["ecss1095", 46.89048], ["ecss1095", 60.49049]]);
  });
});

describe("declarations in list items", () => {
  it("hold in the next item after a plain \\item", async () => {
    // A plain \item opens no group: \tiny in the first item sets the later
    // items (and their labels, msam7) in \tiny. The preview reset every item
    // to the list's font.
    expectBaselines(await baselines(String.raw`\begin{frame}
\begin{itemize}
\item \tiny First tiny item.
\item Second item.
\item Third item.
\end{itemize}
\end{frame}`), [["msam10", 103.97123], ["ecss0600", 105.22123], ["msam7", 113.97123], ["ecss0600", 115.22123],
      ["msam7", 123.97123], ["ecss0600", 125.22123]]);
  });

  it("end with an item that has an overlay specification", async () => {
    // \item<1-> and a list's default specification wrap the item in
    // actionenv; \small after the plain second item holds in the third. The
    // preview also set the bold of the first enumerate item in the second,
    // in ecbx.
    const lines = await glyphLines(String.raw`\begin{frame}
\begin{itemize}
\item<1-> \tiny First item.
\item Second item. \small
\item Third item.
\end{itemize}
\begin{enumerate}[<1->]
\item \bfseries One
\item Two
\end{enumerate}
\end{frame}`);
    expectBaselines(lines.map(line => [line.font, line.y] as const), [["msam10", 85.49122], ["ecss0600", 86.74122], ["msam10", 100.49122],
      ["ecss1095", 101.74122], ["msam10", 115.49122], ["ecss1000", 116.74122], ["ecss1095", 136.34123], ["ecss1095", 152.94123]]);
    expect(lines.slice(-2).map(line => line.fonts)).toEqual([
      ["ecss1095", "ecss1095", "ecsx1095", "ecsx1095", "ecsx1095"],
      ["ecss1095", "ecss1095", "ecss1095", "ecss1095", "ecss1095"],
    ]);
  });
});

describe("a size declared before a block", () => {
  it("sets the baselineskip above the block's title", async () => {
    // \tiny's 7pt baselineskip is shorter than the title box is tall, so TeX
    // puts \lineskip (1pt) above it; the preview used \normalsize's 13.6pt,
    // 3.85pt lower.
    expectBaselines(await baselines(String.raw`\begin{frame}[t]
\tiny\begin{block}{Block}Inside block.\end{block}After.
\end{frame}`), [["ecss1200", 21.43833], ["ecss0600", 28.43833], ["ecss0600", 38.43833]]);
  });
});

describe("\\vspace in em", () => {
  it("is the font's quad", async () => {
    // \vspace{1em} in ecss1095 is 0.99361 x 10.95pt, not 10.95pt.
    expectBaselines(await baselines(String.raw`\begin{frame}[t]
\tiny First line.\normalsize\par Second.\par\vspace{1em}Third.
\end{frame}`), [["ecss0600", 19.29048], ["ecss1095", 32.89048], ["ecss1095", 57.37051]]);
  });
});
