import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildNativeBeamerPageTrace } from "../scripts/lib/beamer-frame-compare.mjs";
import { prepareBeamerDocument } from "../packages/core/src/beamer/index.js";
import { projectBeamerPreformatted } from "../packages/core/src/beamer/preformatted.js";
import type { Diagnostic } from "../packages/core/src/diagnostics/types.js";
import { createIdentityMappedText } from "../packages/core/src/text/source-map.js";
import { loadAllEncodedTexFonts } from "../packages/core/src/text/tex/fonts/encoded-fonts.js";
import { loadAllTexGlyphOutlines, withTexGlyphOutlines } from "../packages/core/src/text/tex/fonts/glyph-outlines.js";
import { setTexFontFileSource } from "../packages/core/src/text/tex/fonts/tex-files/source.js";
import { computerModernTexMetricProvider } from "../packages/core/src/text/tex/index.js";

// verbatim, verbatim*, \verb, \verb* and Beamer's semiverbatim, as pdfLaTeX
// sets them (TeX Live 2023, latex + dvitype): each glyph as
// "font:code@x,y" in pt from the page's top left, the code as the native
// trace names a T1 slot (its first Unicode code: ␣ for slot 32, U+2012
// for the en-dash ligature in slot 21).
const T = "\t";
const FRAMES = [
  // Each line a paragraph, every character printed (a tab is one space),
  // \@noligs, blank lines kept, \verbatim@font, trivlist spacing.
  String.raw`\begin{frame}[fragile,t]
Before.
\begin{verbatim}
a\b{c}#$%&_^~ x
${T}tab  two
''--<<>>,,` + "`?`!`" + String.raw`

  indented
\end{verbatim}
After.
\end{frame}`,
  // Visible spaces (slot 32); TeX drops the spaces that end a line, and an
  // indented \end{verbatim} is one more (blank) line.
  String.raw`\begin{frame}[fragile,t]
\begin{verbatim*}
a b${T}c
\end{verbatim*}
\begin{verbatim}
x
  \end{verbatim}
After.
\end{frame}`,
  // \verb keeps spaces and drops ligatures; \normalfont resets the series.
  String.raw`\begin{frame}[fragile,t]
Text \verb|a  b--c'| and \verb*+x y+, {\bfseries bold \verb|v| it}

{\small more \verb!<<a>>! end.\par}
\end{frame}`,
  // semiverbatim: commands and groups work, \\ \{ \} print characters, the
  // font's ligatures stay (ectt's -- and <<), spaces and lines are kept.
  String.raw`\begin{frame}[fragile,t]
\begin{semiverbatim}
x = \alert{'a'};  y-- <<>>
z \\ \{ \} %$#&_^~ ` + "`,' !`" + String.raw`
\end{semiverbatim}
\end{frame}`,
  // An item's closing trivlist and the next \item: the larger of topsep
  // and itemsep; the verbatim font ends with the environment.
  String.raw`\begin{frame}[fragile,t]
\begin{itemize}
\item Item
\begin{verbatim}
code line
\end{verbatim}
\item Next
\end{itemize}
\end{frame}`,
  // Not fragile: the body was read as an argument, so semiverbatim is one
  // paragraph, and \\ and \{ (\char`\x) take the space after them.
  String.raw`\begin{frame}[t]
\begin{semiverbatim}
x  \\ y \{ z
w
\end{semiverbatim}
\end{frame}`,
  // A declaration in an environment nested in an item ends with it.
  String.raw`\begin{frame}[t]
\begin{itemize}
\item Item
\begin{flushleft}\ttfamily
code line
\end{flushleft}
More
\item Next
\end{itemize}
\end{frame}`,
  // alltt: a tab is one space, an indented \end a blank line.
  String.raw`\begin{frame}[fragile,t]
\begin{alltt}
${T}t  \textbf{b}
  \end{alltt}
\begin{alltt}
a  b
c--d
\end{alltt}
\end{frame}`,
  // alltt outside a fragile frame: one paragraph, ligatures kept.
  String.raw`\begin{frame}[t]
\begin{alltt}
a  b \textbf{c}
d--e
\end{alltt}
\end{frame}`,
  // \verb's braces, % and \end{frame} are characters, not structure.
  String.raw`\begin{frame}[fragile,t]
Rate \verb|100%| and \verb|{| here.
\begin{itemize}
\item One \verb|}| two
\end{itemize}
After \verb|\end{frame}| x.
\end{frame}`,
];
const DECK = String.raw`\documentclass{beamer}
\usepackage[T1]{fontenc}
\usepackage{alltt}
\begin{document}
${FRAMES.join("\n")}
\end{document}`;
const PDFLATEX = [
  // page 1
  "ecss1095:66@28.453,19.29 ecss1095:101@35.686,19.29 ecss1095:102@40.522,19.29 ecss1095:111@43.846,19.29 ecss1095:114@48.984,19.29 ecss1095:101@52.686,19.29 ecss1095:46@57.522,19.29 ectt1095:97@28.453,41.89 ectt1095:92@34.111,41.89 ectt1095:98@39.769,41.89 ectt1095:123@45.428,41.89 ectt1095:99@51.086,41.89 ectt1095:125@56.745,41.89 ectt1095:35@62.403,41.89 ectt1095:36@68.061,41.89 ectt1095:37@73.72,41.89 ectt1095:38@79.378,41.89 ectt1095:95@85.036,41.89 ectt1095:94@90.695,41.89 ectt1095:126@96.353,41.89 ectt1095:120@107.67,41.89 ectt1095:116@34.111,55.49 ectt1095:97@39.769,55.49 ectt1095:98@45.428,55.49 ectt1095:116@62.403,55.49 ectt1095:119@68.061,55.49 ectt1095:111@73.72,55.49 ectt1095:39@28.453,69.09 ectt1095:39@34.111,69.09 ectt1095:45@39.769,69.09 ectt1095:45@45.428,69.09 ectt1095:60@51.086,69.09 ectt1095:60@56.745,69.09 ectt1095:62@62.403,69.09 ectt1095:62@68.061,69.09 ectt1095:44@73.72,69.09 ectt1095:44@79.378,69.09 ectt1095:96@85.036,69.09 ectt1095:63@90.695,69.09 ectt1095:96@96.353,69.09 ectt1095:33@102.012,69.09 ectt1095:96@107.67,69.09 ectt1095:105@39.769,96.291 ectt1095:110@45.428,96.291 ectt1095:100@51.086,96.291 ectt1095:101@56.745,96.291 ectt1095:110@62.403,96.291 ectt1095:116@68.061,96.291 ectt1095:101@73.72,96.291 ectt1095:100@79.378,96.291 ecss1095:65@28.453,118.891 ecss1095:102@35.666,118.891 ecss1095:116@38.991,118.891 ecss1095:101@42.92,118.891 ecss1095:114@47.755,118.891 ecss1095:46@51.458,118.891",
  // page 2
  "ectt1095:97@28.453,28.29 ectt1095:9251@34.111,28.29 ectt1095:98@39.769,28.29 ectt1095:9251@45.428,28.29 ectt1095:99@51.086,28.29 ectt1095:120@28.453,50.89 ecss1095:65@28.453,87.09 ecss1095:102@35.666,87.09 ecss1095:116@38.991,87.09 ecss1095:101@42.92,87.09 ecss1095:114@47.755,87.09 ecss1095:46@51.458,87.09",
  // page 3
  "ecss1095:84@28.453,19.29 ecss1095:101@34.975,19.29 ecss1095:120@39.811,19.29 ecss1095:116@44.797,19.29 ectt1095:97@52.353,19.29 ectt1095:98@69.328,19.29 ectt1095:45@74.986,19.29 ectt1095:45@80.645,19.29 ectt1095:99@86.303,19.29 ectt1095:39@91.961,19.29 ecss1095:97@101.246,19.29 ecss1095:110@106.46,19.29 ecss1095:100@112.051,19.29 ectt1095:120@121.269,19.29 ectt1095:9251@126.927,19.29 ectt1095:121@132.585,19.29 ecss1095:44@138.244,19.29 ecsx1095:98@144.892,19.29 ecsx1095:111@151.414,19.29 ecsx1095:108@157.445,19.29 ecsx1095:100@160.282,19.29 ectt1095:118@170.489,19.29 ecsx1095:105@180.168,19.29 ecsx1095:116@183.004,19.29 ecss1000:109@28.453,31.29 ecss1000:111@36.395,31.29 ecss1000:114@41.116,31.29 ecss1000:101@44.532,31.29 ectt1000:60@52.308,31.29 ectt1000:60@57.557,31.29 ectt1000:97@62.805,31.29 ectt1000:62@68.054,31.29 ectt1000:62@73.303,31.29 ecss1000:101@81.884,31.29 ecss1000:110@86.328,31.29 ecss1000:100@91.493,31.29 ecss1000:46@96.658,31.29",
  // page 4
  "ectt1095:120@28.453,28.29 ectt1095:61@39.769,28.29 ectt1095:39@51.086,28.29 ectt1095:97@56.745,28.29 ectt1095:39@62.403,28.29 ectt1095:59@68.061,28.29 ectt1095:121@85.036,28.29 ectt1095:8210@90.695,28.29 ectt1095:171@102.012,28.29 ectt1095:187@107.67,28.29 ectt1095:122@28.453,41.89 ectt1095:92@39.769,41.89 ectt1095:123@51.086,41.89 ectt1095:125@62.403,41.89 ectt1095:37@73.72,41.89 ectt1095:36@79.378,41.89 ectt1095:35@85.036,41.89 ectt1095:38@90.695,41.89 ectt1095:95@96.353,41.89 ectt1095:94@102.012,41.89 ectt1095:126@107.67,41.89 ectt1095:96@118.987,41.89 ectt1095:44@124.645,41.89 ectt1095:39@130.303,41.89 ectt1095:161@141.62,41.89",
  // page 5
  "msam10:73@36.361,21.04 ecss1095:73@50.353,22.29 ecss1095:116@53.335,22.29 ecss1095:101@57.264,22.29 ecss1095:109@62.1,22.29 ectt1095:99@50.353,38.89 ectt1095:111@56.011,38.89 ectt1095:100@61.67,38.89 ectt1095:101@67.328,38.89 ectt1095:108@78.645,38.89 ectt1095:105@84.303,38.89 ectt1095:110@89.961,38.89 ectt1095:101@95.62,38.89 msam10:73@36.361,54.24 ecss1095:78@50.353,55.49 ecss1095:101@57.995,55.49 ecss1095:120@62.831,55.49 ecss1095:116@67.817,55.49",
  // page 6
  "ectt1095:120@28.453,28.29 ectt1095:92@39.769,28.29 ectt1095:121@45.428,28.29 ectt1095:123@56.745,28.29 ectt1095:122@62.403,28.29 ectt1095:119@73.72,28.29",
  // page 7
  "msam10:73@36.361,21.04 ecss1095:73@50.353,22.29 ecss1095:116@53.335,22.29 ecss1095:101@57.264,22.29 ecss1095:109@62.1,22.29 ectt1095:99@50.353,38.89 ectt1095:111@56.011,38.89 ectt1095:100@61.67,38.89 ectt1095:101@67.328,38.89 ectt1095:108@78.645,38.89 ectt1095:105@84.303,38.89 ectt1095:110@89.961,38.89 ectt1095:101@95.62,38.89 ecss1095:77@50.353,55.49 ecss1095:111@59.809,55.49 ecss1095:114@64.946,55.49 ecss1095:101@68.649,55.49 msam10:73@36.361,70.84 ecss1095:78@50.353,72.09 ecss1095:101@57.995,72.09 ecss1095:120@62.831,72.09 ecss1095:116@67.817,72.09",
  // page 8
  "ectt1095:116@34.111,28.29 ectt1095:98@51.086,28.29 ectt1095:97@28.453,64.49 ectt1095:98@45.428,64.49 ectt1095:99@28.453,78.09 ectt1095:45@34.111,78.09 ectt1095:45@39.769,78.09 ectt1095:100@45.428,78.09",
  // page 9
  "ectt1095:97@28.453,28.29 ectt1095:98@39.769,28.29 ectt1095:99@51.086,28.29 ectt1095:100@62.403,28.29 ectt1095:8210@68.061,28.29 ectt1095:101@73.72,28.29",
  // page 10
  "ecss1095:82@28.453,19.29 ecss1095:97@35.472,19.29 ecss1095:116@40.685,19.29 ecss1095:101@44.614,19.29 ectt1095:49@53.076,19.29 ectt1095:48@58.735,19.29 ectt1095:48@64.393,19.29 ectt1095:37@70.051,19.29 ecss1095:97@79.336,19.29 ecss1095:110@84.55,19.29 ecss1095:100@90.141,19.29 ectt1095:123@99.359,19.29 ecss1095:104@108.644,19.29 ecss1095:101@114.235,19.29 ecss1095:114@119.07,19.29 ecss1095:101@122.772,19.29 ecss1095:46@127.608,19.29 msam10:73@36.361,34.64 ecss1095:79@50.353,35.89 ecss1095:110@58.386,35.89 ecss1095:101@63.977,35.89 ectt1095:125@72.44,35.89 ecss1095:116@81.725,35.89 ecss1095:119@85.351,35.89 ecss1095:111@92.453,35.89 ecss1095:65@28.453,52.49 ecss1095:102@35.666,52.49 ecss1095:116@38.991,52.49 ecss1095:101@42.92,52.49 ecss1095:114@47.755,52.49 ectt1095:92@55.084,52.49 ectt1095:101@60.743,52.49 ectt1095:110@66.401,52.49 ectt1095:100@72.059,52.49 ectt1095:123@77.718,52.49 ectt1095:102@83.376,52.49 ectt1095:114@89.034,52.49 ectt1095:97@94.693,52.49 ectt1095:109@100.351,52.49 ectt1095:101@106.01,52.49 ectt1095:125@111.668,52.49 ecss1095:120@120.953,52.49 ecss1095:46@125.94,52.49",
];

const parse = (line: string) => line.split(" ").map(entry => {
  const [font = "", rest = ""] = entry.split(":");
  const [code = "", at = ""] = rest.split("@");
  const [x = "", y = ""] = at.split(",");
  return { font, code: Number(code), x: Number(x), y: Number(y) };
});
const byLine = (left: { x: number; y: number }, right: { x: number; y: number }) => Math.abs(left.y - right.y) > .5 ? left.y - right.y : left.x - right.x;

describe("verbatim material in a Beamer deck", () => {
  beforeAll(async () => {
    await loadAllEncodedTexFonts();
    await loadAllTexGlyphOutlines();
  });

  it.each(PDFLATEX.map((expected, frameIndex) => ({ frameIndex, expected })))("sets frame $frameIndex where pdfLaTeX does", async ({ frameIndex, expected }) => {
    const render = await prepareBeamerDocument(DECK).renderFrame({ frameIndex });
    expect(render.diagnostics).toEqual([]);
    const glyphs = buildNativeBeamerPageTrace(render, computerModernTexMetricProvider).lines
      .flatMap(line => line.glyphs).sort(byLine);
    const tex = parse(expected).sort(byLine);
    expect(glyphs.map(glyph => `${glyph.fontName}:${glyph.code}`)).toEqual(tex.map(glyph => `${glyph.font}:${glyph.code}`));
    glyphs.forEach((glyph, index) => {
      expect(Math.abs(glyph.x - (tex[index]?.x ?? 0))).toBeLessThan(2e-3);
      expect(Math.abs(glyph.y - (tex[index]?.y ?? 0))).toBeLessThan(2e-3);
    });
  });

  it("takes the visible space of Latin Modern's typewriter text from cmtt, as LaTeX does", async () => {
    const source = String.raw`\documentclass{beamer}
\begin{document}
\begin{frame}[fragile,t]
Text \verb*|a b| end.
\begin{verbatim*}
x y
\end{verbatim*}
\end{frame}
\end{document}`;
    const render = await prepareBeamerDocument(source).renderFrame({ frameIndex: 0 });
    expect(render.diagnostics).toEqual([]);
    const spaces = buildNativeBeamerPageTrace(render, computerModernTexMetricProvider).lines
      .flatMap(line => line.glyphs)
      .filter(glyph => glyph.fontName === "cmtt10");
    // pdfLaTeX: cmtt10's slot 32 at (58.261, 19.29) and (34.201, 41.89); the
    // preview sets the text around it in Latin Modern, whose widths differ by
    // a few thousandths of a point from Computer Modern's.
    expect(spaces.map(glyph => glyph.code)).toEqual([32, 32]);
    expect(Math.abs(spaces[0].x - 58.261)).toBeLessThan(5e-3);
    expect(Math.abs(spaces[0].y - 19.29)).toBeLessThan(2e-3);
    expect(Math.abs(spaces[1].x - 34.201)).toBeLessThan(5e-3);
    expect(Math.abs(spaces[1].y - 41.89)).toBeLessThan(2e-3);
  });
});

// Fonts read from the TeX installation: courier's OT1 face has the visible
// space in its slot 32 too.
function texFile(file: string): Uint8Array | null {
  try {
    const path = execFileSync("kpsewhich", [file], { encoding: "utf8" }).trim();
    return path ? readFileSync(path) : null;
  } catch {
    return null;
  }
}
const haveCourier = ["pcrr7t.tfm", "ptmr7t.tfm", "phvr7t.tfm", "pdftex.map"].every(file => texFile(file) !== null);

describe.skipIf(!haveCourier)("verbatim material in a font package's typewriter face", () => {
  beforeAll(async () => {
    setTexFontFileSource({ read: (file: string) => Promise.resolve(texFile(file)) });
    await loadAllTexGlyphOutlines();
  });
  afterAll(() => setTexFontFileSource(null));

  it("sets \\verb* and verbatim* in pcrr7t's slot 32", async () => {
    const source = String.raw`\documentclass{beamer}
\usepackage{times}
\begin{document}
\begin{frame}[fragile,t]
Text \verb*|a b| \verb|'` + "`" + String.raw`--<<|
\begin{verbatim*}
x y
\end{verbatim*}
\end{frame}
\end{document}`;
    const render = await withTexGlyphOutlines(() => prepareBeamerDocument(source).renderFrame({ frameIndex: 0 }));
    expect(render.diagnostics).toEqual([]);
    const glyphs = buildNativeBeamerPageTrace(render, computerModernTexMetricProvider).lines
      .flatMap(line => line.glyphs)
      .filter(glyph => glyph.fontName === "pcrr7t");
    // pdfLaTeX: pcrr7t's slots (the trace names slot 32 by ␣).
    const tex = [[97, 51.152, 19.29], [0x2423, 57.722, 19.29], [98, 64.292, 19.29], [39, 73.906, 19.29], [96, 80.476, 19.29],
      [45, 87.046, 19.29], [45, 93.616, 19.29], [60, 100.186, 19.29], [60, 106.756, 19.29],
      [120, 28.453, 41.89], [0x2423, 35.023, 41.89], [121, 41.593, 41.89]];
    expect(glyphs.map(glyph => glyph.code)).toEqual(tex.map(([code]) => code));
    glyphs.forEach((glyph, index) => {
      expect(Math.abs(glyph.x - (tex[index]?.[1] ?? 0))).toBeLessThan(2e-3);
      expect(Math.abs(glyph.y - (tex[index]?.[2] ?? 0))).toBeLessThan(2e-3);
    });
  });

  it("prints ASCII from an OT1 typewriter face's own slots", async () => {
    // pdfLaTeX: \verb+%$#&_^~\{}"<>|+ in ot1-zi4r-0, slot for slot (where
    // OT1's roman table names “ in 92 and – in 123), 5.475pt apart.
    if (texFile("ot1-zi4r-0.tfm") === null) return;
    const source = String.raw`\documentclass{beamer}
\usepackage{inconsolata}
\begin{document}
\begin{frame}[fragile,t]
\verb+%$#&_^~\{}"<>|+
\end{frame}
\end{document}`;
    const render = await withTexGlyphOutlines(() => prepareBeamerDocument(source).renderFrame({ frameIndex: 0 }));
    expect(render.diagnostics).toEqual([]);
    const glyphs = buildNativeBeamerPageTrace(render, computerModernTexMetricProvider).lines
      .flatMap(line => line.glyphs);
    expect(glyphs.map(glyph => `${glyph.fontName}:${glyph.code}`))
      .toEqual([37, 36, 35, 38, 95, 94, 126, 92, 123, 125, 34, 60, 62, 124].map(code => `ot1-zi4r-0:${code}`));
    glyphs.forEach((glyph, index) => {
      expect(Math.abs(glyph.x - (28.453 + 5.475 * index))).toBeLessThan(2e-3);
      expect(Math.abs(glyph.y - 19.29)).toBeLessThan(2e-3);
    });
  });
});

describe("overlays in semiverbatim", () => {
  beforeAll(async () => {
    await loadAllEncodedTexFonts();
    await loadAllTexGlyphOutlines();
  });

  // pdfLaTeX: three pages; \alert<2> colors y on the second, \only<3> sets
  // its line on the third and leaves it empty before.
  it("runs the overlay specifications of the commands inside", async () => {
    const source = String.raw`\documentclass{beamer}
\usepackage[T1]{fontenc}
\begin{document}
\begin{frame}[fragile,t]
\begin{semiverbatim}
x = \alert<2>{y};
\only<3>{z = 1;}
w
\end{semiverbatim}
\end{frame}
\end{document}`;
    const deck = prepareBeamerDocument(source);
    const first = "ectt1095:120@28.453,28.29 ectt1095:61@39.769,28.29 ectt1095:121@51.086,28.29 ectt1095:59@56.745,28.29";
    const pages = [
      `${first} ectt1095:119@28.453,55.49`,
      `${first} ectt1095:119@28.453,55.49`,
      `${first} ectt1095:122@28.453,41.89 ectt1095:61@39.769,41.89 ectt1095:49@51.086,41.89 ectt1095:59@56.745,41.89 ectt1095:119@28.453,55.49`,
    ];
    for (const [index, expected] of pages.entries()) {
      const render = await deck.renderFrame({ frameIndex: 0, step: index + 1 });
      expect(render.layout.stepCount).toBe(3);
      expect(render.diagnostics).toEqual([]);
      const glyphs = buildNativeBeamerPageTrace(render, computerModernTexMetricProvider).lines
        .flatMap(line => line.glyphs).sort(byLine);
      const tex = parse(expected).sort(byLine);
      expect(glyphs.map(glyph => `${glyph.fontName}:${glyph.code}`)).toEqual(tex.map(glyph => `${glyph.font}:${glyph.code}`));
      glyphs.forEach((glyph, at) => {
        expect(Math.abs(glyph.x - (tex[at]?.x ?? 0))).toBeLessThan(2e-3);
        expect(Math.abs(glyph.y - (tex[at]?.y ?? 0))).toBeLessThan(2e-3);
      });
      // The alert color only on the second page.
      expect(render.svg.svg.includes("#ff0000")).toBe(index === 1);
    }
  });
});

const PREAMBLE = [
  // page 1
  "ecss1095:65@28.453,19.29 ecss1095:46@35.666,19.29 ecss1095:66@42.315,19.29 ecss1095:63@49.549,19.29 ecss1095:67@58.313,19.29 ecss1095:58@65.265,19.29 ecss1095:68@71.913,19.29 ecss1095:59@79.751,19.29 ecss1095:69@86.4,19.29 ecss1095:44@92.903,19.29 ecss1095:70@99.552,19.29 ecss1095:97@109.379,19.29 ecss1095:46@114.592,19.29 ecss1095:98@122.45,19.29 ecss1095:63@128.041,19.29 ecss1095:99@138.014,19.29 ecss1095:58@142.85,19.29 ecss1095:100@150.708,19.29 ecss1095:59@156.299,19.29 ecss1095:101@162.948,19.29 ecss1095:44@167.783,19.29 ecss1095:102@174.432,19.29 ecss1095:97@181.383,19.29 ecss1095:46@186.596,19.29 ecss1095:98@193.245,19.29 ecss1095:97@28.453,32.89 ecss1095:46@33.666,32.89 ecss1095:98@41.524,32.89 ecss1095:99@50.742,32.89 ecss1095:46@55.577,32.89 ecss1095:100@62.226,32.89 ecss1095:101@71.444,32.89 ecss1095:46@76.279,32.89 ecss1095:102@84.137,32.89",
  // page 2
  "ectt1095:120@28.453,28.29 ectt1095:46@34.111,28.29 ectt1095:121@45.428,28.29 ectt1095:122@56.745,28.29 ectt1095:92@62.403,28.29 ectt1095:119@68.061,28.29 ectt1095:118@79.378,28.29 ecss1095:84@28.453,50.89 ecss1095:97@34.975,50.89 ecss1095:105@40.188,50.89 ecss1095:108@42.757,50.89 ecss1095:46@45.326,50.89 ecss1095:101@51.975,50.89 ecss1095:110@56.81,50.89 ecss1095:100@62.402,50.89",
];
const IN_FRAME =
  "ecss1095:65@28.453,19.29 ecss1095:46@35.666,19.29 ecss1095:66@42.315,19.29 ecss1095:63@49.549,19.29 ecss1095:67@58.313,19.29 ecss1095:58@65.265,19.29 ecss1095:68@71.913,19.29 ecss1095:46@79.751,19.29 ecss1095:69@86.4,19.29 ecss1095:44@92.903,19.29 ecss1095:70@99.552,19.29 ecss1095:97@109.379,19.29 ecss1095:46@114.592,19.29 ecss1095:98@122.45,19.29 ecss1095:63@128.041,19.29 ecss1095:99@138.014,19.29 ecss1095:58@142.85,19.29 ecss1095:100@150.708,19.29 ecss1095:59@156.299,19.29 ecss1095:101@162.948,19.29 ecss1095:44@167.783,19.29 ecss1095:102@174.432,19.29 ecss1095:97@181.383,19.29 ecss1095:46@186.596,19.29 ecss1095:98@193.245,19.29 ecss1095:97@28.453,32.89 ecss1095:46@33.666,32.89 ecss1095:98@41.524,32.89 ecss1095:99@50.742,32.89 ecss1095:46@55.577,32.89 ecss1095:100@62.226,32.89 ecss1095:101@71.444,32.89 ecss1095:46@76.279,32.89 ecss1095:102@84.137,32.89";

const JUSTIFIED =
  "ecsi1095:73@66.673,17.682 ecsi1095:110@69.655,17.682 ecsi1095:99@75.246,17.682 ecsi1095:111@80.082,17.682 ecsi1095:109@85.522,17.682 ecsi1095:112@94.135,17.682 ecsi1095:114@99.424,17.682 ecsi1095:101@103.126,17.682 ecsi1095:104@107.962,17.682 ecsi1095:101@113.553,17.682 ecsi1095:110@118.388,17.682 ecsi1095:115@123.979,17.682 ecsi1095:105@128.15,17.682 ecsi1095:98@130.719,17.682 ecsi1095:105@136.31,17.682 ecsi1095:108@138.879,17.682 ecsi1095:105@141.448,17.682 ecsi1095:116@144.016,17.682 ecsi1095:121@147.643,17.682 ecsi1095:46@151.723,17.682 ecsi1095:67@170.99,17.682 ecsi1095:104@177.941,17.682 ecsi1095:97@183.532,17.682 ecsi1095:114@188.443,17.682 ecsi1095:97@192.145,17.682 ecsi1095:99@197.358,17.682 ecsi1095:116@202.194,17.682 ecsi1095:101@206.123,17.682 ecsi1095:114@210.958,17.682 ecsi1095:105@214.661,17.682 ecsi1095:115@217.229,17.682 ecsi1095:116@221.4,17.682 ecsi1095:105@225.329,17.682 ecsi1095:99@227.898,17.682 ecsi1095:97@232.733,17.682 ecsi1095:108@237.947,17.682 ecsi1095:108@240.515,17.682 ecsi1095:121@243.084,17.682 ecsi1095:63@248.071,17.682 ecsi1095:73@269.441,17.682 ecsi1095:110@272.423,17.682 ecsi1095:116@278.014,17.682 ecsi1095:101@281.943,17.682 ecsi1095:114@286.779,17.682 ecsi1095:100@290.481,17.682 ecsi1095:105@296.072,17.682 ecsi1095:115@298.641,17.682 ecsi1095:99@302.812,17.682 ecsi1095:105@307.647,17.682 ecsi1095:45@310.216,17.682 ecsi1095:112@50.353,31.282 ecsi1095:108@55.944,31.282 ecsi1095:105@58.513,31.282 ecsi1095:110@61.081,31.282 ecsi1095:97@66.672,31.282 ecsi1095:114@71.584,31.282 ecsi1095:121@75.286,31.282 ecsi1095:33@80.272,31.282 ecsi1095:82@88.876,31.282 ecsi1095:101@95.895,31.282 ecsi1095:115@100.73,31.282 ecsi1095:112@104.901,31.282 ecsi1095:111@110.794,31.282 ecsi1095:110@116.234,31.282 ecsi1095:115@121.825,31.282 ecsi1095:105@125.996,31.282 ecsi1095:98@128.565,31.282 ecsi1095:105@134.156,31.282 ecsi1095:108@136.725,31.282 ecsi1095:105@139.294,31.282 ecsi1095:116@141.862,31.282 ecsi1095:105@145.791,31.282 ecsi1095:101@148.36,31.282 ecsi1095:115@153.196,31.282 ecsi1095:58@157.366,31.282 ecsi1095:117@165.54,31.282 ecsi1095:110@171.131,31.282 ecsi1095:113@176.722,31.282 ecsi1095:117@182.313,31.282 ecsi1095:101@187.904,31.282 ecsi1095:115@192.739,31.282 ecsi1095:116@196.91,31.282 ecsi1095:105@200.839,31.282 ecsi1095:111@203.408,31.282 ecsi1095:110@208.848,31.282 ecsi1095:97@214.439,31.282 ecsi1095:98@219.652,31.282 ecsi1095:108@225.243,31.282 ecsi1095:121@227.812,31.282 ecsi1095:59@232.798,31.282 ecsi1095:105@240.97,31.282 ecsi1095:110@243.539,31.282 ecsi1095:116@249.13,31.282 ecsi1095:101@253.059,31.282 ecsi1095:114@257.894,31.282 ecsi1095:110@261.596,31.282 ecsi1095:97@267.188,31.282 ecsi1095:116@272.401,31.282 ecsi1095:105@276.33,31.282 ecsi1095:111@278.898,31.282 ecsi1095:110@284.338,31.282 ecsi1095:97@289.93,31.282 ecsi1095:108@295.143,31.282 ecsi1095:105@297.712,31.282 ecsi1095:122@300.28,31.282 ecsi1095:97@305.003,31.282 ecsi1095:45@310.216,31.282 ecsi1095:116@50.353,44.882 ecsi1095:105@54.282,44.882 ecsi1095:111@56.85,44.882 ecsi1095:110@62.29,44.882 ecsi1095:44@67.882,44.882 ecsi1095:111@74.53,44.882 ecsi1095:118@79.97,44.882 ecsi1095:101@84.957,44.882 ecsi1095:114@89.793,44.882 ecsi1095:119@93.495,44.882 ecsi1095:104@100.899,44.882 ecsi1095:101@106.49,44.882 ecsi1095:108@111.326,44.882 ecsi1095:109@113.894,44.882 ecsi1095:105@122.508,44.882 ecsi1095:110@125.077,44.882 ecsi1095:103@130.668,44.882 ecsi1095:108@136.108,44.882 ecsi1095:121@138.676,44.882 ecsi1095:46@142.756,44.882";
describe("\\frenchspacing and \\nonfrenchspacing", () => {
  beforeAll(async () => {
    await loadAllEncodedTexFonts();
    await loadAllTexGlyphOutlines();
  });
  const body = (preamble: string, first: string) => String.raw`\documentclass{beamer}
\usepackage[T1]{fontenc}
${preamble}
\begin{document}
\begin{frame}[t]
${first}
{\nonfrenchspacing a. b? c: d; e, f} a. b

\nonfrenchspacing a. b {\frenchspacing c. d} e. f
\end{frame}
\begin{frame}[t]
\begin{semiverbatim}
x. y  z\\ w
v
\end{semiverbatim}
Tail. end
\end{frame}
\end{document}`;
  // pdfLaTeX: \sfcode assignments are local to their group, a preamble's
  // hold for the document; semiverbatim outside a fragile frame is one
  // paragraph set with \frenchspacing, and \\ takes the space after it.
  it.each([
    { preamble: String.raw`\frenchspacing`, first: "A. B? C: D; E, F", frameIndex: 0, expected: PREAMBLE[0] },
    { preamble: String.raw`\frenchspacing`, first: "A. B? C: D; E, F", frameIndex: 1, expected: PREAMBLE[1] },
    { preamble: "", first: String.raw`A. B? \frenchspacing C: D. E, F`, frameIndex: 0, expected: IN_FRAME },
  ])("sets frame $frameIndex with $preamble $first as pdfLaTeX does", async ({ preamble, first, frameIndex, expected }) => {
    const render = await prepareBeamerDocument(body(preamble, first)).renderFrame({ frameIndex });
    expect(render.diagnostics).toEqual([]);
    const glyphs = buildNativeBeamerPageTrace(render, computerModernTexMetricProvider).lines.flatMap(line => line.glyphs).sort(byLine);
    const tex = parse(expected ?? "").sort(byLine);
    expect(glyphs.map(glyph => `${glyph.fontName}:${glyph.code}`)).toEqual(tex.map(glyph => `${glyph.font}:${glyph.code}`));
    glyphs.forEach((glyph, index) => {
      expect(Math.abs(glyph.x - (tex[index]?.x ?? 0))).toBeLessThan(2e-3);
      expect(Math.abs(glyph.y - (tex[index]?.y ?? 0))).toBeLessThan(2e-3);
    });
  });

  // Beamer loads amsmath, whose amsgen.sty redefines \frenchspacing with
  // babel's codes (1006 to 1001, \show\frenchspacing), not the kernel's
  // 1000: in justified text (quotation) a space after punctuation then
  // stretches a little more. pdfLaTeX, the same from the preamble or the frame.
  it.each([
    { preamble: String.raw`\frenchspacing`, frame: "" },
    { preamble: "", frame: String.raw`\frenchspacing` },
  ])("stretches justified text as amsgen.sty's \\frenchspacing does ($preamble$frame)", async ({ preamble, frame }) => {
    const source = String.raw`\documentclass{beamer}
\usepackage[T1]{fontenc}
${preamble}
\begin{document}
\begin{frame}[t]
${frame}
\begin{quotation}
Incomprehensibility. Characteristically? Interdisciplinary! Responsibilities: unquestionably; internationalization, overwhelmingly.
\end{quotation}
\end{frame}
\end{document}`;
    const render = await prepareBeamerDocument(source).renderFrame({ frameIndex: 0 });
    expect(render.diagnostics).toEqual([]);
    const glyphs = buildNativeBeamerPageTrace(render, computerModernTexMetricProvider).lines.flatMap(line => line.glyphs).sort(byLine);
    const tex = parse(JUSTIFIED).sort(byLine);
    expect(glyphs.map(glyph => `${glyph.fontName}:${glyph.code}`)).toEqual(tex.map(glyph => `${glyph.font}:${glyph.code}`));
    glyphs.forEach((glyph, index) => {
      expect(Math.abs(glyph.x - (tex[index]?.x ?? 0))).toBeLessThan(2e-3);
      expect(Math.abs(glyph.y - (tex[index]?.y ?? 0))).toBeLessThan(2e-3);
    });
  });
});

describe("verbatim material outside a fragile frame", () => {
  const frame = (options: string, body: string) => String.raw`\documentclass{beamer}
\begin{document}
\begin{frame}${options}
${body}
\end{frame}
\end{document}`;
  const project = (source: string) => {
    const from = source.indexOf(String.raw`\begin{frame}`), to = source.indexOf(String.raw`\end{frame}`);
    const diagnostics: Diagnostic[] = [];
    const text = projectBeamerPreformatted(createIdentityMappedText(source.slice(from, to), from), source, diagnostics).text;
    return { text, codes: diagnostics.map(diagnostic => diagnostic.code) };
  };

  // pdfLaTeX: "\verb illegal in argument", and for verbatim "File ended
  // while scanning use of \@xverbatim" (no pages).
  it("reports \\verb and verbatim with an error, and shows what a fragile frame sets", async () => {
    const verb = await prepareBeamerDocument(frame("", String.raw`Text \verb|a{b| more.`)).renderFrame({ frameIndex: 0 });
    expect(verb.diagnostics).toEqual([expect.objectContaining({ severity: "error", code: "beamer-verbatim-needs-fragile" })]);
    const verbatim = await prepareBeamerDocument(frame("[t]", String.raw`\begin{verbatim}
x
\end{verbatim}`)).renderFrame({ frameIndex: 0 });
    expect(verbatim.diagnostics).toEqual([expect.objectContaining({ severity: "error", code: "beamer-verbatim-needs-fragile" })]);
    expect(verbatim.layout.items.some(item => item.kind === "unsupported")).toBe(false);
  });

  // pdfLaTeX (latex, the log's errors between \message markers): \verb in an
  // argument fails, "\verb illegal in argument" where the command sets the
  // argument in a group, "\verb ended by end of line" where it does not
  // (\only, a one-parameter macro); a group, \hbox's box, math and plain
  // brackets are not arguments.
  it("reports \\verb in a command's or an environment's argument", async () => {
    const source = String.raw`\documentclass{beamer}
\begin{document}
\begin{frame}[fragile]{Title}
A \textbf{\verb|a|} x

B {\bfseries \verb|b|} x

C \textcolor{red}{\verb|c|} x

D \color{red}{\verb|d|} x

E \only<1>{\verb|e|} x

F \mbox{\verb|f|} x

G \hbox{\verb|g|} x

H \footnote{\verb|h|} x

I \newcommand{\unknownmacro}[1]{#1}\unknownmacro{\verb|i|} x

J $\verb|j|$ x

K [\verb|k|] x
\begin{itemize}
\item[\verb|l|] L
\end{itemize}
\begin{block}{\verb|m|}
M
\end{block}
\begin{block}{Title}
N {\verb|n|}
\end{block}
O \alert % comment
  {\verb|o|} x
\end{frame}
\begin{frame}[fragile]
\frametitle{\verb|p|}
P
\end{frame}
\end{document}`;
    const deck = prepareBeamerDocument(source);
    const reported = new Set<string>();
    for (const frameIndex of [0, 1]) {
      const render = await deck.renderFrame({ frameIndex });
      expect(render.diagnostics.every(diagnostic => diagnostic.code === "beamer-verb-in-argument")).toBe(true);
      expect(new Set(render.diagnostics.map(diagnostic => diagnostic.span.from)).size).toBe(render.diagnostics.length);
      for (const diagnostic of render.diagnostics) reported.add(/\|(\w)\|/u.exec(source.slice(diagnostic.span.from, diagnostic.span.to))?.[1] ?? "");
    }
    expect([...reported].sort()).toEqual(["a", "c", "e", "f", "h", "i", "l", "m", "o", "p"]);
  });

  // pdfLaTeX (latex, the log's errors between \message markers): a macro
  // reads as many arguments as its definition takes, \newcommand's, \def's
  // or xparse's ("\verb ended by end of line" in the second); a group after
  // them is a group.
  it("takes a user macro's arguments from its definition", async () => {
    const source = String.raw`\documentclass{beamer}
\newcommand{\two}[2]{#1 #2}
\def\dtwo#1#2{#1 #2}
\NewDocumentCommand{\xtwo}{o m m}{#2 #3}
\newcommand{\opt}[2][d]{#1 #2}
\newcommand{\one}[1]{#1}
\begin{document}
\begin{frame}[fragile]
A \two{a}{\verb|a|} x

B \dtwo{b}{\verb|b|} x

C \xtwo[o]{c}{\verb|c|} x

D \opt{d}{\verb|d|} x

E \one{e}{\verb|e|} x

F \xtwo{f}{\verb|f|} x

\newcommand{\local}[3]{#1#2#3}
G \local{g}{g}{\verb|g|} x

H \renewcommand{\two}[1]{#1}\two{h}{\verb|h|} x
\end{frame}
\end{document}`;
    const render = await prepareBeamerDocument(source).renderFrame({ frameIndex: 0 });
    expect(render.diagnostics.every(diagnostic => diagnostic.code === "beamer-verb-in-argument")).toBe(true);
    expect(render.diagnostics.map(diagnostic => /\|(\w)\|/u.exec(source.slice(diagnostic.span.from, diagnostic.span.to))?.[1]).sort())
      .toEqual(["a", "b", "c", "f", "g"]);
  });

  it("follows beamerbaseframe.sty's fragile and containsverbatim keys", () => {
    const body = String.raw`\verb|x|`;
    expect(project(frame("[fragile]", body)).codes).toEqual([]);
    expect(project(frame("[fragile=singleslide]", body)).codes).toEqual([]);
    expect(project(frame("[containsverbatim]", body)).codes).toEqual([]);
    expect(project(frame("<2>[t,fragile]", body)).codes).toEqual([]);
    expect(project(frame("[fragile=false]", body)).codes).toEqual(["beamer-verbatim-needs-fragile"]);
    expect(project(frame("[fragile,fragile=false]", body)).codes).toEqual(["beamer-verbatim-needs-fragile"]);
    expect(project(frame("[t]", body)).codes).toEqual(["beamer-verbatim-needs-fragile"]);
  });

  it("reports a \\verb that its line ends", () => {
    expect(project(frame("[fragile]", String.raw`\verb|x
y|`)).codes).toEqual(["beamer-verb-unterminated"]);
  });

  it("prints semiverbatim's %, $ and # in a fragile frame and reads them as TeX otherwise", () => {
    const body = String.raw`\begin{semiverbatim}
a % b
\end{semiverbatim}`;
    expect(project(frame("[fragile]", body)).text).toContain(String.raw`\%`);
    expect(project(frame("", body)).text).not.toContain(String.raw`\%`);
  });
});
