import { beforeAll, describe, expect, it } from "vitest";
import { buildNativeBeamerPageTrace } from "../scripts/lib/beamer-frame-compare.mjs";
import { prepareBeamerDocument, scanBeamerDocument } from "../packages/core/src/beamer/index.js";
import { loadAllEncodedTexFonts } from "../packages/core/src/text/tex/fonts/encoded-fonts.js";
import { loadAllTexGlyphOutlines, withTexGlyphOutlines } from "../packages/core/src/text/tex/fonts/glyph-outlines.js";
import { computerModernTexMetricProvider } from "../packages/core/src/text/tex/index.js";

// Expected positions are pdfLaTeX's (TeX Live 2023) on the same decks: the
// first glyph of each line, in pt from the page's top left (latex + dvitype;
// TikZ node text from the PDF through mutool, whose origins are to 1e-3bp).
const deck = (frames: string, preamble = "") => String.raw`\documentclass{beamer}
\usepackage[T1]{fontenc}
${preamble}
\begin{document}
${frames}
\end{document}`;

type TexLine = readonly [font: string, char: string, x: number, y: number];

async function lineStarts(source: string, frameIndex = 0) {
  const render = await withTexGlyphOutlines(() => prepareBeamerDocument(source).renderFrame({ frameIndex }));
  const lines = buildNativeBeamerPageTrace(render, computerModernTexMetricProvider).lines
    .filter(line => line.glyphs.length > 0 && line.role !== "frame-title");
  return { diagnostics: render.diagnostics, starts: lines.map(line => line.glyphs[0] && { ...line.glyphs[0], role: line.role }) };
}

function expectLines(starts: readonly ({ fontName: string; code: number; x: number; y: number } | undefined)[], tex: readonly TexLine[], tolerance = { x: 5e-4, y: 5e-4 }) {
  expect(starts).toHaveLength(tex.length);
  for (const [font, char, x, y] of tex) {
    const glyph = starts.find(candidate => candidate?.fontName === font && String.fromCodePoint(candidate.code) === char &&
      Math.abs(candidate.y - y) < 0.5);
    expect(glyph, `${char} in ${font} at ${y}`).toBeDefined();
    expect(Math.abs((glyph?.x ?? 0) - x), `${char} x`).toBeLessThan(tolerance.x);
    expect(Math.abs((glyph?.y ?? 0) - y), `${char} y`).toBeLessThan(tolerance.y);
  }
}

beforeAll(async () => {
  await Promise.all([loadAllEncodedTexFonts(), loadAllTexGlyphOutlines()]);
});

describe("TeX groups and glue in Beamer frames", () => {
  it("ends a size declaration at the next \\column, which closes the column's minipage", async () => {
    const { diagnostics, starts } = await lineStarts(deck(String.raw`\begin{frame}{Title}
\begin{columns}
\column{.5\textwidth}\footnotesize Left. {\large x} and some long text that will wrap across several lines in the column so we see raggedness.
\column{.5\textwidth} Right column with some long text that will wrap across several lines in the column so we see raggedness.
\end{columns}
\end{frame}`));
    expect(diagnostics).toEqual([]);
    expectLines(starts, [
      ["ecss0900", "L", 18.96852, 118.64383], ["ecss0900", "w", 18.96852, 129.64383], ["ecss0900", "s", 18.96852, 140.64383],
      // The right column is set in \normalsize, ragged right as in the left one.
      ["ecss1095", "R", 191.58194, 109.78683], ["ecss1095", "t", 191.58194, 123.38684],
      ["ecss1095", "i", 191.58194, 136.98684], ["ecss1095", "r", 191.58194, 150.58685],
    ]);
  });

  it("reads frame header arguments across spaces, comments and one line end, but not across a blank line", async () => {
    const frames = String.raw`\begin{frame}

{A}
\end{frame}
\begin{frame}[t]

{B}
\end{frame}
\begin{frame}

[t]{C}
\end{frame}
\begin{frame}{T}
%

{E}
\end{frame}
\begin{frame}{T}
%
{F}
\end{frame}
\begin{frame}{T}
   {G}
\end{frame}
\begin{frame}
{T}

{H}
\end{frame}
\begin{frame}
<1>
[t]
{T}
{I}
\end{frame}`;
    const source = deck(frames);
    const scanned = scanBeamerDocument(source).frames.map(frame => [frame.title?.value ?? null, frame.subtitle?.value ?? null, frame.options?.alignment ?? null]);
    expect(scanned).toEqual([
      [null, null, null], [null, null, "top"], [null, null, null], ["T", null, null],
      ["T", "F", null], ["T", "G", null], ["T", null, null], ["T", "I", "top"],
    ]);
    const tex: Record<number, TexLine> = {
      0: ["ecss1095", "A", 28.45275, 115.81866], 1: ["ecss1095", "B", 28.45275, 19.29048], 2: ["ecss1095", "[", 28.45275, 114.7239],
      3: ["ecss1095", "E", 28.45275, 129.72352], 4: ["ecss0900", "F", 8.53591, 35.39534], 6: ["ecss1095", "H", 28.45275, 129.72352],
    };
    for (const [frameIndex, line] of Object.entries(tex)) {
      const { diagnostics, starts } = await lineStarts(source, Number(frameIndex));
      expect(diagnostics).toEqual([]);
      expectLines(starts, [line]);
    }
  });

  it("sets a list read as the frame subtitle where pdfLaTeX does", async () => {
    // `{T}` and the group on the next line are the frame's title and subtitle.
    // The template's \strut starts a line that the list's \par ships empty
    // above the list's \topsep, and the list's \raggedright drops the title
    // box's sep: the items sit \leftmargin from the box's left edge, in its
    // full width, behind msam10 triangles at the subtitle's size.
    const source = deck(String.raw`\begin{frame}{T}
{\footnotesize\begin{itemize}\item One\item Two\end{itemize}}
\end{frame}
\begin{frame}[t]{T}
{\footnotesize\begin{itemize}\item One\item Two that is a long item which wraps over more than a single line of text here and goes on and on so that we can see where it wraps\end{itemize}}
Body.
\end{frame}`);
    const { diagnostics, starts } = await lineStarts(source);
    expect(diagnostics).toEqual([]);
    expect(starts.map(start => [start?.role, start?.fontName, String.fromCodePoint(start?.code ?? 0)])).toEqual([
      ["frame-subtitle", "msam10", "I"], ["frame-subtitle", "ecss0900", "O"], ["frame-subtitle", "msam10", "I"], ["frame-subtitle", "ecss0900", "T"],
    ]);
    expectLines(starts, [
      ["msam10", "I", 9.42504, 49.14534], ["ecss0900", "O", 21.90007, 50.39534],
      ["msam10", "I", 9.42504, 64.14534], ["ecss0900", "T", 21.90007, 65.39534],
    ]);
    const wrapped = await lineStarts(source, 1);
    expect(wrapped.diagnostics).toEqual([]);
    expectLines(wrapped.starts, [
      ["msam10", "I", 9.42504, 49.14534], ["ecss0900", "O", 21.90007, 50.39534],
      ["msam10", "I", 9.42504, 64.14534], ["ecss0900", "T", 21.90007, 65.39534],
      ["ecss0900", "o", 21.90007, 76.39534], ["ecss1095", "B", 28.45275, 110.46524],
    ]);
    // Text around the list keeps the box's sep (8.5359pt); the list and the
    // list nested in it count from the box's edges, out to its right edge.
    const mixed = await lineStarts(deck(String.raw`\begin{frame}[t]{Title}
{Sub text before \begin{itemize}\item One that is a long item which wraps over more than a single line of text here and goes on and on so that we can see where it wraps \begin{itemize}\item Inner item that also wraps over the end of the line so we can see its right edge too\end{itemize}\item Two\end{itemize} After the list a long tail of text that wraps over the end of the line as well, to see the sep}
Body.
\end{frame}`));
    expect(mixed.diagnostics).toEqual([]);
    expectLines(mixed.starts, [
      ["ecss0900", "S", 8.53591, 35.39534], ["msam10", "I", 9.42504, 50.14534], ["ecss0900", "O", 21.90007, 51.39534],
      ["ecss0900", "o", 21.90007, 63.39534], ["msam10", "I", 30.54731, 77.89534], ["ecss1000", "I", 43.80012, 79.39534],
      ["ecss1000", "e", 43.80012, 91.39534], ["msam10", "I", 9.42504, 105.14534], ["ecss0900", "T", 21.90007, 106.39534],
      ["ecss0900", "A", 8.53591, 121.39534], ["ecss1095", "B", 28.45275, 140.46524],
    ]);
  });

  it("supports \\vfill and \\vfil after declarations carried into a paragraph", async () => {
    const source = deck(String.raw`\begin{frame}{T}
\small First paragraph.

\vfill
\end{frame}
\begin{frame}{T}
\small\vfill Text one.

Two.
\end{frame}
\begin{frame}{T}
\footnotesize First.

\vspace*{\fill}
Second.

\vfill
\end{frame}
\begin{frame}[t]{T}
\small First.

\vfil
Second.
\end{frame}
\begin{frame}[b]{T}
\small First.

\vfill
\end{frame}
\begin{frame}{T}
\begin{columns}
\column{.5\textwidth}\small Left.

\vfill
\column{.5\textwidth} Right.
\end{columns}
\end{frame}`);
    const tex: readonly (readonly TexLine[])[] = [
      [["ecss1000", "F", 28.45275, 101.46846]],
      [["ecss1000", "T", 28.45275, 162.01583], ["ecss1000", "T", 28.45275, 174.01583]],
      [["ecss0900", "F", 28.45275, 83.9463], ["ecss0900", "S", 28.45275, 144.71781]],
      // \vfil yields to the frame's bottom \vfill.
      [["ecss1000", "F", 28.45275, 40.86523], ["ecss1000", "S", 28.45275, 52.86523]],
      [["ecss1000", "F", 28.45275, 152.1607]],
      [["ecss1000", "L", 18.96852, 129.66728], ["ecss1095", "R", 191.58194, 128.98837]],
    ];
    for (const [frameIndex, lines] of tex.entries()) {
      const { diagnostics, starts } = await lineStarts(source, frameIndex);
      expect(diagnostics).toEqual([]);
      expectLines(starts, lines);
    }
  });

  it("ships a horizontal-mode \\vspace{\\fill} after its line, as LaTeX's \\vadjust does", async () => {
    const source = deck(String.raw`\begin{frame}{T}
\footnotesize First. \vspace*{\fill} Second.
\end{frame}
\begin{frame}{T}
First.
\vspace*{\fill}
Second.

Third.
\end{frame}
\begin{frame}[t]{T}
\small A long first paragraph that wraps over more than one line \vspace*{\fill} of text in the frame body and continues after the space for a while longer than that.

Third.
\end{frame}
\begin{frame}[b]{T}
One \vspace{\stretch{2}} two

Three \vspace*{\fill} four

Five
\end{frame}
\begin{frame}{T}
\begin{itemize}
\item One \vspace*{\fill} more.
\item Two
\end{itemize}
After.\vspace{\fill}
\end{frame}
\begin{frame}[t]
\begin{columns}[T]
\begin{column}{0.5\textwidth}
left\vspace*{\fill} foot
\end{column}
\end{columns}
\end{frame}`);
    const tex: readonly (readonly TexLine[])[] = [
      [["ecss0900", "F", 28.45275, 101.30958]],
      [["ecss1095", "F", 28.45275, 99.28102], ["ecss1095", "T", 28.45275, 175.38726]],
      // The glue follows the second line, which holds the \vspace.
      [["ecss1000", "A", 28.45275, 40.86523], ["ecss1000", "f", 28.45275, 155.00593], ["ecss1000", "T", 28.45275, 167.00593]],
      [["ecss1095", "O", 28.45275, 88.06774], ["ecss1095", "T", 28.45275, 204.25367], ["ecss1095", "F", 28.45275, 269.14663]],
      [["msam10", "I", 36.36111, 82.11853], ["ecss1095", "O", 50.35281, 83.36853], ["msam10", "I", 36.36111, 142.31227],
        ["ecss1095", "T", 50.35281, 143.56227], ["ecss1095", "A", 28.45275, 160.16227]],
      // A column is a minipage of natural height: the glue adds nothing.
      [["ecss1095", "l", 105.27523, 22.41508]],
    ];
    for (const [frameIndex, lines] of tex.entries()) {
      const { diagnostics, starts } = await lineStarts(source, frameIndex);
      expect(diagnostics).toEqual([]);
      expectLines(starts, lines);
    }
  });

  it("reads `\\ ` and `\\` at a line end as control spaces", async () => {
    // TeX drops a line's trailing spaces, so `\ ` there is `\` and the line end,
    // `\^^M`, which LaTeX defines as `\ `; after it TeX skips blanks.
    const body = ["Text one\\ ", "two words.", "", "\\texttt{Mono\\ ", "next} end.", "", "Mr.\\ Smith and Mr.\\", "Jones. A\\ \\ B.", "",
      "X\\", "", "Y\\ \\", "Z."].join("\n");
    const render = await withTexGlyphOutlines(() => prepareBeamerDocument(deck(`\\begin{frame}{T}\n${body}\n\\end{frame}`)).renderFrame({ frameIndex: 0 }));
    expect(render.diagnostics).toEqual([]);
    const glyphs = buildNativeBeamerPageTrace(render, computerModernTexMetricProvider).lines.flatMap(line => line.glyphs);
    expect(glyphs.some(glyph => String.fromCodePoint(glyph.code) === "\\")).toBe(false);
    const tex: readonly TexLine[] = [
      ["ecss1095", "t", 71.8461, 107.96351], ["ectt1095", "n", 56.74461, 121.56352], ["ecss1095", "J", 118.46154, 135.16352],
      ["ecss1095", "B", 165.94163, 135.16352], ["ecss1095", "X", 28.45275, 148.76353], ["ecss1095", "Z", 42.91981, 162.36354],
    ];
    for (const [font, char, x, y] of tex) {
      const glyph = glyphs.filter(candidate => candidate.fontName === font && String.fromCodePoint(candidate.code) === char && Math.abs(candidate.y - y) < .5)
        .sort((first, second) => Math.abs(first.x - x) - Math.abs(second.x - x))[0];
      expect(Math.abs((glyph?.x ?? 0) - x), `${char} x`).toBeLessThan(5e-4);
      expect(Math.abs((glyph?.y ?? 0) - y), `${char} y`).toBeLessThan(5e-4);
    }
  });

  it("spaces the lines of a text width node by the frame's \\baselineskip", async () => {
    const { diagnostics, starts } = await lineStarts(deck(String.raw`\begin{frame}{T}
\begin{tikzpicture}
\node[text width=3cm, draw] at (0,0) {First line of text that wraps over lines};
\node[text width=3cm, draw, font=\small] at (5,0) {First line of text that wraps over lines};
\end{tikzpicture}
\end{frame}`, String.raw`\usepackage{tikz}`));
    expect(diagnostics).toEqual([]);
    // \normalsize is 10.95pt on 13.6pt in Beamer's 11pt class, \small 10pt on 12pt.
    const tex: readonly TexLine[] = [
      ["ecss1095", "F", 32.2786, 116.8435], ["ecss1095", "t", 32.2786, 130.4433], ["ecss1095", "l", 32.2786, 144.0431],
      ["ecss1000", "F", 174.5431, 118.0581], ["ecss1000", "t", 174.5431, 130.0579], ["ecss1000", "l", 174.5431, 142.0577],
    ];
    // The nodes' inner sep is .3333em of ecss1095, whose em (quad) is
    // .99361 of its size; they agree to the PDF's precision (1e-3bp).
    expectLines(starts, tex, { x: 1e-3, y: 1e-3 });
    for (const font of ["ecss1095", "ecss1000"]) {
      const ys = starts.filter(start => start?.fontName === font).map(start => start?.y ?? 0).sort((a, b) => a - b);
      const skip = font === "ecss1095" ? 13.6 : 12;
      expect(ys[1] - ys[0]).toBeCloseTo(skip, 4);
      expect(ys[2] - ys[1]).toBeCloseTo(skip, 4);
    }
  });
});
