import { beforeAll, describe, expect, it } from "vitest";
import { buildNativeBeamerPageTrace } from "../scripts/lib/beamer-frame-compare.mjs";
import { prepareBeamerDocument, scanBeamerDocument } from "../packages/core/src/beamer/index.js";
import { scanBeamerLanguageSetup } from "../packages/core/src/beamer/theme/fontenc.js";
import { loadAllEncodedTexFonts } from "../packages/core/src/text/tex/fonts/encoded-fonts.js";
import { loadAllTexGlyphOutlines, withTexGlyphOutlines } from "../packages/core/src/text/tex/fonts/glyph-outlines.js";
import { loadTexLanguageHyphenation, texLanguageHyphenator } from "../packages/core/src/text/knuth-plass/languages/registry.js";
import { computerModernTexMetricProvider, texLength } from "../packages/core/src/text/tex/index.js";
import { texRightBoundaryKern } from "../packages/core/src/text/tex/shaping/shape.js";

const deck = (preamble: string, body = "Привет") => String.raw`\documentclass{beamer}
${preamble}
\begin{document}
\begin{frame}{Заголовок слайда}
  ${body}
\end{frame}
\end{document}`;

const setup = (preamble: string) => scanBeamerLanguageSetup(scanBeamerDocument(deck(preamble)));

describe("a Beamer preamble's text encoding and language", () => {
  // Each case was checked with \fontname\font in TeX Live 2023's pdfLaTeX
  // and LuaLaTeX (issue #47).
  it("selects T2A for fontenc or for babel's Cyrillic languages under pdfLaTeX", () => {
    expect(setup(String.raw`\usepackage[T2A]{fontenc}\usepackage[utf8]{inputenc}\usepackage[russian]{babel}`)).toMatchObject({
      textEncoding: { encoding: "T2A", romanOnly: false }, frenchSpacing: true, hyphenation: "ru-t2a",
    });
    // babel loads T2A for Russian when fontenc did not.
    expect(setup(String.raw`\usepackage[russian]{babel}`).textEncoding?.encoding).toBe("T2A");
    expect(setup(String.raw`\usepackage[belarusian]{babel}`)).toMatchObject({ textEncoding: { encoding: "T2A" }, frenchSpacing: true, hyphenation: null });
    expect(setup(String.raw`\usepackage[T2A]{fontenc}`)).toMatchObject({ textEncoding: { encoding: "T2A" }, frenchSpacing: false });
  });

  it("takes fontenc's last option, unless babel's main language is Cyrillic", () => {
    expect(setup(String.raw`\usepackage[T2A,T1]{fontenc}`).textEncoding?.encoding).toBe("T1");
    expect(setup(String.raw`\usepackage[T2A,T1]{fontenc}\usepackage[russian]{babel}`).textEncoding?.encoding).toBe("T2A");
    expect(setup(String.raw`\usepackage[T2A,T1]{fontenc}\usepackage[russian,english]{babel}`)).toMatchObject({
      textEncoding: { encoding: "T1" }, frenchSpacing: false, hyphenation: null,
    });
  });

  it("leaves Latin Modern's T1 to the Latin Modern faces, and makes T2A all cmr with lmodern", () => {
    expect(setup(String.raw`\usepackage[T1]{fontenc}\usepackage{lmodern}`).textEncoding).toBeNull();
    expect(setup(String.raw`\usepackage{lmodern}\usepackage[T2A]{fontenc}\usepackage[russian]{babel}`).textEncoding)
      .toMatchObject({ encoding: "T2A", romanOnly: true });
  });

  it("uses no 8-bit encoding under LuaLaTeX or XeLaTeX, which look glyphs up by Unicode", () => {
    expect(setup(String.raw`% !TEX program = lualatex
\usepackage[T2A]{fontenc}\usepackage[russian]{babel}`)).toMatchObject({ textEncoding: null, frenchSpacing: true, hyphenation: "ru" });
    expect(setup(String.raw`\usepackage{fontspec}\usepackage[T1]{fontenc}`).textEncoding).toBeNull();
  });
});

describe("a T2A Beamer frame", () => {
  beforeAll(async () => {
    await Promise.all([loadAllEncodedTexFonts(), loadAllTexGlyphOutlines(), loadTexLanguageHyphenation("ru-t2a")]);
  });

  it("sets its text where pdfLaTeX does", async () => {
    const source = deck(String.raw`\usepackage[T2A]{fontenc}
\usepackage[utf8]{inputenc}
\usepackage[russian]{babel}`, String.raw`Привет, мир! Съешь же ещё этих мягких французских булок, да выпей чаю.
  \begin{itemize}
    \item \textbf{Жирный} и \emph{курсив}
    \item \texttt{моноширинный} text
  \end{itemize}`);
    const prepared = prepareBeamerDocument(source);
    const render = await withTexGlyphOutlines(() => prepared.renderFrame({ frameIndex: 0 }));
    expect(render.diagnostics).toEqual([]);
    const glyphs = buildNativeBeamerPageTrace(render, computerModernTexMetricProvider).lines.flatMap(line => line.glyphs)
      .sort((left, right) => Math.abs(left.y - right.y) > 0.5 ? left.y - right.y : left.x - right.x);
    // latex + dvitype on the same deck: font, and position in pt from the page's top left.
    const tex = [
      { index: 0, font: "lass1440", char: "З", x: 8.53591, y: 21.29531 },
      { index: 15, font: "lass1095", char: "П", x: 28.45275, y: 108.83042 },
      // babel's Russian \frenchspacing: no extra space after "," or "!".
      { index: 22, font: "lass1095", char: "м", x: 67.98979, y: 108.83042 },
      { index: 26, font: "lass1095", char: "С", x: 93.51524, y: 108.83042 },
      { index: 64, font: "lass1095", char: "а", x: 330.52932, y: 108.83042 },
      { index: 66, font: "lass1095", char: "ы", x: 33.66606, y: 122.43043 },
      { index: 73, font: "lass1095", char: ".", x: 79.88105, y: 122.43043 },
      { index: 79, font: "lasx1095", char: "ы", x: 82.53059, y: 139.03044 },
      { index: 91, font: "latt1095", char: "н", x: 61.66955, y: 155.63044 },
    ];
    expect(glyphs).toHaveLength(105);
    for (const expected of tex) {
      const glyph = glyphs[expected.index];
      expect({ font: glyph?.fontName, char: String.fromCodePoint(glyph?.code ?? 0) }).toEqual({ font: expected.font, char: expected.char });
      expect(Math.abs((glyph?.x ?? 0) - expected.x)).toBeLessThan(5e-4);
      expect(Math.abs((glyph?.y ?? 0) - expected.y)).toBeLessThan(5e-4);
    }
  });
});

describe("a T1 Beamer frame with quotes and math", () => {
  beforeAll(async () => {
    await Promise.all([loadAllEncodedTexFonts(), loadAllTexGlyphOutlines()]);
  });

  it("kerns a closing quote against the EC fonts' boundary character", () => {
    // ecss1095.tfm: (BOUNDARYCHAR O 27), and the quotes' programs end in (KRN O 27 R 0.082802).
    const font = computerModernTexMetricProvider.resolveFont({ fontId: "ecss1095", atPt: texLength(10.95) });
    expect(texRightBoundaryKern(font, 0x201d)).toBeCloseTo(0.082802 * 10.95, 4);
    expect(texRightBoundaryKern(font, 0x201c)).toBeCloseTo(0.082802 * 10.95, 4);
    expect(texRightBoundaryKern(font, "x".codePointAt(0) ?? 0)).toBe(0);
  });

  // latex + dvitype: font, and position in pt from the page's top left.
  it.each([
    // sansmathaccent sets Beamer's math letters in OT1/mathkerncmss/m/sl
    // (cmssi's metrics), not in T1's ecsi, and TeX ends each word with the
    // boundary kern (0.90667pt after the closing quote).
    { theme: "", tex: [
      ["ecss1095", "\u201d", 65.49948, 128.62851], ["ecss1095", "f", 73.65952, 128.62851],
      ["mathkerncmssi10", "f", 93.7572, 128.62851], ["cmss10", "=", 117.09123, 128.62851],
      ["mathkerncmssi10", "a", 128.64954, 128.62851], ["mathkerncmssi8", "n", 133.91164, 131.33553],
      ["ecss0800", "2", 134.01901, 124.65485], ["cmss10", "^", 153.13548, 128.62851],
      ["mathkerncmssi10", "y", 152.31715, 128.62851], ["mathkerncmssi10", "Q", 182.20154, 128.62851],
      ["mathkerncmssi10", "b", 211.51772, 128.62851], ["ecss1095", ".", 237.15424, 128.62851],
    ] },
    // The serif theme makes \mathfamilydefault cmr, and Beamer then replaces no math fonts.
    { theme: String.raw`\usefonttheme{serif}`, tex: [
      ["cmmi10", "f", 96.20529, 128.68117], ["cmmi10", "x", 107.00325, 128.68117],
      ["cmr10", "=", 120.56143, 128.68117], ["cmmi10", "a", 132.11974, 128.68117],
      ["cmr8", "2", 137.90779, 124.7075], ["cmmi8", "n", 137.90779, 131.38818],
      ["cmmi10", "y", 156.94853, 128.68117], ["cmmi10", "Q", 187.51176, 128.68117],
      ["cmmi10", "b", 216.59686, 128.68117], ["ecrm1095", ".", 241.86304, 128.68117],
    ] },
  ] as const)("sets its text and math letters where pdfLaTeX does ($theme)", async ({ theme, tex }) => {
    const source = String.raw`\documentclass{beamer}
\usepackage[T1]{fontenc}${theme}
\begin{document}
\begin{frame}{Title}
  ${"``"}Quoted'' fox, $f(x)=a_n^2+\hat{y}$ and $Q\alpha+b$ end.
\end{frame}
\end{document}`;
    const prepared = prepareBeamerDocument(source);
    const render = await withTexGlyphOutlines(() => prepared.renderFrame({ frameIndex: 0 }));
    expect(render.diagnostics).toEqual([]);
    const glyphs = buildNativeBeamerPageTrace(render, computerModernTexMetricProvider).lines.flatMap(line => line.glyphs);
    expect(glyphs).toHaveLength(39);
    for (const [font, char, x, y] of tex) {
      const glyph = glyphs.find(candidate => candidate.fontName === font && String.fromCodePoint(candidate.code) === char);
      expect(glyph, `${char} in ${font}`).toBeDefined();
      expect(Math.abs((glyph?.x ?? 0) - x)).toBeLessThan(1e-3);
      expect(Math.abs((glyph?.y ?? 0) - y)).toBeLessThan(1e-3);
    }
  });
});

describe("Beamer's math alphabets and small sizes", () => {
  beforeAll(async () => {
    await Promise.all([loadAllEncodedTexFonts(), loadAllTexGlyphOutlines()]);
  });

  const glyphsOf = async (preamble: string, body: string) => {
    const prepared = prepareBeamerDocument(String.raw`\documentclass{beamer}
${preamble}
\begin{document}
\begin{frame}${body}\end{frame}
\end{document}`);
    const render = await withTexGlyphOutlines(() => prepared.renderFrame({ frameIndex: 0 }));
    expect(render.diagnostics).toEqual([]);
    return buildNativeBeamerPageTrace(render, computerModernTexMetricProvider).lines.flatMap(line => line.glyphs);
  };

  it("sets T1 alphabets in the EC faces and \\tiny in ecss0600, where pdfLaTeX does", async () => {
    // beamerbasefont.sty: \mathit is \encodingdefault/\mathfamilydefault/m/it
    // (ecsi, with its ff ligature), \mathbf T1/cmss/b/n, which T1 lacks
    // (ecss), \mathsf and \mathtt the sans and typewriter families; its
    // T1/cmss shapes have a face per size (ecss0600 for \tiny, ecss0500 at
    // 5pt). The preview used cmti10, ecsx, cmss10, cmtt8 and ecss0800, 1.0pt
    // short after \mathit{diff} and 3.9pt after the \tiny line.
    const glyphs = await glyphsOf(String.raw`\usepackage[T1]{fontenc}`, String.raw`{Title}
  Text $\mathit{diff}+\mathrm{d}x_{\mathit{ab}_{\mathit{cd}}}+\mathbf{v}+\mathsf{A}_{\mathtt{t}}$ end.

  {\tiny Tiny $x^{2^{3}}$ text.}
`);
    expect(glyphs).toHaveLength(40);
    // latex + dvitype: font, character, and position in pt from the page's
    // top left (the trace numbers the ff ligature 11, as OT1 does).
    const tex = [
      ["ecsi1095", "d", 52.35284, 123.81697], ["ecsi1095", "\u000b", 60.51266, 123.81697],
      ["cmss10", "+", 71.74678, 123.81697], ["ecrm1095", "d", 82.69676, 123.81697],
      ["ecsi0800", "a", 93.79432, 125.73837], ["ecsi0600", "c", 102.5178, 127.32943],
      ["ecss1095", "v", 124.27151, 123.81697], ["ecss1095", "A", 142.79246, 123.81697],
      ["ectt0800", "t", 150.00619, 125.45945], ["ecss1095", ".", 174.39944, 123.81697],
      ["ecss0600", "T", 28.45275, 137.41697], ["mathkerncmssi8", "x", 44.20457, 137.41697],
      ["ecss0500", "2", 47.6912, 134.89917], ["ecss0500", "3", 50.89331, 132.8814],
      ["ecss0600", ".", 68.92248, 137.41697],
    ] as const;
    for (const [font, char, x, y] of tex) {
      const glyph = glyphs.find(candidate => candidate.fontName === font && String.fromCodePoint(candidate.code) === char);
      expect(glyph, `${char} in ${font}`).toBeDefined();
      expect(Math.abs((glyph?.x ?? 0) - x)).toBeLessThan(1e-3);
      expect(Math.abs((glyph?.y ?? 0) - y)).toBeLessThan(1e-3);
    }
  });

  const alphabets = String.raw`$\mathit{ab}_{\mathit{c}_{\mathit{d}}}\mathsf{e}_{\mathsf{g}_{\mathsf{h}}}\mathtt{k}_{\mathtt{m}}\mathbf{n}_{\mathbf{p}}$`;
  // Each character's font and size: latex + dvitype for T2A, lualatex's
  // \showbox and its DVI's font definitions for Latin Modern (TU/lmss/m/it is
  // lmss/m/sl, TU/lmr/b/n lmromandemi10, one design at every size).
  it.each([
    { setup: "T2A", preamble: String.raw`\usepackage[T2A]{fontenc}`, tex: [
      ["a", "lasi1095", 10.95], ["c", "lasi0800", 8], ["d", "lasi0600", 6], ["e", "lass1095", 10.95], ["g", "lass0800", 8], ["h", "lass0600", 6],
      ["k", "latt1095", 10.95], ["m", "latt0800", 8], ["n", "lass1095", 10.95], ["p", "lass0800", 8],
    ] },
    { setup: "Latin Modern", preamble: "", tex: [
      ["a", "lmsans10-oblique", 10.95], ["c", "lmsans8-oblique", 8], ["d", "lmsans8-oblique", 6], ["e", "lmsans10-regular", 10.95], ["g", "lmsans8-regular", 8],
      ["h", "lmsans8-regular", 6], ["k", "lmmono10-regular", 10.95], ["m", "lmmono8-regular", 8], ["n", "lmsans10-bold", 10.95], ["p", "lmsans10-bold", 8],
    ] },
    { setup: "Latin Modern, serif theme", preamble: String.raw`\usefonttheme{serif}`, tex: [
      ["a", "lmroman10-italic", 10.95], ["c", "lmroman8-italic", 8], ["d", "lmroman7-italic", 6], ["e", "lmsans10-regular", 10.95], ["g", "lmsans8-regular", 8],
      ["h", "lmsans8-regular", 6], ["k", "lmmono10-regular", 10.95], ["m", "lmmono8-regular", 8], ["n", "lmromandemi10-regular", 10.95], ["p", "lmromandemi10-regular", 8],
    ] },
  ] as const)("sets \\mathit, \\mathsf, \\mathtt and \\mathbf in Beamer's alphabets ($setup)", async ({ preamble, tex }) => {
    const glyphs = await glyphsOf(preamble, alphabets);
    expect(tex.map(([char]) => {
      const glyph = glyphs.find(candidate => String.fromCodePoint(candidate.code) === char);
      return [char, glyph?.fontName, glyph?.fontSize];
    })).toEqual(tex);
  });

  const expectTexGlyphs = (glyphs: readonly { fontName: string; code: number; x: number; y: number }[], tex: readonly (readonly [string, string, number, number])[]) => {
    expect(glyphs).toHaveLength(tex.length);
    for (const [font, char, x, y] of tex) {
      const glyph = glyphs.find(candidate => candidate.fontName === font && String.fromCodePoint(candidate.code) === char);
      expect(glyph, `${char} in ${font}`).toBeDefined();
      expect(Math.abs((glyph?.x ?? 0) - x)).toBeLessThan(1e-3);
      expect(Math.abs((glyph?.y ?? 0) - y)).toBeLessThan(1e-3);
    }
  };

  it("sets the serif theme's pdfLaTeX alphabets in the designs Beamer's .fd tables give each size", async () => {
    // latex + dvitype: the serif theme leaves LaTeX's OT1 alphabets, whose
    // shapes give script \mathit cmti8, \mathrm cmr8 and \mathbf cmbx8 at
    // 8pt, and cmr6, cmbx6 at 6pt. The preview set the 10pt article's
    // cmti7, cmr7, cmbx7, cmr5 and cmbx5.
    const glyphs = await glyphsOf(String.raw`\usepackage[T1]{fontenc}
\usefonttheme{serif}`, String.raw`
$\mathit{ab}_{\mathit{c}_{\mathit{d}}}\mathrm{e}_{\mathrm{g}_{\mathrm{h}}}\mathbf{k}_{\mathbf{m}_{\mathbf{n}}}\mathsf{p}_{\mathsf{q}_{\mathsf{r}}}\mathtt{s}_{\mathtt{t}_{\mathtt{u}}}$
`);
    expectTexGlyphs(glyphs, [
      ["cmti10", "a", 28.45275, 114.53944], ["cmti10", "b", 34.04939, 114.53944], ["cmti8", "c", 39.77754, 116.18193],
      ["cmti7", "d", 43.72755, 117.59303], ["cmr10", "e", 48.90376, 114.53944], ["cmr8", "g", 53.77043, 116.18193],
      ["cmr6", "h", 58.02049, 117.59304], ["cmbx10", "k", 63.076, 114.53944], ["cmbx8", "m", 69.722, 116.18193],
      ["cmbx6", "n", 77.88873, 117.18193], ["cmss10", "p", 83.4998, 114.53944], ["cmss8", "q", 89.15731, 116.18193],
      ["cmss8", "r", 93.54626, 117.18193], ["cmtt10", "s", 96.8119, 114.53944], ["cmtt8", "t", 102.56059, 116.18193],
      ["cmtt8", "u", 106.81065, 117.18193],
    ]);
  });

  // \boldmath: beamerbasefont.sty's bold version declares the alphabets
  // with \bfdefault (b), which T1 and T2A cmss and cmtt lack (medium ecss,
  // ectt: \mathit is upright), while cmr/b/n is ecrb (larb); the letters
  // are sansmathaccent's mathkerncmss/bx/sl and the digits numbers/b/n
  // (ecss). latex + dvitype. The preview used cmmib10, cmssbx10 and the
  // medium ecsi/ecrm faces, and lost the + before \mathit.
  const boldmath = String.raw`\newcommand\m{$x1+\mathit{ab}_{\mathit{c}}\mathrm{d}_{\mathrm{e}}\mathbf{f}_{\mathbf{g}}\mathsf{h}_{\mathsf{k}}\mathtt{m}_{\mathtt{n}}$}`;
  it.each([
    { encoding: "T1", faces: ["ecss1095", "ecss0800", "ecrb1095", "ecrb0800", "ectt1095", "ectt0800"] },
    // LH has no Type 1 larb: pdfLaTeX draws METAFONT bitmaps, the preview larb's metrics in the bold extended outlines.
    { encoding: "T2A", faces: ["lass1095", "lass0800", "larb1095", "larb0800", "latt1095", "latt0800"] },
  ] as const)("sets \\boldmath's alphabets, letters and digits as pdfLaTeX ($encoding)", async ({ encoding, faces: [ss, ss8, rb, rb8, tt, tt8] }) => {
    const glyphs = await glyphsOf(String.raw`\usepackage[${encoding}]{fontenc}
${boldmath}`, String.raw`
\m\par
{\boldmath\m}
`);
    expectTexGlyphs(glyphs.filter(glyph => glyph.y > 115), [
      ["mathkerncmssxi10", "x", 28.45275, 122.6996], [ss, "1", 34.95704, 122.6996], ["cmssbx10", "+", 43.19532, 122.6996],
      [ss, "a", 55.36198, 122.6996], [ss, "b", 60.57528, 122.6996], [ss8, "c", 66.16632, 124.34208],
      [rb, "d", 70.44317, 122.6996], [rb8, "e", 76.48815, 124.34208], [ss, "f", 80.95246, 122.6996],
      [ss8, "g", 84.27693, 124.34208], [ss, "h", 89.14392, 122.6996], [ss8, "k", 94.73495, 124.49934],
      [tt, "m", 99.38671, 122.6996], [tt8, "n", 105.04509, 124.34208],
    ]);
  });

  it("sets \\boldmath's alphabets, letters and digits in Latin Modern's bold faces", async () => {
    // lualatex's \showbox: TU/lmss/bx/sl for letters and \mathit, lmss/bx/n
    // for digits, \mathbf and \mathsf, lmr/b/n (lmromandemi10) for \mathrm,
    // lmtt/b/n (lmmonolt10) for \mathtt; + is OT1/cmss/bx/n.
    const glyphs = await glyphsOf(boldmath, String.raw`{}
\par{\boldmath\m}
`);
    expect([...glyphs].sort((left, right) => left.x - right.x).map(glyph => [String.fromCodePoint(glyph.code), glyph.fontName, glyph.fontSize])).toEqual([
      ["x", "lmsans10-boldoblique", 10.95], ["1", "lmsans10-bold", 10.95], ["+", "cmssbx10", 10.95],
      ["a", "lmsans10-boldoblique", 10.95], ["b", "lmsans10-boldoblique", 10.95], ["c", "lmsans10-boldoblique", 8],
      ["d", "lmromandemi10-regular", 10.95], ["e", "lmromandemi10-regular", 8], ["f", "lmsans10-bold", 10.95],
      ["g", "lmsans10-bold", 8], ["h", "lmsans10-bold", 10.95], ["k", "lmsans10-bold", 8],
      ["m", "lmmonolt10-bold", 10.95], ["n", "lmmonolt10-bold", 8],
    ]);
  });

  it("sets \\boldmath's letters and \\mathit in lmromandemi10-oblique with the serif theme", async () => {
    // dvilualatex + dvitype: TU/lmr/b/it substitutes b/sl, lmromandemi10-oblique
    // at every size; Greek is cmmib by size (cmmib8 at 8pt), the digit
    // lmromandemi10-regular. \wd of the formula is 50.51027pt. The preview
    // set the letters in cmmib10, cmmib7 and cmmib5, and the β in cmmib7.
    const glyphs = await glyphsOf(String.raw`\usefonttheme{serif}`, String.raw`
\boldmath $x_{y_z}\mathit{ab}_{\mathit{c}}\alpha_{\beta} 2$
`);
    const sorted = [...glyphs].sort((left, right) => left.x - right.x);
    expect(sorted.map(glyph => [glyph.fontName, glyph.fontSize])).toEqual([
      ["lmromandemi10-oblique", 10.95], ["lmromandemi10-oblique", 8], ["lmromandemi10-oblique", 6],
      ["lmromandemi10-oblique", 10.95], ["lmromandemi10-oblique", 10.95], ["lmromandemi10-oblique", 8],
      ["cmmib10", 10.95], ["cmmib8", 8], ["lmromandemi10-regular", 10.95],
    ]);
    const two = computerModernTexMetricProvider.resolveFont({ fontId: "lmromandemi10-regular", atPt: texLength(10.95) });
    const twoWidth = (two.data.chars["50"]?.width ?? Number.NaN) * 10.95;
    expect(Math.abs((sorted.at(-1)?.x ?? 0) + twoWidth - (sorted[0]?.x ?? 0) - 50.51027)).toBeLessThan(2e-3);
  });

  it("keeps the + of a formula that starts a frame's second paragraph", async () => {
    // TeX discards only the glue and math-on node at a line break, never a
    // character: the preview dropped a + next to \mathrm{...} at a line's start.
    const glyphs = await glyphsOf(String.raw`\usepackage[T1]{fontenc}`, String.raw`
A\par
$x+\mathrm{d}$
`);
    expect(glyphs.map(glyph => [String.fromCodePoint(glyph.code), glyph.fontName])).toEqual([
      ["A", "ecss1095"], ["x", "mathkerncmssi10"], ["+", "cmss10"], ["d", "ecrm1095"],
    ]);
  });
});

describe("Russian hyphenation", () => {
  beforeAll(() => Promise.all([loadTexLanguageHyphenation("ru-t2a"), loadTexLanguageHyphenation("ru")]));

  it.each(["ru-t2a", "ru"] as const)("hyphenates as \\showhyphens does (%s)", (language) => {
    // pdfLaTeX (T2A, ruhyphen) and LuaLaTeX (hyph-ru) agree on these;
    // scripts/generate-hyphenation-patterns.mjs --check compares 3000 words.
    const hyphenator = texLanguageHyphenator(language);
    const shown = (word: string) => {
      const splits = hyphenator.hyphenate(word);
      return [...word].map((char, index) => (splits.includes(index) ? "-" : "") + char).join("");
    };
    expect(["французских", "электрификация", "переподготовка", "безусловно", "достопримечательность", "английский", "Wolfgang"].map(shown))
      .toEqual(["фран-цуз-ских", "элек-три-фи-ка-ция", "пе-ре-под-го-тов-ка", "без-услов-но", "до-сто-при-ме-ча-тель-ность", "ан-глий-ский", "Wolfgang"]);
    expect(hyphenator.wordPattern?.test("ещё")).toBe(true);
  });
});
