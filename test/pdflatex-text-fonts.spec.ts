import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildNativeBeamerPageTrace } from "../scripts/lib/beamer-frame-compare.mjs";
import { prepareBeamerDocument, scanBeamerDocument } from "../packages/core/src/beamer/index.js";
import { scanBeamerLanguageSetup } from "../packages/core/src/beamer/theme/fontenc.js";
import { renderTikzToSvgAsync } from "../packages/core/src/render/index.js";
import { pdfLatexTextFontFace, pdfLatexTextFontId, pdfLatexTextFontStandIn } from "../packages/core/src/text/tex/fonts/pdflatex-text-fonts.js";
import { loadTexFileFonts, texFileFont, texFileFontHyphenates } from "../packages/core/src/text/tex/fonts/tex-file-fonts.js";
import { setTexFontFileSource } from "../packages/core/src/text/tex/fonts/tex-files/source.js";
import { encodedTexFontFaceAt } from "../packages/core/src/text/tex/fonts/encoded-fonts.js";
import { loadTexGlyphOutlines, texGlyphOutline, withTexGlyphOutlines } from "../packages/core/src/text/tex/fonts/glyph-outlines.js";
import { computerModernTexMetricProvider } from "../packages/core/src/text/tex/index.js";
import { tikzDocumentFonts } from "../packages/core/src/text/tikz-document-fonts.js";
import { expectTexLines, expectTexPageLines, svgGlyphs, svgMarkup, type TexLine, type TexPageLine } from "./tex-lines-helpers.js";

// A document that names pdfLaTeX (`% !TEX program = pdflatex`) sets OT1 text
// as pdfLaTeX does: in Computer Modern's Type 1 fonts with their TFM metrics,
// or with lmodern in Latin Modern's (rm-lmr10, ec-lmr10 in T1), read from the
// TeX installation (here through kpsewhich, as the desktop app reads it). One
// that names no engine keeps LuaLaTeX's Latin Modern OpenType faces, and so
// does one without a TeX installation to read. The expected values are
// pdfLaTeX's (TeX Live 2023): latex + dvitype for fonts and positions, the PDF
// through mutool for a TikZ picture's line origins.
const MAGIC = "% !TEX program = pdflatex\n";

const NODES = String.raw`\begin{tikzpicture}
\node[draw,text width=3cm] at (0,0) {Ax\\Ax\\Ax};
\node[draw] at (4,0) {It's \textbf{Bold} \textit{it} \texttt{tt'x} \textsf{Sans} \textsc{Caps} na\"ive caf\'e ` + "``q''" + String.raw`};
\node[draw,font=\Huge] at (0,-2) {of \textbf{Huge}};
\node[draw,font=\fontsize{30}{36}\selectfont] at (4,-2) {Thirty};
\end{tikzpicture}`;

const tikzDocument = (preamble: string, magic = MAGIC) => `${magic}\\documentclass{standalone}
${preamble}
\\usepackage{tikz}
\\begin{document}
${NODES}
\\end{document}`;

const deck = (preamble: string, math = true, magic = MAGIC) => `${magic}\\documentclass{beamer}
${preamble}
` + String.raw`\title{A Title with ff and fi}
\subtitle{The subtitle}
\author{Jane Doe, John Smith}
\date{1 December 2026}
\begin{document}
\begin{frame}
  \titlepage
\end{frame}
\begin{frame}{Frame title}{A subtitle}
  Plain text with \textit{italic}, \textbf{bold}, \textsc{Small Caps}, \texttt{type'writer} and \textrm{roman}.
  \begin{itemize}
    \item First item ` + "``quoted''" + String.raw`
    \item Second item${math ? String.raw` with math $x^2 + \alpha = \mathbf{B}$` : ""}
  \end{itemize}
  \begin{block}{Block title}
    Block body text of \textbf{bold}, na\"ive caf\'e.
  \end{block}
  {\small small} {\footnotesize footnote} {\tiny tiny} {\large large} {\Large Large} {\huge huge}
\end{frame}
\begin{frame}[c]
  \centering
  A centred frame of text that runs over more than one line so that its lines are centred: Ax, Wo.

  \Large Large centred AVATAR
\end{frame}
\end{document}`;

function texFile(file: string): Uint8Array | null {
  try {
    const path = execFileSync("kpsewhich", [file], { encoding: "utf8" }).trim();
    return path ? readFileSync(path) : null;
  } catch {
    return null;
  }
}

const files = { read: (file: string) => Promise.resolve(texFile(file)) };
const haveFonts = ["cmr10.tfm", "cmr10.pfb", "cmss10.pfb", "rm-lmr10.tfm", "ec-lmr10.tfm", "lmr10.pfb", "lm-rm.enc", "pdftex.map"].every(file => texFile(file) !== null);

/** Reads the TeX installation through kpsewhich for the tests of a describe block. */
function withTexInstallation(): void {
  beforeAll(() => { setTexFontFileSource(files); });
  afterAll(() => { setTexFontFileSource(null); });
}

describe("the engine a document names", () => {
  const beamerSetup = (preamble: string, magic = MAGIC) => scanBeamerLanguageSetup(scanBeamerDocument(deck(preamble, true, magic))).textEncoding;
  const tikzSetup = (preamble: string, magic = MAGIC) => tikzDocumentFonts(tikzDocument(preamble, magic))?.language.textEncoding ?? null;

  it("sets OT1 text in pdfLaTeX's fonts only where the document names pdfLaTeX", () => {
    for (const setup of [beamerSetup, tikzSetup]) {
      expect(setup("")).toMatchObject({ encoding: "OT1", romanOnly: false, pdfLatex: true });
      expect(setup("")?.latinModern).toBeUndefined();
      expect(setup(String.raw`\usepackage{lmodern}`)).toMatchObject({ encoding: "OT1", latinModern: true, pdfLatex: true });
      expect(setup(String.raw`\usepackage[T1]{fontenc}\usepackage{lmodern}`)).toMatchObject({ encoding: "T1", latinModern: true, pdfLatex: true });
      expect(setup(String.raw`\usepackage[T1]{fontenc}`)).toMatchObject({ encoding: "T1", pdfLatex: true });
      // No engine named: LuaLaTeX's Latin Modern for OT1 and lmodern, as before; T1 stays EC.
      expect(setup("", "")).toBeNull();
      expect(setup(String.raw`\usepackage[utf8]{inputenc}`, "")).toBeNull();
      expect(setup(String.raw`\usepackage[T1]{fontenc}\usepackage{lmodern}`, "")).toBeNull();
      expect(setup(String.raw`\usepackage[T1]{fontenc}`, "")).toMatchObject({ encoding: "T1" });
      expect(setup(String.raw`\usepackage[T1]{fontenc}`, "")?.pdfLatex).toBeUndefined();
      expect(setup("", "% !TEX program = lualatex\n")).toBeNull();
      expect(setup("", "% !TEX TS-program = xelatex\n")).toBeNull();
    }
    expect(tikzDocumentFonts(tikzDocument("", ""))).toBeNull();
  });

  it("sets math in lmodern's math fonts only under pdfLaTeX, and not with its nomath option", () => {
    const mathPackages = (preamble: string, magic = MAGIC) => tikzDocumentFonts(tikzDocument(preamble, magic))?.mathFontPackages;
    expect(mathPackages(String.raw`\usepackage{lmodern}`)).toEqual({ latinModern: true });
    expect(mathPackages(String.raw`\usepackage[T1]{fontenc}\usepackage{lmodern}\usepackage{bbold}`)).toEqual({ bbold: true, latinModern: true });
    expect(mathPackages(String.raw`\usepackage[nomath]{lmodern}`)).toBeUndefined();
    expect(mathPackages("")).toBeUndefined();
    expect(mathPackages(String.raw`\usepackage{lmodern}`, "")).toBeUndefined();
    expect(beamerSetup(String.raw`\usepackage[nomath]{lmodern}`)).toMatchObject({ latinModern: true, latinModernNoMath: true });
  });
});

describe("the faces NFSS loads in OT1", () => {
  // \fontname\font in article and beamer (scripts/generate-tex-pdflatex-text-font-data.mjs probes every size).
  it("takes the nearest declared size of Computer Modern's families, Beamer's own declarations, and Latin Modern's ranges", () => {
    expect(pdfLatexTextFontFace("OT1", "cmr", "m", "n", 10.95)).toEqual({ tfm: "cmr10", atPt: 10.95 });
    expect(pdfLatexTextFontFace("OT1", "cmr", "m", "n", 11)).toEqual({ tfm: "cmr10", atPt: 10.95 });
    expect(pdfLatexTextFontFace("OT1", "cmr", "m", "n", 30)).toEqual({ tfm: "cmr17", atPt: 24.88 });
    expect(pdfLatexTextFontFace("OT1", "cmr", "m", "n", 30, "beamer")).toEqual({ tfm: "cmr17", atPt: 29.86 });
    expect(pdfLatexTextFontFace("OT1", "cmr", "m", "it", 6)).toEqual({ tfm: "cmti7", atPt: 6 });
    expect(pdfLatexTextFontFace("OT1", "cmr", "bx", "sc", 10)?.tfm).toBe("cmbx10");
    expect(pdfLatexTextFontFace("OT1", "cmss", "m", "n", 6, "beamer")).toEqual({ tfm: "cmss8", atPt: 6 });
    expect(pdfLatexTextFontFace("OT1", "cmss", "m", "sc", 10.95, "beamer")?.tfm).toBe("cmcsc10");
    expect(pdfLatexTextFontFace("OT1", "cmss", "b", "n", 10.95)?.tfm).toBe("cmss10");
    expect(pdfLatexTextFontFace("OT1", "cmss", "b", "n", 10.95, "beamer")?.tfm).toBe("cmssbx10");
    expect(pdfLatexTextFontFace("OT1", "cmtt", "bx", "n", 10)?.tfm).toBe("cmtt10");
    expect(pdfLatexTextFontFace("OT1", "cmtt", "m", "it", 10)?.tfm).toBe("cmitt10");
    expect(pdfLatexTextFontFace("OT1", "lmr", "m", "n", 11)).toEqual({ tfm: "rm-lmr12", atPt: 11 });
    expect(pdfLatexTextFontFace("OT1", "lmr", "m", "n", 10.95)).toEqual({ tfm: "rm-lmr10", atPt: 10.95 });
    expect(pdfLatexTextFontFace("T1", "lmss", "bx", "it", 10)?.tfm).toBe("ec-lmssbo10");
    expect(pdfLatexTextFontFace("T1", "lmtt", "bx", "n", 10)?.tfm).toBe("ec-lmtk10");
    // T1's Computer Modern faces are the EC fonts.
    expect(pdfLatexTextFontFace("T1", "cmr", "m", "n", 10)).toBeUndefined();
  });

  it("stands in a Latin Modern face of the design while a font loads, and hyphenates no typewriter face", () => {
    expect(pdfLatexTextFontStandIn("cmssi8")).toBe("lmsans8-oblique");
    expect(pdfLatexTextFontStandIn("cmti10")).toBe("lmroman10-italic");
    expect(pdfLatexTextFontStandIn("rm-lmtk10")).toBe("lmmonolt10-bold");
    expect(pdfLatexTextFontStandIn("cmb10")).toBe("lmromandemi10-regular");
    expect(pdfLatexTextFontId("cmr10")).toBe("tex:cmr10");
    expect(texFileFontHyphenates(pdfLatexTextFontId("cmr10"))).toBe(true);
    expect(texFileFontHyphenates(pdfLatexTextFontId("cmtt10"))).toBe(false);
    expect(texFileFontHyphenates(pdfLatexTextFontId("ec-lmtt10"))).toBe(false);
    expect(texFileFontHyphenates(pdfLatexTextFontId("rm-lmtk10"))).toBe(false);
  });

  it("loads an EC face at the declared size nearest the size asked for", () => {
    // t1cmr.fd declares 29.86pt and 35.83pt: \fontsize{30}{36} is ecrm2986 at 29.86pt.
    expect(encodedTexFontFaceAt("T1", "cmr", "m", "n", 30)).toEqual({ id: "ecrm2986", atPt: 29.86 });
    expect(encodedTexFontFaceAt("T1", "cmr", "m", "n", 11)).toEqual({ id: "ecrm1095", atPt: 10.95 });
    expect(encodedTexFontFaceAt("T1", "cmr", "m", "n", 40)).toEqual({ id: "ecrm3583", atPt: 40 });
  });
});

describe.skipIf(!haveFonts)("pdfLaTeX's OT1 fonts read from the TeX installation", () => {
  withTexInstallation();

  it("reads the TFMs as TeX does, keyed by Unicode, with OT1's \\accent composites", async () => {
    const ids = ["cmr10", "cmtt10", "rm-lmr10", "ec-lmr10"].map(pdfLatexTextFontId);
    await loadTexFileFonts(ids);
    await loadTexGlyphOutlines(ids);
    const cmr = texFileFont("tex:cmr10");
    // cmr10's A: 0.683332 high, no depth (Latin Modern's OpenType A is 0.716 high).
    expect(cmr?.chars["65"]?.height).toBeCloseTo(0.683332, 6);
    expect(cmr?.chars["65"]?.depth).toBeUndefined();
    // '' is ” (slot 34), é the acute accent over e.
    expect(cmr?.ligKerns).toContainEqual(["lig", 39, 39, 0x22]);
    expect(cmr?.chars[String(0xe9)]?.width).toBeCloseTo(cmr?.chars["101"]?.width ?? 0, 9);
    expect(texFileFont("tex:rm-lmr10")?.chars["65"]?.height).toBeCloseTo(0.688875, 6);
    // Latin Modern's T1 fonts, unlike EC's, have no boundary character.
    expect(texFileFont("tex:ec-lmr10")?.boundaryChar).toBeUndefined();
    // ¡ is slot 60 of a roman face (keyed by <), 14 of a typewriter face (keyed by ﬃ): the ligature !`.
    expect(texGlyphOutline("tex:cmr10", 0xa1)).not.toBe("");
    expect(texGlyphOutline("tex:cmr10", 0xa1)).toBe(texGlyphOutline("tex:cmr10", 0x3c));
    expect(texGlyphOutline("tex:cmtt10", 0xa1)).toBe(texGlyphOutline("tex:cmtt10", 0xfb03));
    // Latin Modern's Type 1 fonts have every glyph of their encoding (« in T1).
    expect(texGlyphOutline("tex:ec-lmr10", 0xab)).not.toBe("");
  });
});

describe.skipIf(!haveFonts)("a TeX installation that lacks one of pdfLaTeX's fonts", () => {
  afterAll(() => setTexFontFileSource(null));

  it("sets that face's text in its Latin Modern stand-in and says so at the magic comment once it has failed to load", async () => {
    setTexFontFileSource({ read: (file: string) => Promise.resolve(file === "cmbx10.pfb" ? null : texFile(file)) });
    const source = tikzDocument("");
    const result = await withTexGlyphOutlines(() => renderTikzToSvgAsync(source));
    const fonts = new Set(svgGlyphs(svgMarkup(result)).map(glyph => glyph.font));
    expect(fonts).toContain("cmr10");
    expect(fonts).toContain("lmroman10-bold");
    expect(result.semantic.diagnostics.map(diagnostic => [diagnostic.code, diagnostic.message, source.slice(diagnostic.span.from, diagnostic.span.to)])).toEqual([
      ["tex-font-files-missing", "pdfLaTeX's text fonts: cmbx10.pfb not found in the TeX installation. Latin Modern is used instead.", "% !TEX program = pdflatex"],
    ]);
    setTexFontFileSource({ read: (file: string) => Promise.resolve(file === "cmss10.pfb" ? null : texFile(file)) });
    const prepared = prepareBeamerDocument(deck(""));
    const render = await withTexGlyphOutlines(() => prepared.renderFrame({ frameIndex: 1 }));
    expect(render.diagnostics.map(diagnostic => [diagnostic.code, diagnostic.message])).toEqual([
      ["beamer-font-files-missing", "pdfLaTeX's text fonts: cmss10.pfb not found in the TeX installation. Latin Modern is used instead."],
    ]);
  });
});

describe.skipIf(!haveFonts)("TikZ node text in a document that names pdfLaTeX", () => {
  withTexInstallation();

  const render = async (source: string) => {
    const result = await withTexGlyphOutlines(() => renderTikzToSvgAsync(source));
    expect(result.semantic.diagnostics).toEqual([]);
    return svgGlyphs(svgMarkup(result));
  };

  it.each([
    // Computer Modern: lines of a `text width` node 12pt apart from cmr10's TFM heights and
    // depths (Latin Modern's OpenType outlines put them 0.165pt lower in the node); \textbf
    // after "of" puts cmr17's italic correction of f before the space (LaTeX's \check@icl);
    // 30pt is \Huge's cmr17 at 24.88pt.
    { preamble: "", lines: [
      [[0, 0], "Ax", "cmr10", [0, 7.5]],
      [[0, 12], "Ax", "cmr10", [0, 7.5]],
      [[0, 24], "Ax", "cmr10", [0, 7.5]],
      [[60.864, 11.083], "It'sBoldittt'xSansCapsnaïvecafé“q”", "cmr10 4:cmbx10 8:cmti10 10:cmtt10 14:cmss10 18:cmcsc10 22:cmr10", [0, 3.6111, 7.5, 10.2778, 17.5556, 25.7361, 31.4861, 34.6805, 44.4027, 47.4693, 55.0734, 60.3234, 65.5733, 70.8233, 79.4066, 84.9622, 89.7677, 94.9344, 102.1011, 109.9621, 116.0954, 121.6732, 129.5842, 135.1398, 140.1398, 142.9176, 147.9176, 155.6954, 160.1398, 165.1399, 168.1954, 175.9732, 180.9732, 186.251]],
      [[-3.05, 71.709], "ofHuge", "cmr17 2:cmbx12", [0, 11.4104, 27.2572, 49.1424, 64.6924, 78.6874]],
      [[124.208, 71.708], "Thirty", "cmr17", [0, 16.6097, 29.32, 35.5311, 44.3418, 52.5027]],
    ] },
    // lmodern: Latin Modern's OT1 Type 1 fonts, the ranges of ot1lmr.fd (30pt is rm-lmr17 at 30pt).
    { preamble: String.raw`\usepackage{lmodern}`, lines: [
      [[0, 0], "Ax", "rm-lmr10", [0, 7.5]],
      [[0, 12], "Ax", "rm-lmr10", [0, 7.5]],
      [[0, 24], "Ax", "rm-lmr10", [0, 7.5]],
      [[61.253, 11.081], "It'sBoldittt'xSansCapsnaïvecafé“q”", "rm-lmr10 4:rm-lmbx10 8:rm-lmri10 10:rm-lmtt10 14:rm-lmss10 18:rm-lmcsc10 22:rm-lmr10", [0, 3.611, 7.5, 10.2778, 17.5556, 25.7361, 31.486, 34.6805, 44.4029, 47.4695, 54.8118, 60.0617, 65.3117, 70.5617, 79.145, 84.7005, 89.506, 94.6727, 101.8838, 109.7448, 115.8778, 121.4558, 129.3671, 134.9226, 139.9226, 142.7003, 147.7005, 155.4784, 159.9229, 164.9229, 167.9784, 175.7562, 180.4762, 185.7542]],
      [[-3.121, 71.541], "ofHuge", "rm-lmr17 2:rm-lmbx12", [0, 11.4105, 27.3994, 49.2834, 64.8334, 78.8284]],
      [[117.565, 72.792], "Thirty", "rm-lmr17", [0, 20.0278, 35.3541, 42.8437, 53.4679, 63.3083]],
    ] },
    { preamble: String.raw`\usepackage[T1]{fontenc}\usepackage{lmodern}`, lines: [
      [[0, 0], "Ax", "ec-lmr10", [0, 7.5]],
      [[0, 12], "Ax", "ec-lmr10", [0, 7.5]],
      [[0, 24], "Ax", "ec-lmr10", [0, 7.5]],
      [[61.253, 11.078], "It'sBoldittt'xSansCapsnaïvecafé“q”", "ec-lmr10 4:ec-lmbx10 8:ec-lmri10 10:ec-lmtt10 14:ec-lmss10 18:ec-lmcsc10 22:ec-lmr10", [0, 3.611, 7.5, 10.2778, 17.5556, 25.7361, 31.486, 34.6805, 44.4029, 47.4695, 54.8118, 60.0617, 65.3117, 70.5617, 79.145, 84.7005, 89.506, 94.6727, 101.8838, 109.7448, 115.8778, 121.4558, 129.3671, 134.9226, 139.9226, 142.7003, 147.7005, 155.4784, 159.9229, 164.9229, 167.9784, 175.7562, 180.4762, 185.7542]],
      [[-3.121, 71.547], "ofHuge", "ec-lmr17 2:ec-lmbx12", [0, 11.4105, 27.3994, 49.2834, 64.8334, 78.8284]],
      [[117.565, 72.792], "Thirty", "ec-lmr17", [0, 20.0278, 35.3541, 42.8437, 53.4679, 63.3083]],
    ] },
  ] as const satisfies readonly { preamble: string; lines: readonly TexLine[] }[])("sets it where pdfLaTeX does ($preamble)", async ({ preamble, lines }) => {
    expectTexLines(await render(tikzDocument(preamble)), lines);
  });

  const nodeDocument = (preamble: string, nodes: readonly string[]) => `${MAGIC}\\documentclass{article}
${preamble}
\\usepackage{tikz}
\\pagestyle{empty}
\\begin{document}
\\begin{tikzpicture}
${nodes.map((node, index) => `\\node[draw] at (0,${-index}) {${node}};`).join("\n")}
\\end{tikzpicture}
\\end{document}`;

  it.each([
    // Text commands of node text: OT1's quotes, dashes and inverted marks are
    // ligature slots of cmr10; \i and \j are its dotless letters, and the
    // accents over \i are \accent constructions.
    { preamble: "", nodes: [String.raw`\textquotedblleft q\textquotedblright{} \textquoteleft s\textquoteright{} a\textendash b\textemdash c \textexclamdown x\textquestiondown{} \i\j \'\i \^{\i} \"\i x`], lines: [
      [[0, 0], "?q?`s'a{b|c<x>?????x", "cmr10", [0, 5, 10.2778, 18.6111, 21.3889, 25.3334, 31.4445, 36.4445, 41.4445, 47.0001, 57.0001, 64.7779, 67.5557, 72.8335, 80.889, 83.6668, 86.7224, 89.5002, 95.6113, 98.3891]],
    ] },
    // T1: guillemets, the base quotes, §, £ (the italic font's dollar), \i\j, and the Icelandic and Sami letters.
    { preamble: String.raw`\usepackage[T1]{fontenc}`, nodes: [
      String.raw`\textquotedblleft q\textquotedblright{} \textquoteleft s\textquoteright{} \guillemotleft g\guillemotright{} \guilsinglleft h\guilsinglright{} \quotedblbase b\textquotedblleft`,
      String.raw`a\textendash b\textemdash c \textexclamdown x\textquestiondown{} \S 2 \pounds 3 \i\j \'\i \^{\i} \DH\dh\TH\th\NG\ng\DJ\dj`,
    ], lines: [
      [[0, 0], "?q?`s'?g??h??b?", "ecrm1000", [0, 3.3325, 8.609, 16.1072, 18.8843, 22.8278, 28.9374, 34.4916, 39.4904, 48.3771, 52.8204, 58.3746, 66.1505, 69.483, 75.0372]],
      [[-31.771, 28.453], "a?b?c?x??2?3????????????", "ecrm1000", [0, 4.9988, 9.9976, 15.5518, 25.5493, 33.3252, 36.1023, 41.3788, 49.4324, 53.8757, 62.207, 68.5944, 76.9257, 79.7028, 82.7576, 85.5347, 91.6443, 99.2813, 104.2801, 110.5286, 116.0828, 123.9975, 129.5517, 137.1887]],
    ] },
    // OT1 accents TeX composes with \accent: utf8's ī is \=\i, ǎ \v a; the cedilla's own placement.
    { preamble: "", nodes: [String.raw`xīx ā \=\i\ ǎ \~e \v{g} \c{c}\c{k} \textit{ī\c{s}}`], lines: [
      [[0, 0], "x?xa?aegck?s", "cmr10 10:cmti10", [0, 5.2778, 8.0556, 16.6667, 25.0001, 31.1112, 39.4445, 47.2223, 55.5556, 60.0001, 68.6112, 71.6779]],
    ] },
    // T1 letters without a slot of their own (t1enc.def): \accent over the
    // letter, or over \i, and the ogonek set after it.
    { preamble: String.raw`\usepackage[T1]{fontenc}`, nodes: [String.raw`x\=a\=e\.e\v{a}\k{u}\~{u}x ā ī ū ē \=A\=E\.E \k{U} \textit{\=a\=e\k{u}} \textbf{ā}`], lines: [
      [[0, 0], "xaeeauuxa?ueAEEUaeua", "ecrm1000 16:ecti1000 19:ecbx1000", [0, 5.2765, 10.2753, 14.7186, 19.162, 24.1608, 29.715, 35.2692, 43.8782, 52.2095, 58.3191, 67.2058, 74.9817, 82.4799, 89.2838, 99.4202, 110.2509, 115.3607, 119.9596, 128.6574]],
    ] },
    // lmodern's \textquotesingle and \textasciigrave: its own TS1 faces (ts1-lmr10 and kin).
    { preamble: String.raw`\usepackage{lmodern}`, nodes: [String.raw`a\textquotesingle b\textasciigrave c \texttt{d\textquotesingle e} \textbf{f\textquotesingle} \textsf{g\textasciigrave}`], lines: [
      [[0, 0], "a'b`cd'ef'g`", "rm-lmr10 1:ts1-lmr10 2:rm-lmr10 3:ts1-lmr10 4:rm-lmr10 5:rm-lmtt10 6:ts1-lmtt10 7:rm-lmtt10 8:rm-lmbx10 9:ts1-lmbx10 10:rm-lmss10 11:ts1-lmss10", [0, 5, 7.7778, 13.3333, 18.3333, 26.1111, 31.3611, 36.6111, 45.1944, 48.7084, 55.2362, 60.2362]],
    ] },
  ] as const satisfies readonly { preamble: string; nodes: readonly string[]; lines: readonly TexLine[] }[])("sets text commands and accents where pdfLaTeX does ($preamble $nodes.0)", async ({ preamble, nodes, lines }) => {
    expectTexLines(await render(nodeDocument(preamble, nodes)), lines);
  });

  // lmodern's math fonts (lmmi, lmsy, lmex10 at 10pt at every size, the OT1
  // faces for operators and alphabets; lmmib, lmbsy and the bold faces in the
  // bold version, for amsbsy and for bm loaded after lmodern), or with
  // `nomath` Computer Modern's. Glyphs by baseline, from the node's first.
  it.each([
    { preamble: String.raw`\usepackage{lmodern}`, node: String.raw`$\sum_{i=1}^n a_i \int f \mathbf{A}\mathrm{d}\mathit{f}\mathsf{g}\mathtt{h}\mathcal{L}$`, lines: [
      [-0.5555, "R", "lmex10", [35.9583]],
      [0, "P", "lmex10", [0]],
      [2.4722, "n", "lmmi7", [10.5556]],
      [7.5001, "afAdfghL", "lmmi10 2:rm-lmbx10 3:rm-lmr10 4:rm-lmri10 5:rm-lmss10 6:rm-lmtt10 7:lmsy10", [25.6765, 44.2916, 50.2638, 58.9578, 64.5133, 69.3078, 74.4355, 79.6855]],
      [9, "i", "lmmi7", [30.9624]],
      [10.5001, "i=1", "lmmi7 1:rm-lmr7", [10.5556, 13.3849, 19.5239]],
    ] },
    { preamble: String.raw`\usepackage{lmodern}`, node: String.raw`\large $x^2 \sum \int$`, lines: [
      [-8.5556, "R", "lmex10", [25.9826]],
      [-8.0001, "P", "lmex10", [13.427]],
      [-4.3547, "2", "rm-lmr8", [6.677]],
      [0, "x", "lmmi12", [0]],
    ] },
    { preamble: String.raw`\usepackage{lmodern}\usepackage{bm}`, node: String.raw`\boldmath $x+\alpha\sum\mathbf{B}\mathit{c}$ \unboldmath $\bm{y}\boldsymbol{2}\bm{\le}$`, lines: [
      [-7.5001, "P", "lmex10", [30.1684]],
      [0, "x+?Bcy2?", "lmmib10 1:rm-lmbx10 2:lmmib10 3:rm-lmbx10 4:rm-lmbxi10 5:lmmib10 6:rm-lmbx10 7:lmbsy10", [0, 9.1458, 20.6453, 42.6407, 50.8212, 59.7976, 66.0708, 74.5985]],
    ] },
    { preamble: String.raw`\usepackage[nomath]{lmodern}`, node: String.raw`$x^2+y_i \alpha\Gamma \le \sin z \sum$`, lines: [
      [-7.5001, "P", "cmex10", [77.3743]],
      [-3.6289, "2", "cmr7", [5.7153]],
      [0, "x+y???sinz", "cmmi10 1:cmr10 2:cmmi10 4:cmr10 5:cmsy10 6:cmr10 9:cmmi10", [0, 12.4236, 22.4235, 30.6556, 37.0897, 46.1174, 56.6729, 60.6174, 63.3951, 70.6173]],
      [1.5, "i", "cmmi7", [27.3264]],
    ] },
  ] as const satisfies readonly { preamble: string; node: string; lines: readonly TexPageLine[] }[])("sets math in lmodern's math fonts where pdfLaTeX does ($node)", async ({ preamble, node, lines }) => {
    const glyphs = await render(nodeDocument(preamble, [node]));
    const first = glyphs[0] ?? { x: 0, y: 0 };
    expectTexPageLines(glyphs.map(glyph => ({ ...glyph, x: glyph.x - first.x, y: glyph.y - first.y })), lines);
  });
});

describe.skipIf(!haveFonts)("a Beamer deck that names pdfLaTeX", () => {
  withTexInstallation();

  const frameGlyphs = async (source: string, frameIndex: number) => {
    const prepared = prepareBeamerDocument(source);
    const render = await withTexGlyphOutlines(() => prepared.renderFrame({ frameIndex }));
    expect(render.diagnostics).toEqual([]);
    return buildNativeBeamerPageTrace(render, computerModernTexMetricProvider).glyphs.map(glyph => ({ font: glyph.fontName, x: glyph.x, y: glyph.y }));
  };

  it("sets its title page where pdfLaTeX does: the subtitle 0.25em below the title in cmss12's quad", async () => {
    expectTexPageLines(await frameGlyphs(deck(""), 0), [
      [89.2309, "ATitlewith\ufb00and\ufb01", "cmss12", [120.786, 134.8025, 144.419, 147.7357, 152.8273, 156.1439, 167.1104, 176.6936, 180.0102, 185.1018, 197.035, 209.9598, 216.7097, 223.943, 235.8761]],
      [106.3559, "Thesubtitle", "cmss10", [154.525, 161.9771, 167.6346, 176.1512, 180.3487, 186.0063, 191.6638, 195.6179, 198.2338, 202.1879, 204.8038]],
      [141.9101, "JaneDoe,JohnSmith", "cmss10", [130.8607, 136.0316, 141.2937, 146.9512, 155.4679, 163.3762, 169.1554, 174.0221, 180.7137, 185.8846, 191.3596, 197.0171, 206.3246, 212.408, 221.1072, 223.723, 227.6772]],
      [184.883, "1December2026", "cmss10", [141.8716, 150.9966, 158.905, 163.7716, 168.6383, 173.505, 182.2042, 188.1658, 193.0325, 200.4238, 205.8988, 211.3738, 216.8488]],
    ]);
  });

  it("sets a frame's text, lists, math, blocks and sizes where pdfLaTeX does", async () => {
    // Beamer's OT1 cmss at 10.95pt (cmss10), \textsc's cmcsc10, \tiny's cmss8 at 6pt;
    // sansmathaccent's letters and Beamer's \mathbf (cmss/b is cmssbx10).
    expectTexPageLines(await frameGlyphs(deck(""), 1), [
      [21.1359, "Frametitle", "cmss12", [8.5359, 16.1525, 20.9441, 27.694, 38.8439, 49.8104, 54.902, 58.2186, 63.3102, 66.6268]],
      [35.236, "Asubtitle", "cmss9", [8.5359, 17.7997, 21.3455, 26.1233, 30.901, 34.2413, 36.4496, 39.7898, 41.9981]],
      [93.7163, "Plaintextwithitalic,bold,SmallCaps,type'writerand", "cmss10 13:cmssi10 19:cmss10 20:cmssbx10 24:cmss10 25:cmcsc10 34:cmss10 35:cmtt10 46:cmss10", [28.4528, 35.4486, 38.0644, 43.3265, 45.9424, 55.2499, 59.204, 64.0707, 69.1199, 76.724, 84.2066, 86.8224, 90.7766, 100.0841, 102.6999, 106.6541, 111.9162, 114.532, 117.1478, 122.0145, 128.7062, 135.1849, 141.2075, 144.0058, 150.15, 156.8417, 163.5332, 171.7092, 178.4252, 184.0462, 193.8037, 202.4116, 209.1275, 215.2352, 220.2478, 226.9395, 232.6882, 238.4369, 244.1855, 249.9342, 255.6829, 261.4316, 267.1803, 272.929, 278.6777, 284.4264, 293.825, 299.0871, 304.7447]],
      [107.3163, "roman.", "cmr10 5:cmss10", [28.4528, 32.7415, 38.2165, 47.3415, 52.8165, 58.8999]],
      [122.6663, "I", "msam10", [36.3611]],
      [123.9163, "Firstitem“quoted”", "cmss10", [50.3528, 56.5883, 59.2041, 62.9454, 67.1428, 74.747, 77.3628, 81.317, 86.1837, 98.5328, 104.0079, 109.6654, 115.3229, 120.7979, 124.7521, 129.6187, 135.2762]],
      [136.5427, "2", "cmss8", [167.0315]],
      [139.2664, "I", "msam10", [36.3611]],
      [140.5164, "Seconditemwithmathx+α=B", "cmss10 18:mathkerncmssi10 19:cmss10 20:cmmi10 21:cmss10 22:cmssbx10", [50.3528, 56.4362, 61.3028, 66.1695, 71.6445, 77.302, 86.6095, 89.2254, 93.1795, 98.0462, 110.3954, 117.8779, 120.4937, 124.4479, 133.7554, 142.4546, 147.7167, 151.6708, 160.9784, 174.2149, 185.1649, 195.2517, 206.81]],
      [163.1164, "Blocktitle", "cmss12", [28.4528, 36.2513, 39.0151, 45.2164, 50.4386, 60.0565, 64.2995, 67.0634, 71.3064, 74.0702]],
      [176.7164, "Blockbodytextofbold,naïvecafé.", "cmss10 15:cmssbx10 19:cmss10", [28.4528, 35.7528, 38.3686, 44.1478, 49.0144, 58.0178, 63.9795, 69.7586, 75.4162, 84.1153, 88.0695, 92.9362, 97.9853, 105.5895, 111.0645, 118.8208, 125.2995, 131.322, 134.1204, 140.2646, 146.9562, 152.6138, 157.8759, 160.4917, 165.5409, 174.0575, 178.9242, 184.1863, 187.5321, 192.3988]],
      [197.2483, "smallfootnotetinylargeLargehuge", "cmss10 5:cmss9 13:cmss8 17:cmss12 27:cmss17", [28.4528, 32.2861, 40.2305, 45.0361, 47.425, 53.4639, 56.2902, 61.1722, 65.7971, 69.1374, 73.9151, 78.5401, 81.8803, 89.6414, 91.9435, 93.4644, 96.7561, 103.3436, 106.1074, 111.406, 115.399, 121.274, 130.1461, 137.7627, 144.1209, 148.9125, 155.9624, 165.879, 175.9142, 185.9494, 195.7012]],
    ]);
  });

  it("centres a frame's lines where pdfLaTeX does", async () => {
    expectTexPageLines(await frameGlyphs(deck(""), 2), [
      [102.0587, "Acentredframeoftextthatrunsovermorethanonelinesothat", "cmss10", [31.3981, 42.3482, 47.2148, 52.0815, 57.739, 61.6932, 65.4344, 70.3011, 79.6086, 82.9545, 86.6957, 91.9578, 100.657, 109.1737, 114.6487, 121.6445, 125.5987, 130.4654, 135.5145, 143.1187, 147.0729, 152.7304, 157.9925, 165.5966, 169.3379, 174.9954, 180.6529, 188.5004, 193.9754, 199.0246, 203.8913, 211.2825, 219.9817, 225.1526, 228.8938, 237.4105, 241.3647, 247.0222, 252.2843, 261.5918, 267.0668, 272.7243, 281.241, 283.8568, 286.4726, 292.1301, 300.6468, 304.8443, 313.9693, 317.9235, 323.581, 328.8431]],
      [115.6587, "itslinesarecentred:Ax,Wo.", "cmss10", [114.9224, 117.5383, 121.4924, 129.3399, 131.9557, 134.5716, 140.2291, 145.0958, 152.9432, 157.9012, 161.6424, 170.1591, 175.0258, 179.8924, 185.55, 189.5041, 193.2454, 198.1121, 203.7696, 211.6779, 218.9779, 224.0271, 230.7188, 240.7563, 246.2313]],
      [133.6587, "LargecentredAVATAR", "cmss12", [114.3486, 121.9651, 128.3234, 133.115, 140.1649, 151.1315, 157.398, 163.6646, 170.8979, 175.9895, 180.7811, 187.0476, 198.9808, 206.7307, 214.8723, 223.0138, 231.4554, 240.7719]],
    ]);
  });

  it("sets lmodern's frames in Latin Modern's Type 1 fonts where pdfLaTeX does", async () => {
    expectTexPageLines(await frameGlyphs(deck(String.raw`\usepackage{lmodern}`, false), 1), [
      [21.1359, "Frametitle", "rm-lmss12", [8.5359, 16.1518, 20.9433, 27.6933, 38.8437, 49.81, 54.9016, 58.2184, 63.31, 66.6268]],
      [35.236, "Asubtitle", "rm-lmss9", [8.5359, 17.7997, 21.3457, 26.1234, 30.901, 34.2413, 36.4496, 39.7899, 41.9982]],
      [93.6312, "Plaintextwithitalic,bold,SmallCaps,type'writerand", "rm-lmss10 13:rm-lmsso10 19:rm-lmss10 20:rm-lmssbx10 24:rm-lmss10 25:rm-lmcsc10 34:rm-lmss10 35:rm-lmtt10 46:rm-lmss10", [28.4528, 35.4487, 38.0647, 43.3267, 45.9426, 55.2501, 59.2041, 64.0709, 69.1199, 76.7239, 84.206, 86.822, 90.776, 100.0835, 102.6995, 106.6535, 111.9155, 114.5314, 117.1474, 122.0141, 128.7058, 135.1844, 141.2069, 144.0051, 150.1492, 156.8408, 163.5323, 171.7081, 178.4237, 184.0447, 193.8023, 202.4101, 209.1257, 215.2336, 220.2465, 226.9382, 232.6869, 238.4356, 244.1844, 249.9331, 255.6818, 261.4306, 267.1793, 272.928, 278.6768, 284.4255, 293.8242, 299.0862, 304.7437]],
      [107.2312, "roman.", "rm-lmr10 5:rm-lmss10", [28.4528, 32.7415, 38.2165, 47.3411, 52.8161, 58.8993]],
      [122.5812, "I", "msam10", [36.3611]],
      [123.8312, "Firstitem“quoted”", "rm-lmss10", [50.3528, 56.5883, 59.2042, 62.9455, 67.143, 74.747, 77.3629, 81.317, 86.1837, 98.5329, 103.7013, 109.3588, 115.0163, 120.4913, 124.4453, 129.3121, 134.9696]],
      [139.1812, "I", "msam10", [36.3611]],
      [140.4312, "Seconditem", "rm-lmss10", [50.3528, 56.4361, 61.3028, 66.1695, 71.6445, 77.302, 86.6095, 89.2255, 93.1795, 98.0462]],
      [163.0312, "Blocktitle", "rm-lmss12", [28.4528, 36.2512, 39.0153, 45.2172, 50.4392, 60.0573, 64.3003, 67.0643, 71.3073, 74.0713]],
      [176.6312, "Blockbodytextofbold,naïvecafé.", "rm-lmss10 15:rm-lmssbx10 19:rm-lmss10", [28.4528, 35.7531, 38.3691, 44.1482, 49.0149, 58.0184, 63.9801, 69.7592, 75.4167, 84.1157, 88.0698, 92.9365, 97.9855, 105.5895, 111.0645, 118.8183, 125.2969, 131.3194, 134.1176, 140.2617, 146.9533, 152.6108, 157.8728, 160.4887, 165.5378, 174.0545, 178.9212, 184.1832, 187.529, 192.3957]],
      [197.3762, "smallfootnotetinylargeLargehuge", "rm-lmss10 5:rm-lmss9 13:rm-lmss8 17:rm-lmss12 27:rm-lmss17", [28.4528, 32.2861, 40.2306, 45.0361, 47.4251, 53.4641, 56.2904, 61.1724, 65.7974, 69.1376, 73.9153, 78.5403, 81.8805, 89.6415, 91.9436, 93.4645, 96.7562, 103.3437, 106.1077, 111.4058, 115.3988, 121.2737, 130.1457, 137.7621, 144.1197, 148.9113, 155.9613, 165.8777, 175.9128, 185.9479, 195.6998]],
    ]);
  });

  const titlePage = (author: string, institute: string) => `${MAGIC}\\documentclass{beamer}
\\title{Title}
\\author{${author}}
\\institute{${institute}}
\\date{1 December 2026}
\\begin{document}
\\begin{frame}
  \\titlepage
\\end{frame}
\\end{document}`;

  it.each([
    // \and is \quad between authors and \\[1em] between institutes (beamer's \beamer@andtitle and \beamer@andinst).
    { author: String.raw`Jane Doe \and John Smith`, institute: String.raw`Inst A \and Inst B`, lines: [
      [86.9812, "Title", "cmss12", [168.2937, 177.9103, 181.2269, 186.3185, 189.6351]],
      [122.5354, "JaneDoeJohnSmith", "cmss10", [126.9066, 132.0774, 137.3395, 142.997, 151.5137, 159.4221, 165.2012, 184.6679, 189.8388, 195.3138, 200.9713, 210.2788, 216.3621, 225.0613, 227.6772, 231.6313]],
      [145.0909, "InstA", "cmss8", [171.3087, 173.6698, 178.0587, 181.3171, 187.22]],
      [163.091, "InstB", "cmss8", [171.3087, 173.6698, 178.0587, 181.3171, 187.22]],
      [187.6952, "1December2026", "cmss10", [141.8716, 150.9966, 158.905, 163.7716, 168.6383, 173.505, 182.2042, 188.1658, 193.0325, 200.4238, 205.8988, 211.3738, 216.8488]],
    ] },
    // \\[1em] and \\[2ex] in the institute's font (cmss8 at 8pt), not the frame's.
    { author: String.raw`Jane Doe \and John Smith`, institute: String.raw`Inst A\\ Inst B\\[1em] Inst C\\[2ex] Inst D`, lines: [
      [75.3762, "Title", "cmss12", [168.2937, 177.9103, 181.2269, 186.3185, 189.6351]],
      [110.9304, "JaneDoeJohnSmith", "cmss10", [126.9066, 132.0774, 137.3395, 142.997, 151.5137, 159.4221, 165.2012, 184.6679, 189.8388, 195.3138, 200.9713, 210.2788, 216.3621, 225.0613, 227.6772, 231.6313]],
      [133.486, "InstA", "cmss8", [171.3087, 173.6698, 178.0587, 181.3171, 187.22]],
      [142.986, "InstB", "cmss8", [171.3087, 173.6698, 178.0587, 181.3171, 187.22]],
      [160.9861, "InstC", "cmss8", [171.4267, 173.7879, 178.1768, 181.4352, 187.338]],
      [177.5972, "InstD", "cmss8", [171.0725, 173.4337, 177.8226, 181.081, 186.9839]],
      [202.2014, "1December2026", "cmss10", [141.8716, 150.9966, 158.905, 163.7716, 168.6383, 173.505, 182.2042, 188.1658, 193.0325, 200.4238, 205.8988, 211.3738, 216.8488]],
    ] },
  ] as const satisfies readonly { author: string; institute: string; lines: readonly TexPageLine[] }[])("sets \\and and the institute's line breaks on the title page where pdfLaTeX does ($institute)", async ({ author, institute, lines }) => {
    expectTexPageLines(await frameGlyphs(titlePage(author, institute), 0), lines);
  });

  const mathFrame = (theme: string) => `${MAGIC}\\documentclass{beamer}
\\usepackage{lmodern}
${theme}
\\begin{document}
\\begin{frame}
  Math $x^2 + \\alpha \\le \\sin z$, $\\sum_{i=1}^n a_i \\int f$ and $\\mathrm{d}\\mathcal{L}$.
  \\[ \\frac{a}{b} \\ne \\mathbf{A} \\]
\\end{frame}
\\end{document}`;

  it.each([
    // Beamer's own math letters and operators in lmss, the rest in lmodern's math fonts.
    { theme: "", lines: [
      [89.2962, "R", "lmex10", [166.0572]],
      [89.8518, "P", "lmex10", [129.2196]],
      [93.0184, "n", "rm-lmsso8", [139.7751]],
      [93.6157, "2", "rm-lmss8", [62.7417]],
      [97.5893, "Mathx+??sinz,afanddL.", "rm-lmss10 4:rm-lmsso10 5:rm-lmss10 6:lmmi10 7:lmsy10 8:rm-lmss10 11:rm-lmsso10 12:rm-lmss10 13:rm-lmsso10 15:rm-lmss10 18:rm-lmr10 19:lmsy10 20:rm-lmss10", [28.4528, 38.034, 43.296, 47.25, 56.5575, 69.925, 80.8751, 90.962, 102.5203, 106.7178, 109.3338, 116.8162, 122.5279, 155.7156, 174.5488, 183.9189, 189.1809, 194.8384, 204.1459, 210.2291, 217.7816]],
      [99.2318, "i", "rm-lmsso8", [160.9777]],
      [100.3519, "i=1", "rm-lmsso8 1:rm-lmss8", [139.7751, 142.5297, 149.1407]],
      [117.2438, "a", "rm-lmsso10", [168.0307]],
      [124.6515, "6=A", "lmsy10 1:rm-lmss10 2:rm-lmssbx10", [178.1016, 178.1016, 189.6601]],
      [132.1627, "b", "rm-lmsso10", [167.7056]],
    ] },
    // The serif theme with lmodern: no Beamer replacements, lmodern's math throughout.
    { theme: String.raw`\usefonttheme{serif}`, lines: [
      [89.3449, "R", "lmex10", [169.2503]],
      [89.9005, "P", "lmex10", [131.6078]],
      [93.0671, "n", "lmmi8", [142.1634]],
      [93.6644, "2", "rm-lmr8", [64.2155]],
      [97.638, "Mathx+??sinz,afanddL.", "rm-lmr10 4:lmmi10 5:rm-lmr10 6:lmmi10 7:lmsy10 8:rm-lmr10 11:lmmi10 12:rm-lmr10 13:lmmi10 15:rm-lmr10 19:lmsy10 20:rm-lmr10", [28.4528, 38.4906, 43.9656, 48.2241, 57.9573, 71.3988, 82.349, 92.4359, 103.9942, 108.3134, 111.355, 119.3423, 124.9162, 158.2433, 177.7419, 187.9315, 193.4065, 199.4898, 209.223, 215.3063, 222.8587]],
      [99.2805, "i", "lmmi8", [164.0314]],
      [100.4006, "i=1", "lmmi8 1:rm-lmr8", [142.1634, 145.0574, 151.6683]],
      [117.1707, "a", "lmmi10", [167.1437]],
      [124.5785, "6=A", "lmsy10 1:rm-lmr10 2:rm-lmbx10", [177.1733, 177.1733, 188.7318]],
      [132.0896, "b", "lmmi10", [167.688]],
    ] },
  ] as const satisfies readonly { theme: string; lines: readonly TexPageLine[] }[])("sets lmodern's math where pdfLaTeX does ($theme)", async ({ theme, lines }) => {
    expectTexPageLines(await frameGlyphs(mathFrame(theme), 0), lines);
  });
});

// Without a TeX installation, or where the document names no engine, the
// text keeps the vendored fonts: EC under T1, Latin Modern's OpenType faces
// in OT1.
describe("text in the vendored fonts", () => {
  const render = async (source: string) => {
    const result = await withTexGlyphOutlines(() => renderTikzToSvgAsync(source));
    return { glyphs: svgGlyphs(svgMarkup(result)), diagnostics: result.semantic.diagnostics };
  };
  const frame = async (source: string, frameIndex: number) => {
    const prepared = prepareBeamerDocument(source);
    const render = await withTexGlyphOutlines(() => prepared.renderFrame({ frameIndex }));
    return { glyphs: buildNativeBeamerPageTrace(render, computerModernTexMetricProvider).glyphs.map(glyph => ({ font: glyph.fontName, x: glyph.x, y: glyph.y })), diagnostics: render.diagnostics };
  };

  it("sets T1 text in EC fonts where pdfLaTeX does, with the boundary kern after a closing quote and \\Huge's declared sizes", async () => {
    // No engine named: T1 is pdfLaTeX's EC fonts all the same. The node ending in ''
    // keeps ecrm's kern against its boundary character (0.83pt), \textbf after "of"
    // the italic correction of f, and 30pt is ecrm2986 at 29.86pt.
    expectTexLines((await render(tikzDocument(String.raw`\usepackage[T1]{fontenc}`, ""))).glyphs, [
      [[0, 0], "Ax", "ecrm1000", [0, 7.4982]],
      [[0, 12], "Ax", "ecrm1000", [0, 7.4982]],
      [[0, 24.001], "Ax", "ecrm1000", [0, 7.4982]],
      [[61.86, 11.056], "It’sBoldittt'xSansCapsnaïvecafé“q”", "ecrm1000 4:ecbx1000 8:ecti1000 10:ectt1000 14:ecss1000 18:eccc1000 22:ecrm1000", [0, 3.6102, 7.4982, 10.2753, 17.5513, 25.7298, 31.4784, 34.6721, 44.3919, 47.4579, 55.0602, 60.3089, 65.5576, 70.8063, 79.3875, 84.9417, 89.7461, 94.9115, 102.0764, 109.9356, 116.0675, 121.6439, 129.5531, 135.1073, 140.106, 143.4386, 148.4373, 156.2132, 160.6566, 165.6554, 168.7102, 176.4861, 179.8186, 185.0951]],
      [[-0.704, 71.629], "ofHuge", "ecrm2488 2:ecbx2488", [0, 11.3602, 27.1548, 47.5146, 61.9879, 75.0139]],
      [[118.285, 72.839], "Thirty", "ecrm2986", [0, 19.4861, 34.4715, 41.9557, 52.4404, 62.1749]],
    ]);
  });

  it("hyphenates no typewriter text, whose \\hyphenchar is -1 in T1 too", async () => {
    // t1cmtt.fd: the preview set "interna-tionaliza-tion" in ectt1000.
    const source = String.raw`\documentclass{standalone}
\usepackage[T1]{fontenc}
\usepackage{tikz}
\begin{document}
\begin{tikzpicture}
\node[draw,text width=2cm] at (0,0) {\texttt{internationalization representation} manuscript};
\end{tikzpicture}
\end{document}`;
    expectTexLines((await render(source)).glyphs, [
      [[0, 0], "internationalization", "ectt1000", [0, 5.2487, 10.4974, 15.7462, 20.9949, 26.2436, 31.4923, 36.741, 41.9897, 47.2385, 52.4872, 57.7359, 62.9846, 68.2333, 73.4821, 78.7308, 83.9795, 89.2282, 94.4769, 99.7256]],
      [[0, 12], "representation", "ectt1000", [0, 5.2487, 10.4974, 15.7462, 20.9949, 26.2436, 31.4923, 36.741, 41.9897, 47.2385, 52.4872, 57.7359, 62.9846, 68.2333]],
      [[0, 24], "manuscript", "ecrm1000", [0, 8.3313, 13.3301, 18.6066, 24.1608, 28.1042, 32.5476, 36.4633, 39.2404, 44.7946]],
    ]);
  });

  it("keeps LuaLaTeX's Latin Modern OpenType faces where the document names no engine", async () => {
    // The preview's rendering before pdfLaTeX's fonts were added, unchanged.
    expectTexLines((await render(tikzDocument("", ""))).glyphs, [
      [[0, 0], "Ax", "lmroman10-regular", [0, 7.5]],
      [[0, 12], "Ax", "lmroman10-regular", [0, 7.5]],
      [[0, 24], "Ax", "lmroman10-regular", [0, 7.5]],
      [[61.3251, 11.03], "It’sBoldittt'xSansCapsnaïvecafé“q”", "lmroman10-regular 4:lmroman10-bold 8:lmroman10-italic 10:lmmono10-regular 14:lmsans10-regular 18:lmromancaps10-regular 22:lmroman10-regular", [0, 3.61, 7.5, 10.28, 17.55, 25.73, 31.48, 34.67, 44.39, 47.46, 54.72, 59.97, 65.22, 70.47, 79.05, 84.61, 89.42, 94.59, 101.75, 109.61, 115.74, 121.32, 129.23, 134.79, 139.79, 142.57, 147.57, 155.34, 159.78, 164.78, 167.84, 175.61, 180.33, 185.61]],
      [[-2.3288, 71.558], "ofHuge", "lmroman17-regular 2:lmroman12-bold", [0, 11.4199, 25.8006, 47.695, 63.245, 77.2524]],
      [[117.5501, 72.6905], "Thirty", "lmroman17-regular", [0, 20.04, 35.37, 42.87, 53.49, 63.33]],
    ]);
  });
  it("keeps LuaLaTeX's Latin Modern OpenType faces where the deck names no engine", async () => {
    // The preview's rendering before pdfLaTeX's fonts were added, unchanged.
    expectTexPageLines((await frame(deck("", true, ""), 1)).glyphs, [
      [21.1423, "Frametitle", "lmsans12-regular", [8.5359, 16.1535, 20.9487, 27.7023, 38.8479, 49.8063, 54.9039, 58.2159, 63.3135, 66.6255]],
      [35.2423, "Asubtitle", "lmsans9-regular", [8.5359, 17.8059, 21.3519, 26.1309, 30.9099, 34.2489, 36.4539, 39.7929, 41.9979]],
      [93.6026, "Plaintextwithitalic,bold,SmallCaps,type'writerand", "lmsans10-regular 13:lmsans10-oblique 19:lmsans10-regular 20:lmsans10-bold 24:lmsans10-regular 25:lmromancaps10-regular 34:lmsans10-regular 35:lmmono10-regular 46:lmsans10-regular", [28.4528, 35.4498, 38.0669, 43.3338, 45.9509, 55.2584, 59.2113, 64.0731, 69.1211, 76.7204, 84.1992, 86.8163, 90.7692, 100.0767, 102.6938, 106.6467, 111.9137, 114.5307, 117.1478, 122.0096, 128.7, 135.1824, 141.2049, 144.0081, 150.1511, 156.8415, 163.532, 171.7116, 178.424, 184.0413, 193.7978, 202.4045, 209.1168, 215.2269, 220.242, 226.9325, 232.6812, 238.43, 244.1787, 249.9275, 255.6762, 261.425, 267.1737, 272.9225, 278.6712, 284.42, 293.8151, 299.082, 304.7432]],
      [107.2026, "roman.", "lmroman10-regular 5:lmsans10-regular", [28.4528, 32.7452, 38.2202, 47.3415, 52.8165, 58.9047]],
      [122.5526, "I", "msam10", [36.3611]],
      [123.8026, "Firstitem“quoted”", "lmsans10-regular", [50.3528, 56.5833, 59.2004, 62.9453, 67.1391, 74.7384, 77.3555, 81.3084, 86.1702, 98.5109, 103.6793, 109.3404, 115.0016, 120.4766, 124.4295, 129.2913, 134.9525]],
      [136.429, "2", "lmsans8-regular", [167.0579]],
      [139.1526, "I", "msam10", [36.3611]],
      [140.4026, "Seconditemwithmathx+α=B", "lmsans10-regular 18:lmsans10-oblique 19:cmss10 20:cmmi10 21:cmss10 22:lmsans10-bold", [50.3528, 56.441, 61.3028, 66.1646, 71.6396, 77.3007, 86.6082, 89.2253, 93.1782, 98.04, 110.3807, 117.8595, 120.4766, 124.4295, 133.737, 142.4313, 147.6983, 151.6512, 160.9587, 174.2392, 185.1892, 195.2762, 206.8346]],
      [163.0026, "Blocktitle", "lmsans12-regular", [28.4528, 36.2528, 39.0128, 45.2168, 50.4368, 60.0488, 64.2968, 67.0568, 71.3048, 74.0648]],
      [176.6026, "Blockbodytextofbold,naïvecafé.", "lmsans10-regular 15:lmsans10-bold 19:lmsans10-regular", [28.4528, 35.7564, 38.3735, 44.1551, 49.0169, 58.0178, 63.9855, 69.7671, 75.4283, 84.1226, 88.0755, 92.9373, 97.9853, 105.5846, 111.0596, 118.0566, 124.539, 130.5615, 133.3647, 139.5077, 146.1981, 151.8593, 157.1262, 159.7433, 164.7912, 173.2994, 178.1612, 183.4281, 186.7788, 191.6406]],
      [197.2409, "smallfootnotetinylargeLargehuge", "lmsans10-regular 5:lmsans9-regular 13:lmsans8-regular 17:lmsans12-regular 27:lmsans17-regular", [28.4528, 32.2828, 40.2228, 45.0328, 47.4228, 53.4591, 56.2851, 61.1721, 65.7981, 69.1371, 73.9161, 78.5421, 81.8811, 89.6404, 91.9444, 93.4624, 96.7564, 103.3428, 106.1028, 111.4068, 115.4028, 121.2828, 130.1491, 137.7667, 144.1315, 148.9267, 155.9827, 165.8931, 175.9313, 185.9694, 195.7172]],
    ]);
  });
  it("keeps Latin Modern where there is no TeX installation to read pdfLaTeX's fonts from, and says so at the magic comment", async () => {
    const tikz = await render(tikzDocument(""));
    expect(new Set(tikz.glyphs.map(glyph => glyph.font))).toContain("lmroman10-regular");
    expect(tikz.glyphs.some(glyph => /^cm/u.test(glyph.font))).toBe(false);
    expect(tikz.diagnostics.map(diagnostic => [diagnostic.code, diagnostic.message, tikzDocument("").slice(diagnostic.span.from, diagnostic.span.to)])).toEqual([
      ["tex-font-unavailable", "pdfLaTeX's text fonts are not available to this preview, which reads them from a TeX installation; Latin Modern is used instead.", "% !TEX program = pdflatex"],
    ]);
    // A deck keeps its Latin Modern rendering (math included), as one that names no engine.
    const deckFrame = await frame(deck(""), 1);
    expect(deckFrame.diagnostics.map(diagnostic => [diagnostic.code, deck("").slice(diagnostic.span?.from, diagnostic.span?.to)]))
      .toEqual([["beamer-font-unavailable", "% !TEX program = pdflatex"]]);
    expect(deckFrame.glyphs).toEqual((await frame(deck("", true, ""), 1)).glyphs);
    // lmodern's math stays in Computer Modern's math fonts.
    const lmodernDeck = deck(String.raw`\usepackage{lmodern}`);
    expect((await frame(lmodernDeck, 1)).glyphs).toEqual((await frame(lmodernDeck.replace(MAGIC, ""), 1)).glyphs);
  });
});
