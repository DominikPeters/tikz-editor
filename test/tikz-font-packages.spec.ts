import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildNativeBeamerPageTrace } from "../scripts/lib/beamer-frame-compare.mjs";
import { prepareBeamerDocument, scanBeamerDocument } from "../packages/core/src/beamer/index.js";
import { scanBeamerFontPackages } from "../packages/core/src/beamer/theme/fontenc.js";
import { renderTikzToSvgAsync } from "../packages/core/src/render/index.js";
import { loadAllTexGlyphOutlines, withTexGlyphOutlines } from "../packages/core/src/text/tex/fonts/glyph-outlines.js";
import { texFileFontFace, texFileFontFaceFont, texFileFontSetup, texNewtxtextHelveticaFactor } from "../packages/core/src/text/tex/fonts/tex-file-faces.js";
import { setTexFontFileSource } from "../packages/core/src/text/tex/fonts/tex-files/source.js";
import { computerModernTexMetricProvider, texLength } from "../packages/core/src/text/tex/index.js";
import { tikzDocumentFontDiagnostics, tikzDocumentFonts } from "../packages/core/src/text/tikz-document-fonts.js";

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

describe("families named by hand and package options", () => {
  const setup = (preamble: string) => fonts(preamble)?.packages?.setup;
  const face = (preamble: string, role: "rm" | "sf" | "tt", series: "m" | "b" | "bx", shape: "n" | "it" | "sl" | "sc", size = 10) => {
    const found = setup(preamble);
    return found ? texFileFontFace(found, role, series, shape, size) : null;
  };
  const warnings = (preamble: string) => tikzDocumentFontDiagnostics(document(preamble), { from: 0, to: document(preamble).length })
    .map(diagnostic => [diagnostic.code, diagnostic.message]);

  // pdfLaTeX's \rmdefault, \sfdefault, \ttdefault and \familydefault after each preamble (TeX Live 2023).
  it("sets the families a preamble names, in order with the packages", () => {
    expect(setup(String.raw`\renewcommand{\rmdefault}{ptm}\renewcommand*\sfdefault{phv}\def\ttdefault{pcr}`))
      .toMatchObject({ families: { rm: "ptm", sf: "phv", tt: "pcr" }, packages: [] });
    expect(fonts(String.raw`\renewcommand{\rmdefault}{ptm}`)?.familyDefault).toBe("rm");
    expect(setup(String.raw`\usepackage{times}\renewcommand{\sfdefault}{cmss}`)?.families).toEqual({ rm: "ptm", sf: "cmss", tt: "pcr" });
    expect(setup(String.raw`\renewcommand{\sfdefault}{cmss}\usepackage{times}`)?.families).toEqual({ rm: "ptm", sf: "phv", tt: "pcr" });
    // newtxtext sets \rmdefault at the end of the preamble, and \familydefault to \rmdefault unless it then names \sfdefault.
    expect(setup(String.raw`\usepackage{newtxtext}\renewcommand{\rmdefault}{ptm}`)?.families.rm).toBe("ntxtlf");
    expect(fonts(String.raw`\renewcommand{\familydefault}{\sfdefault}\usepackage{newtxtext}`)?.familyDefault).toBe("rm");
    expect(fonts(String.raw`\usepackage{newtxtext}\renewcommand{\familydefault}{\sfdefault}`)?.familyDefault).toBe("sf");
    // qhv and zi4 named without newtxtext or inconsolata are loaded as their .fd files alone load them.
    expect(face(String.raw`\usepackage[T1]{fontenc}\renewcommand{\sfdefault}{qhv}\renewcommand{\ttdefault}{zi4}`, "sf", "m", "n", 10))
      .toMatchObject({ tfm: "ec-qhvr", atPt: 10 });
    expect(face(String.raw`\usepackage[T1]{fontenc}\renewcommand{\ttdefault}{zi4}`, "tt", "m", "n")).not.toHaveProperty("fontdimens");
    expect(face(String.raw`\renewcommand{\rmdefault}{ntxtlf}`, "rm", "b", "sl")?.tfm).toBe("ztmbsl-tlf-ot1");
  });

  it("sets the families of newtxtext's and inconsolata's options as pdfLaTeX does", () => {
    const t1 = String.raw`\usepackage[T1]{fontenc}`;
    expect(setup(String.raw`${t1}\usepackage[osf]{newtxtext}`)?.families.rm).toBe("ntxtosf");
    expect(setup(String.raw`${t1}\usepackage[p]{newtxtext}`)?.families.rm).toBe("ntxlf");
    expect(setup(String.raw`${t1}\usepackage[oldstyle,proportional]{newtxtext}`)?.families.rm).toBe("ntxosf");
    expect(face(String.raw`${t1}\usepackage[osf]{newtxtext}`, "rm", "m", "sl")?.tfm).toBe("ntxth-Italic-osf-t1");
    expect(face(String.raw`\usepackage[osf]{newtxtext}`, "rm", "m", "sl")?.tfm).toBe("ntxth-Italic-tlf-ot1");
    expect(face(String.raw`${t1}\usepackage[p]{newtxtext}`, "rm", "b", "n")?.tfm).toBe("ntx-Bold-lf-t1");
    expect(face(String.raw`${t1}\usepackage[largesc]{newtxtext}`, "rm", "m", "sc")?.tfm).toBe("ntx-Regular-tlf-scl-t1");
    expect(setup(String.raw`\usepackage[nohelv,nott]{newtxtext}`)?.families).toEqual({ rm: "ntxtlf" });
    // scaled=0.9: Roman at 8.99994pt, qhv at .94 of that (8.45993pt), typewriter bold unscaled.
    expect(face(String.raw`${t1}\usepackage[scaled=0.9]{newtxtext}`, "rm", "m", "n")?.atPt).toBeCloseTo(8.99994, 5);
    expect(face(String.raw`${t1}\usepackage[scaled=0.9]{newtxtext}`, "sf", "m", "n")?.atPt).toBeCloseTo(8.45993, 5);
    expect(face(String.raw`${t1}\usepackage[scaled=0.9]{newtxtext}`, "tt", "m", "n")?.atPt).toBeCloseTo(8.99994, 5);
    expect(face(String.raw`${t1}\usepackage[scaled=0.9]{newtxtext}`, "tt", "b", "n")).toMatchObject({ tfm: "t1xbtt", atPt: 10 });
    expect(face(String.raw`${t1}\usepackage[helvratio=0.9]{newtxtext}`, "sf", "m", "n")?.atPt).toBeCloseTo(8.99994, 5);
    expect(face(String.raw`${t1}\usepackage[scaled=0.9,helvratio=0.9]{newtxtext}`, "sf", "m", "n")?.atPt).toBeCloseTo(8.09982, 5);
    expect(texNewtxtextHelveticaFactor("1", "0.94")).toBe("0.94");
    expect(face(String.raw`${t1}\usepackage[tighter]{newtxtext}`, "rm", "m", "n")?.fontdimens).toEqual({ stretch: 0.125 });
    expect(face(String.raw`${t1}\usepackage[tighter,spacing=.3em]{newtxtext}`, "rm", "m", "n")?.fontdimens).toEqual({ stretch: 0.125, space: 0.3 });
    expect(face(String.raw`${t1}\usepackage[spacing=.3em,tighter]{newtxtext}`, "rm", "m", "n")?.fontdimens).toEqual({ stretch: 0.125 });
    // inconsolata: narrow faces, var0's number, mono's fixed spacing, nott's \rmdefault (which hyphenates).
    expect(face(String.raw`${t1}\usepackage[narrow,var0,varqu]{inconsolata}`, "tt", "b", "n")?.tfm).toBe("t1-zi4nb-6");
    expect(face(String.raw`${t1}\usepackage[mono]{inconsolata}`, "tt", "m", "n")?.fontdimens).toEqual({ stretch: 0, shrink: 0, extraspace: 0.5 });
    expect(face(String.raw`${t1}\usepackage[mono,shrink=.1em]{inconsolata}`, "tt", "m", "n")?.fontdimens).toEqual({ stretch: 0, shrink: 0.1, extraspace: 0.5 });
    expect(face(String.raw`${t1}\usepackage[nott]{inconsolata}`, "rm", "m", "n")).toMatchObject({ tfm: "t1-zi4r-0", hyphenates: true });
    expect(setup(String.raw`${t1}\usepackage[nott]{inconsolata}`)?.families).toEqual({ rm: "zi4" });
    // A load with other \fontdimen values or \hyphenchar is a font of its own.
    const ids = [String.raw`\usepackage{inconsolata}`, String.raw`\usepackage[mono]{inconsolata}`, String.raw`\renewcommand{\ttdefault}{zi4}`]
      .map(preamble => { const found = setup(preamble); return found && texFileFontFaceFont(found, "tt", "m", "n", 10)?.id; });
    expect(new Set(ids).size).toBe(3);
  });

  it("says which options and families it does not set, and which fonts it cannot read", () => {
    expect(warnings(String.raw`\usepackage[sups,theoremfont,type1]{newtxtext}\usepackage[scaled=0.9]{times}`).filter(([code]) => code === "tex-font-option-ignored")).toEqual([
      ["tex-font-option-ignored", "Package 'newtxtext': option 'sups' is not applied in this preview."],
      ["tex-font-option-ignored", "Package 'newtxtext': option 'theoremfont' is not applied in this preview."],
      ["tex-font-option-ignored", "Package 'times': option 'scaled=0.9' is not applied in this preview."],
    ]);
    expect(warnings(String.raw`\renewcommand{\rmdefault}{ppl}\renewcommand{\sfdefault}{phv}\renewcommand{\ttdefault}{lmtt}`)).toEqual([
      ["tex-font-family-unknown", "The font family 'ppl' that \\rmdefault names is not available in this preview; the current fonts are used instead."],
      ["tex-font-unavailable", "The fonts of the family 'phv' that \\sfdefault names are not available to this preview, which reads them from a TeX installation; the current fonts are used instead."],
    ]);
    // A family named before a package that sets the role is not set.
    expect(warnings(String.raw`\renewcommand{\rmdefault}{ppl}\usepackage{newtxtext}`).map(([code]) => code)).toEqual(["tex-font-unavailable"]);
  });

  it("sets an explicit \\rmfamily in \\rmdefault's family when \\familydefault is \\sfdefault", async () => {
    const profile = fonts(String.raw`\renewcommand{\familydefault}{\sfdefault}`)?.textFontProfile;
    expect(profile?.resolveTextFont({ family: "normal", series: "medium", shape: "upright" }, texLength(10)).id).toBe("lmsans10-regular");
    expect(profile?.resolveTextFont({ family: "roman", series: "medium", shape: "upright" }, texLength(10)).id).toBe("lmroman10-regular");
    // Latin Modern named for a role keeps its style; T1's other families are EC.
    const named = fonts(String.raw`\usepackage[T1]{fontenc}\renewcommand{\sfdefault}{lmss}\renewcommand{\ttdefault}{cmr}`);
    await named?.preload();
    const lm = named?.textFontProfile;
    expect(lm?.resolveTextFont({ family: "sans", series: "medium", shape: "upright" }, texLength(10)).id).toBe("lmsans10-regular");
    expect(lm?.resolveTextFont({ family: "typewriter", series: "medium", shape: "upright" }, texLength(10)).id).toBe("ecrm1000");
    expect(lm?.resolveTextFont({ family: "roman", series: "medium", shape: "upright" }, texLength(10)).id).toBe("ecrm1000");
  });

  it("tells TikZ's font=\\rmfamily from no font, and \\normalfont from \\rmfamily", async () => {
    const source = document(String.raw`\renewcommand{\familydefault}{\sfdefault}`, String.raw`\begin{tikzpicture}
\node at (0,0) {A};
\node[font=\rmfamily] at (1,0) {B};
\node[font=\rmfamily\normalfont] at (2,0) {C};
\node[font=\rm] at (3,0) {D};
\end{tikzpicture}`);
    const glyphs = svgGlyphs(svgMarkup(await renderTikzToSvgAsync(source)));
    expect(glyphs.map(glyph => glyph.font)).toEqual(["lmsans10-regular", "lmroman10-regular", "lmsans10-regular", "lmroman10-regular"]);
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
      if (font) glyphs.push({ font: font.replace(/^tex:/u, "").replace(/@.*$/u, ""), code: Number(/data-tex-glyph="(\d+)"/u.exec(attributes)?.[1]), x: here[0], y: here[1] });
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

// Families named by hand, inconsolata's spacing options and newtxtext's
// options (pdfLaTeX's lines, as above).
const haveOptionFonts = ["t1-zi4nr-2.tfm", "InconsolataN-Regular.pfb", "ntx-Regular-tosf-t1.tfm", "ntx-Regular-tosf-scl-t1.tfm", "ntxth-Italic-osf-t1.tfm", "ntx-Regular-tlf-ot1.tfm", "txsl.tfm", "txss.tfm"]
  .every(file => texFile(file) !== null);

describe.skipIf(!haveFonts || !haveOptionFonts)("node text in families named by hand and set by package options", () => {
  beforeAll(async () => {
    setTexFontFileSource(files);
    await loadAllTexGlyphOutlines();
  });
  afterAll(() => setTexFontFileSource(null));

  it.each([
    // \familydefault is \sfdefault: text in no family is Helvetica, and an explicit \rmfamily Times;
    // inconsolata's `mono,narrow` faces have a fixed interword space and .45em after a period.
    { preamble: String.raw`\usepackage[T1]{fontenc}
\renewcommand{\rmdefault}{ptm}
\renewcommand*\sfdefault{phv}
\renewcommand{\familydefault}{\sfdefault}
\usepackage[mono,narrow,var0]{inconsolata}`, body: String.raw`\begin{tikzpicture}
\node[draw] at (0,0) {Node AVATAR Wolf.};
\node[draw] at (3,-1) {\textbf{Bold} \textit{it} \texttt{tt x. y 0} \textrm{Roman}};
\node[draw, font=\rmfamily] at (0,-1.2) {Roman \emph{emph} \textsl{slant}};
\node[draw, font=\normalfont\bfseries] at (3,-2) {Sans Bold};
\end{tikzpicture}`, lines: [
      [[0, 0], "NodeAVATARWolf.", "phvr8t", [0, 7.22, 12.7799, 18.3398, 26.6797, 32.6496, 38.5196, 43.9896, 48.8996, 55.5695, 65.5694, 74.7094, 80.2693, 82.4893, 84.9693]],
      [[74.058, 27.518], "Bolditttx.y0Roman", "phvb8t 4:phvro8t 6:t1-zi4nr-2 12:ptmr8t", [0, 7.22, 13.33, 16.1098, 24.9997, 27.2197, 33.6794, 38.1794, 47.1793, 51.6793, 65.1792, 74.1792, 81.459, 88.129, 93.129, 100.9089, 105.3488]],
      [[6.175, 32.89], "Romanemphslant", "ptmr8t 5:ptmri8t 9:ptmro8t", [0, 6.6699, 11.6699, 19.4498, 23.8898, 31.3898, 35.8297, 43.0497, 48.0497, 55.5497, 59.4396, 62.2195, 66.6594, 71.6594]],
      [[104.782, 56.87], "SansBold", "phvb8t", [0, 6.6699, 12.2299, 18.3398, 26.6797, 33.8996, 40.0096, 42.7895]],
    ] },
    // osf (tabular oldstyle figures), scaled=0.9 (Roman and typewriter text at 9pt; newtxtext's bold
    // typewriter is txfonts', unscaled), helvratio=0.9 (Helvetica at .81), looser (.3em
    // interword space) and largesc.
    { preamble: String.raw`\usepackage[T1]{fontenc}
\usepackage[osf,scaled=0.9,helvratio=0.9,looser,largesc]{newtxtext}`, body: String.raw`\begin{tikzpicture}
\node[draw] at (0,0) {Node 1234 Wolf.};
\node[draw] at (3,-1) {\textbf{Bold 10} \textit{it 2} \texttt{tt x. y} \textsf{Sans}};
\node[draw] at (0,-1.2) {\textsc{Caps} \textsl{slant}};
\node[draw, font=\ttfamily\bfseries] at (3,-2) {Bold Typewriter};
\end{tikzpicture}`, lines: [
      [[0, 0], "Node1234Wolf.", "ntx-Regular-tosf-t1", [0, 6.3179, 10.8179, 15.3179, 22.0139, 26.5138, 31.0138, 35.5138, 42.7137, 50.5347, 55.0346, 57.5366, 60.5336]],
      [[63.614, 28.734], "Bold10it2ttx.ySans", "ntx-Bold-tosf-t1 6:ntx-Italic-tosf-t1 9:t1xtt 14:ec-qhvr", [0, 6.0029, 10.5029, 13.0049, 20.7088, 25.2088, 32.4088, 34.9107, 40.1127, 47.3127, 52.0376, 61.4875, 66.2125, 80.3874, 87.8123, 93.2149, 97.7184, 102.2219]],
      [[11.776, 35.046], "Capsslant", "ntx-Regular-tosf-scl-t1 4:ntxth-Italic-osf-t1", [0, 5.8229, 11.0069, 15.1829, 21.5638, 25.0648, 27.5668, 32.0667, 36.5667]],
      [[77.375, 57.298], "BoldTypewriter", "t1xbtt", [0, 5.25, 10.5, 15.75, 26.2499, 31.4999, 36.7499, 41.9999, 47.2499, 52.4998, 57.7498, 62.9998, 68.2498, 73.4998]],
    ] },
    // ntxtlf without newtxtext: its .fd's own slanted face (txfonts'); txss at .95 as with txfonts.
    { preamble: String.raw`\renewcommand{\rmdefault}{ntxtlf}
\renewcommand{\sfdefault}{txss}
\def\ttdefault{pcr}`, body: NODES, lines: [
      [[0, 0], "NodeAVATARWolf.", "ntx-Regular-tlf-ot1", [0, 7.02, 12.02, 17.02, 23.96, 29.88, 35.85, 42.52, 48.08, 55.3, 64.47, 73.16, 78.16, 80.94, 84.27]],
      [[77.293, 27.666], "Bolditttx.ySans", "ntx-Bold-tlf-ot1 4:ntx-Italic-tlf-ot1 6:pcrr7t 11:txss", [0, 6.67, 11.67, 14.45, 22.51, 25.29, 30.75, 36.75, 48.75, 54.75, 72.75, 81.25, 87.5865, 92.8684, 98.1504]],
      [[11.944, 32.927], "Smallemphslant", "ntx-Regular-tlf-ot1 5:ntx-Italic-tlf-ot1 9:txsl", [0, 5.004, 12.006, 16.002, 18.504, 23.256, 27.252, 33.75, 38.25, 45, 48.501, 51.003, 54.999, 59.499]],
      [[105.515, 56.876], "SansBold", "txbss", [0, 6.3365, 11.6184, 17.4229, 25.3459, 32.2048, 38.0093, 40.6503]],
    ] },
  ] as const satisfies readonly { preamble: string; body: string; lines: readonly TexLine[] }[])("sets node text where pdfLaTeX does ($preamble)", async ({ preamble, body, lines }) => {
    const source = document(preamble, body);
    const result = await withTexGlyphOutlines(() => renderTikzToSvgAsync(source));
    expect(result.semantic.diagnostics.filter(diagnostic => diagnostic.code?.startsWith("tex-font"))).toEqual([]);
    expectTexLines(svgGlyphs(svgMarkup(result)), lines);
  });
});

// \textquotesingle and \textasciigrave are TS1 (textcomp) symbols: the
// family's TS1 face, or, for one its subset lacks, the face of the family
// LaTeX substitutes (\ttsubstdefault, cmtt, for \ttdefault's Inconsolata).
const haveCompanionFonts = ["ts1-zi4r.tfm", "tctt1000.tfm", "sftt1000.pfb", "tcrm1000.tfm", "sfrm1000.pfb", "ptmr8c.vf", "phvr8c.vf", "tcss1000.tfm", "sfss1000.pfb"]
  .every(file => texFile(file) !== null);

describe.skipIf(!haveFonts || !haveCompanionFonts)("TS1 symbols in node text", () => {
  beforeAll(async () => {
    setTexFontFileSource(files);
    await loadAllTexGlyphOutlines();
  });
  afterAll(() => setTexFontFileSource(null));

  it("sets them where pdfLaTeX does", async () => {
    const source = document(String.raw`\usepackage[T1]{fontenc}
\usepackage{times}
\usepackage[scaled=0.9]{inconsolata}`, String.raw`\begin{tikzpicture}
\node at (0,0) {\texttt{a\textquotesingle b\textasciigrave c}};
\node at (0,-1) {x\textquotesingle y\textasciigrave z \textbf{B\textquotesingle}};
\node at (0,-2) {\textsf{s\textquotesingle t\textasciigrave u}};
\end{tikzpicture}`);
    const result = await withTexGlyphOutlines(() => renderTikzToSvgAsync(source));
    expect(result.semantic.diagnostics.filter(diagnostic => diagnostic.code?.startsWith("tex-font"))).toEqual([]);
    const glyphs = svgGlyphs(svgMarkup(result));
    expectTexLines(glyphs, [
      [[0, 0], "a'b`c", "t1-zi4r-0 1:ts1-zi4r 2:t1-zi4r-0 3:tctt1000 4:t1-zi4r-0", [0, 4.5, 8.9999, 13.4999, 18.7486]],
      [[-4.97, 27.865], "x'y`zB'", "ptmr8t 1:ptmr8c 2:ptmr8t 3:tcrm1000 4:ptmr8t 5:ptmb8t 6:ptmb8c", [0, 5, 6.7999, 11.7999, 16.7987, 23.7386, 30.4086]],
      [[1.5, 57.444], "s't`u", "phvr8t 1:phvr8c 2:phvr8t 3:tcss1000 4:phvr8t", [0, 5, 6.9099, 9.6898, 14.6886]],
    ]);
    // Their slots: 39 and 96.
    expect(glyphs.filter(glyph => /^(?:ts1-|tc|p..r8c|p..b8c)/u.test(glyph.font)).map(glyph => glyph.code)).toEqual([39, 96, 39, 96, 39, 39, 96]);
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
