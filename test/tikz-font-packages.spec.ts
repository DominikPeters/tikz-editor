import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildNativeBeamerPageTrace } from "../scripts/lib/beamer-frame-compare.mjs";
import { prepareBeamerDocument, scanBeamerDocument } from "../packages/core/src/beamer/index.js";
import { scanBeamerFontPackages } from "../packages/core/src/beamer/theme/fontenc.js";
import { renderTikzToSvgAsync } from "../packages/core/src/render/index.js";
import { loadAllTexGlyphOutlines, withTexGlyphOutlines } from "../packages/core/src/text/tex/fonts/glyph-outlines.js";
import { texFileFontFace, texFileFontSetup } from "../packages/core/src/text/tex/fonts/tex-file-faces.js";
import { setTexFontFileSource } from "../packages/core/src/text/tex/fonts/tex-files/source.js";
import { computerModernTexMetricProvider } from "../packages/core/src/text/tex/index.js";
import { tikzDocumentFonts } from "../packages/core/src/text/tikz-document-fonts.js";

// Node text in a TikZ document takes its fonts from the preamble (times,
// helvet, courier, newtxtext, mathptmx's and txfonts' text families,
// inconsolata, T1), and a picture in a Beamer frame takes the frame's. The
// expected values are pdfLaTeX's (TeX Live 2023): each line's glyphs' TFMs
// and x from its start (latex + dvitype), and the line's origin from the
// picture's first glyph (the PDF, through mutool).
function texFile(file: string): Uint8Array | null {
  try {
    const path = execFileSync("kpsewhich", [file], { encoding: "utf8" }).trim();
    return path ? readFileSync(path) : null;
  } catch {
    return null;
  }
}

const files = { read: (file: string) => Promise.resolve(texFile(file)) };
const haveFonts = ["ptmr7t.tfm", "phvr8t.vf", "pcrr7t.tfm", "t1xr.tfm", "t1-zi4r-4.tfm", "Inconsolata-zi4r.pfb", "pdftex.map"].every(file => texFile(file) !== null);

const NODES = String.raw`\begin{tikzpicture}
\node[draw] at (0,0) {Node AVATAR Wolf.};
\node[draw] at (3,-1) {\textbf{Bold} \textit{it} \texttt{tt x. y} \textsf{Sans}};
\node[draw, font=\small] at (0,-1.2) {Small \emph{emph} \textsl{slant}};
\node[draw, font=\sffamily\bfseries] at (3,-2) {Sans Bold};
\end{tikzpicture}`;

const document = (preamble: string, body = NODES) => String.raw`\documentclass{standalone}
${preamble}
\usepackage{tikz}
\begin{document}
${body}
\end{document}`;

const fonts = (preamble: string) => tikzDocumentFonts(document(preamble));

describe("a TikZ document's preamble fonts", () => {
  it("sets the families each font package names, in loading order", () => {
    expect(fonts(String.raw`\usepackage{times}`)?.packages?.setup).toMatchObject({ encoding: "OT1", families: { rm: "ptm", sf: "phv", tt: "pcr" } });
    expect(fonts(String.raw`\usepackage{mathptmx}\usepackage[scaled=.90]{helvet}\usepackage{courier}`)?.packages?.setup)
      .toMatchObject({ families: { rm: "ptm", sf: "phv", tt: "pcr" }, scales: { phv: ".90" } });
    expect(fonts(String.raw`\usepackage{txfonts}`)?.packages?.setup).toMatchObject({ families: { rm: "txr", sf: "txss", tt: "txtt" }, scales: { txss: "0.95" } });
    expect(fonts(String.raw`\usepackage[T1]{fontenc}
\usepackage[varqu,scaled=0.85]{inconsolata} % comment
`)?.packages?.setup).toMatchObject({ encoding: "T1", families: { tt: "zi4" }, scales: { zi4: "0.85" }, variants: { zi4: 4 } });
    expect(fonts(String.raw`\usepackage{newtxtext}`)?.packages?.setup).toMatchObject({ families: { rm: "ntxtlf", sf: "qhv", tt: "ntxtt" } });
    expect(fonts(String.raw`\usepackage{times}\usepackage{lmodern}`)).toBeNull();
    expect(fonts(String.raw`\usepackage[sfdefault]{times}\renewcommand*{\familydefault}{\sfdefault}`)?.familyDefault).toBe("sf");
  });

  it("selects T1's EC faces, unless lmodern makes them Latin Modern's", () => {
    expect(fonts(String.raw`\usepackage[T1]{fontenc}`)?.language.textEncoding?.encoding).toBe("T1");
    expect(fonts(String.raw`\usepackage[T1]{fontenc}\usepackage{lmodern}`)).toBeNull();
  });

  it("uses the faces only under pdfLaTeX, and leaves Beamer decks and bare pictures alone", () => {
    expect(fonts(String.raw`\usepackage{fontspec}\usepackage{times}`)).toBeNull();
    expect(fonts(String.raw`% !TEX program = lualatex
\usepackage{times}`)).toBeNull();
    expect(tikzDocumentFonts(String.raw`\documentclass{beamer}\usepackage{times}\begin{document}\end{document}`)).toBeNull();
    expect(tikzDocumentFonts(NODES)).toBeNull();
    expect(fonts(String.raw`% \usepackage{times}`)).toBeNull();
  });

  it("carries text and symbol-font packages in one object, the symbol fonts under every engine", () => {
    const both = fonts(String.raw`\usepackage{times,bbold}`);
    expect(both).toMatchObject({ packages: { setup: { families: { rm: "ptm" } } }, mathFontPackages: { bbold: true }, serifFamily: "normal" });
    expect(both?.mathFontPackageUses.map(use => use.name)).toEqual(["bbold"]);
    const lua = fonts(String.raw`\usepackage{fontspec}\usepackage{times}\usepackage[sans]{dsfont}`);
    expect(lua).toMatchObject({ packages: null, mathFontPackages: { dsfontSans: true } });
    expect(lua?.textFontProfile).toBeUndefined();
    expect(fonts(String.raw`\usepackage{times}`)?.key).not.toBe(both?.key);
  });

  it("names inconsolata's faces by its options and keeps the spacing its .fd file sets", () => {
    const setup = texFileFontSetup([{ name: "inconsolata", variant: 5 }], "T1");
    expect(setup && texFileFontFace(setup, "tt", "b", "it", 10)).toMatchObject({ tfm: "t1-zi4b-5", hyphenates: false,
      fontdimens: { stretch: 0.25, shrink: 0.167007, extraspace: 0 } });
  });

  it("is read in Beamer decks too", () => {
    const deck = String.raw`\documentclass{beamer}\usepackage{mathptmx}\usepackage{inconsolata}\begin{document}\begin{frame}x\end{frame}\end{document}`;
    expect(scanBeamerFontPackages(scanBeamerDocument(deck))?.setup.families).toEqual({ rm: "ptm", tt: "zi4" });
  });
});

describe("a TikZ document with font packages and no TeX installation to read", () => {
  it("keeps Latin Modern and says so at each package", async () => {
    const source = document(String.raw`\usepackage{times}
\usepackage[scaled]{helvet}`);
    const result = await renderTikzToSvgAsync(source);
    const unavailable = result.semantic.diagnostics.filter(diagnostic => diagnostic.code === "tex-font-unavailable");
    expect(unavailable.map(diagnostic => source.slice(diagnostic.span.from, diagnostic.span.to)))
      .toEqual([String.raw`\usepackage{times}`, String.raw`\usepackage[scaled]{helvet}`]);
    expect(unavailable[0]?.message).toBe("The fonts of the package 'times' are not available to this preview, which reads them from a TeX installation; the current fonts are used instead.");
    expect(new Set(svgGlyphs(svgMarkup(result)).map(glyph => glyph.font))).toContain("lmroman10-regular");
  });
});

/** The glyphs of a rendered picture's node text, in page order, at their positions in the SVG (pt). */
function svgGlyphs(svg: string): { font: string; code: number; x: number; y: number }[] {
  const glyphs: { font: string; code: number; x: number; y: number }[] = [];
  const stack: (readonly [number, number])[] = [];
  for (const match of svg.matchAll(/<(\/?)(svg|g|use)\b([^>]*?)(\/?)>/gu)) {
    const [, close, tag, attributes = "", selfClosing] = match;
    if (close) {
      stack.pop();
      continue;
    }
    const base = stack.at(-1) ?? [0, 0];
    const offset = tag === "svg"
      ? [Number(/\sx="([-\d.]+)"/u.exec(attributes)?.[1] ?? 0), Number(/\sy="([-\d.]+)"/u.exec(attributes)?.[1] ?? 0)]
      : (/transform="translate\(([-\d.]+)[ ,]+([-\d.]+)\)/u.exec(attributes)?.slice(1).map(Number) ?? [0, 0]);
    const here = [base[0] + (offset[0] ?? 0), base[1] + (offset[1] ?? 0)] as const;
    if (tag === "use") {
      const font = /data-tex-font="([^"]+)"/u.exec(attributes)?.[1];
      if (font) glyphs.push({ font: font.replace(/^tex:/u, ""), code: Number(/data-tex-glyph="(\d+)"/u.exec(attributes)?.[1]), x: here[0], y: here[1] });
    } else if (!selfClosing) stack.push(here);
  }
  return glyphs;
}

function svgMarkup(result: Awaited<ReturnType<typeof renderTikzToSvgAsync>>): string {
  return result.svg.svg;
}

type TexLine = readonly [readonly [number, number], string, string, readonly number[]];

/** Compares glyphs with pdfLaTeX's lines: their fonts ("font 4:font" from a glyph on), x within each line, and each line's origin. */
function expectTexLines(glyphs: readonly { font: string; x: number; y: number }[], lines: readonly TexLine[]): { dx: number; dy: number } {
  expect(glyphs).toHaveLength(lines.reduce((count, line) => count + line[1].length, 0));
  const first = glyphs[0] ?? { x: 0, y: 0 };
  let index = 0;
  let dx = 0;
  let dy = 0;
  for (const [[x0, y0], text, fontRuns, positions] of lines) {
    const start = glyphs[index] ?? first;
    dx = Math.max(dx, Math.abs(start.x - first.x - x0));
    dy = Math.max(dy, Math.abs(start.y - first.y - y0));
    const runs = fontRuns.split(" ").map(run => /^(?:(\d+):)?(.+)$/u.exec(run)).map(match => [Number(match?.[1] ?? 0), match?.[2] ?? ""] as const);
    for (let offset = 0; offset < text.length; offset++) {
      const glyph = glyphs[index + offset];
      const font = [...runs].reverse().find(([from]) => from <= offset)?.[1];
      expect(glyph?.font, `${text}[${offset}]`).toBe(font);
      dx = Math.max(dx, Math.abs((glyph?.x ?? 0) - start.x - (positions[offset] ?? 0)));
    }
    index += text.length;
  }
  // dvitype's positions to 1e-4pt, the PDF's to 1e-3bp.
  expect(dx).toBeLessThan(2e-3);
  expect(dy).toBeLessThan(2e-3);
  return { dx, dy };
}

describe.skipIf(!haveFonts)("node text in fonts read from a TeX installation", () => {
  beforeAll(async () => {
    setTexFontFileSource(files);
    await loadAllTexGlyphOutlines();
  });
  afterAll(() => setTexFontFileSource(null));

  it.each([
    { preamble: String.raw`\usepackage{mathptmx}\usepackage[scaled=.90]{helvet}\usepackage{courier}`, lines: [
      [[0, 0], "NodeAVATARWolf.", "ptmr7t", [0, 7.22, 12.22, 17.22, 24.1599, 30.0299, 35.8999, 42.0098, 47.1899, 54.4099, 63.5798, 72.2198, 77.2198, 79.9997, 83.3296]],
      [[77.393, 27.678], "Bolditttx.ySans", "ptmb7t 4:ptmri7t 6:pcrr7t 11:phvr7t", [0, 6.6699, 11.6699, 14.4498, 22.5098, 25.2896, 30.7495, 36.7495, 48.7495, 54.7495, 72.7494, 81.2494, 87.2523, 92.2562, 97.2602]],
      [[11.483, 32.942], "Smallemphslant", "ptmr7t 5:ptmri7t 9:ptmro7t", [0, 5.0039, 12.0058, 16.0018, 18.5037, 23.2556, 27.2515, 33.7495, 38.2495, 44.9995, 48.5004, 51.0023, 54.9983, 59.4983]],
      [[106.268, 56.804], "SansBold", "phvb7t", [0, 6.0029, 11.0068, 16.5057, 24.0115, 30.5095, 36.0084, 38.5103]],
    ] },
    // inconsolata's faces end in its options' number; its .fd sets no extra space after a period.
    { preamble: String.raw`\usepackage[T1]{fontenc}\usepackage{txfonts}\usepackage[varqu]{inconsolata}`, lines: [
      [[0, 0], "NodeAVATARWolf.", "t1xr", [0, 7.22, 12.22, 17.22, 24.16, 30.03, 35.9, 42.01, 47.19, 54.41, 63.58, 72.22, 77.22, 80, 83.33]],
      [[83.323, 27.677], "Bolditttx.ySans", "t1xb 4:t1xi 6:t1-zi4r-4 11:t1xss", [0, 6.67, 11.67, 14.45, 22.51, 25.29, 30.75, 35.75, 45.75, 50.75, 60.75, 68.25, 74.5865, 79.8684, 85.1504]],
      [[11.473, 32.983], "Smallemphslant", "t1xr 5:t1xi 9:t1xsl", [0, 5.004, 12.006, 16.002, 18.504, 23.256, 27.252, 33.75, 38.25, 45, 48.501, 51.003, 54.999, 59.499]],
      [[105.045, 56.862], "SansBold", "t1xbss", [0, 6.3365, 11.6184, 17.4229, 25.3459, 32.2048, 38.0093, 40.6503]],
    ] },
    // \familydefault is \sfdefault; the typewriter family stays cmtt, in T1's EC face.
    { preamble: String.raw`\usepackage[T1]{fontenc}\usepackage[scaled=0.92]{helvet}\renewcommand{\familydefault}{\sfdefault}`, lines: [
      [[0, 0], "NodeAVATARWolf.", "phvr8t", [0, 6.6424, 11.7575, 16.8726, 24.5452, 30.0376, 35.4379, 40.4703, 44.9875, 51.1238, 60.3236, 68.7324, 73.8476, 75.8899, 78.1715]],
      [[77.473, 27.394], "Bolditttx.ySans", "phvb8t 4:phvro8t 6:ectt1000 11:phvr8t", [0, 6.6424, 12.2635, 14.821, 22.9997, 25.042, 30.9849, 36.2337, 46.7311, 51.9798, 67.726, 75.5322, 81.6685, 86.7836, 91.8987]],
      [[8.175, 32.986], "Smallemphslant", "phvr8t 5:phvro8t", [0, 5.5227, 12.4199, 17.0235, 18.8616, 23.0014, 27.6051, 34.5022, 39.1058, 46.1478, 50.2877, 52.1259, 56.7295, 61.3331]],
      [[103.229, 56.873], "SansBold", "phvb8t", [0, 6.1363, 11.2514, 16.8726, 24.5452, 31.1876, 36.8087, 39.3663]],
    ] },
  ] as const satisfies readonly { preamble: string; lines: readonly TexLine[] }[])("sets node text where pdfLaTeX does ($preamble)", async ({ preamble, lines }) => {
    const source = document(preamble);
    const result = await withTexGlyphOutlines(() => renderTikzToSvgAsync(source));
    expect(result.semantic.diagnostics.filter(diagnostic => diagnostic.code?.startsWith("tex-font"))).toEqual([]);
    expectTexLines(svgGlyphs(svgMarkup(result)), lines);
  });

  it("sets a Beamer frame's picture in the frame's fonts", async () => {
    const deck = String.raw`\documentclass{beamer}
\usepackage[T1]{fontenc}
\usepackage{times}
\usepackage{inconsolata}
\usepackage{tikz}
\begin{document}
\begin{frame}
${NODES.replace(String.raw`\textsf{Sans}`, String.raw`\textrm{Roman}`).replace(String.raw`font=\sffamily\bfseries] at (3,-2) {Sans Bold}`, String.raw`font=\rmfamily\bfseries] at (3,-2) {Serif Bold}`)}
\end{frame}
\end{document}`;
    const prepared = prepareBeamerDocument(deck);
    const render = await withTexGlyphOutlines(() => prepared.renderFrame({ frameIndex: 0 }));
    expect(render.diagnostics).toEqual([]);
    const glyphs = buildNativeBeamerPageTrace(render, computerModernTexMetricProvider).glyphs
      .filter(glyph => glyph.role === "embedded-tikz").map(glyph => ({ font: glyph.fontName, x: glyph.x, y: glyph.y }));
    expectTexLines(glyphs, [
      [[0, 0], "NodeAVATARWolf.", "phvr8t", [0, 7.9058, 13.994, 20.0821, 29.2142, 35.7513, 42.1789, 48.1685, 53.545, 60.8486, 71.7984, 81.8067, 87.8949, 90.3257, 93.0413]],
      [[78.459, 27.438], "Bolditttx.yRoman", "phvb8t 4:phvro8t 6:t1-zi4r-0 11:ptmr8t", [0, 7.9058, 14.5963, 17.6403, 27.3747, 29.8056, 36.8789, 42.3539, 53.3039, 58.7789, 69.7289, 78.2478, 85.5514, 91.0264, 99.5454, 104.4071]],
      [[9.247, 32.805], "Smallemphslant", "phvr8t 5:phvro8t", [0, 6.6699, 14.9999, 20.5598, 22.7798, 27.7796, 33.3396, 41.6695, 47.2295, 55.5693, 60.5693, 62.7893, 68.3492, 73.9091]],
      [[109.825, 56.649], "SerifBold", "ptmb8t", [0, 6.0881, 10.9498, 15.8116, 18.8556, 25.2393, 32.5429, 38.0179, 41.0619]],
    ]);
  });
});

describe.skipIf(!haveFonts)("a TikZ document whose font package the TeX installation lacks", () => {
  afterAll(() => setTexFontFileSource(null));

  it("sets its text in Latin Modern and warns at the package once the faces have failed to load", async () => {
    // An installation with mathptmx's Times but without Courier's Type 1 font.
    setTexFontFileSource({ read: (file: string) => Promise.resolve(file === "ucrr8a.pfb" ? null : texFile(file)) });
    const source = document(String.raw`\usepackage{mathptmx}
\usepackage{courier}`);
    const result = await withTexGlyphOutlines(() => renderTikzToSvgAsync(source));
    const missing = result.semantic.diagnostics.filter(diagnostic => diagnostic.code === "tex-font-files-missing");
    expect(missing.map(diagnostic => diagnostic.message)).toEqual(["Package 'courier': ucrr8a.pfb not found in the TeX installation. Latin Modern is used instead."]);
    expect(source.slice(missing[0]?.span.from, missing[0]?.span.to)).toBe(String.raw`\usepackage{courier}`);
    const used = new Set(svgGlyphs(svgMarkup(result)).map(glyph => glyph.font));
    expect(used).toContain("ptmr7t");
    expect(used).toContain("lmmono10-regular");
  });
});

describe("text in node math", () => {
  it("is set in the node's text font, as TeX's current font", async () => {
    // latex + dvitype: \text, \textrm and amstext's script-size \text are
    // in T1's ecrm, \textbf ecbx, \textsf ecss, and \text in a \sffamily or
    // \bfseries node takes that font. The preview set them in Latin Modern.
    const source = document(String.raw`\usepackage[T1]{fontenc}
\usepackage{amsmath}`, String.raw`\begin{tikzpicture}
\node at (0,0) {$x\text{ab}\textbf{c}\textrm{d}\textsf{e}_{\text{fg}}$};
\node[font=\sffamily] at (0,-1) {$y\text{hk}$};
\node[font=\bfseries] at (0,-2) {$z\text{mn}$};
\end{tikzpicture}`);
    const result = await withTexGlyphOutlines(() => renderTikzToSvgAsync(source));
    const glyphs = svgGlyphs(svgMarkup(result));
    expect(glyphs.map(glyph => `${glyph.font}:${String.fromCodePoint(glyph.code)}`)).toEqual([
      "cmmi10:x", "ecrm1000:a", "ecrm1000:b", "ecbx1000:c", "ecrm1000:d", "ecss1000:e", "ecrm0700:f", "ecrm0700:g",
      "cmmi10:y", "ecss1000:h", "ecss1000:k", "cmmi10:z", "ecbx1000:m", "ecbx1000:n",
    ]);
    // Each glyph's x from its formula's first, in pt (the SVG's math units are 0.01pt).
    const offsets = [[0, 5.71527, 10.71405, 16.26825, 21.37811, 26.93231, 31.37567, 33.85423], [0, 5.26159, 10.427], [0, 5.0903, 14.67129]];
    let index = 0;
    for (const formula of offsets) {
      const first = glyphs[index]?.x ?? 0;
      for (const offset of formula) expect(Math.abs(((glyphs[index++]?.x ?? 0) - first) / 100 - offset)).toBeLessThan(2e-3);
    }
  });
});
