import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildNativeBeamerPageTrace } from "../scripts/lib/beamer-frame-compare.mjs";
import { prepareBeamerDocument, resolveBeamerTheme, scanBeamerDocument } from "../packages/core/src/beamer/index.js";
import { projectBeamerPreformatted } from "../packages/core/src/beamer/preformatted.js";
import { createBeamerTexTextFontProfile } from "../packages/core/src/beamer/theme/font.js";
import type { Diagnostic } from "../packages/core/src/diagnostics/types.js";
import { createIdentityMappedText } from "../packages/core/src/text/source-map.js";
import { scanBeamerFontPackages } from "../packages/core/src/beamer/theme/fontenc.js";
import { loadAllTexGlyphOutlines, loadTexGlyphOutlines, texGlyphOutline, texGlyphOutlineGeneration, withTexGlyphOutlines } from "../packages/core/src/text/tex/fonts/glyph-outlines.js";
import { texFileFontFace, texFileFontSetup, texScaledSizeSp } from "../packages/core/src/text/tex/fonts/tex-file-faces.js";
import { loadTexFileFont, texFileFont, texFileFontId } from "../packages/core/src/text/tex/fonts/tex-file-fonts.js";
import { setTexFontFileSource } from "../packages/core/src/text/tex/fonts/tex-files/source.js";
import { computerModernTexMetricProvider, texLength } from "../packages/core/src/text/tex/index.js";

// The pdfLaTeX font packages times, helvet and newtxtext, whose faces are
// read from a TeX installation (the desktop app's). The expected values are
// pdfLaTeX's (TeX Live 2023): \fontname\font, \wd and latex + dvitype.
function texFile(file: string): Uint8Array | null {
  try {
    const path = execFileSync("kpsewhich", [file], { encoding: "utf8" }).trim();
    return path ? readFileSync(path) : null;
  } catch {
    return null;
  }
}

const files = { read: (file: string) => Promise.resolve(texFile(file)) };
const haveFonts = ["phvr7t.tfm", "phvr8t.vf", "ptmr7t.tfm", "pcrr7t.tfm", "ntx-Regular-tlf-ot1.tfm", "rm-qhvri.tfm", "pdftex.map"].every(file => texFile(file) !== null);

const deck = (preamble: string, body = "Text") => String.raw`\documentclass{beamer}
${preamble}
\begin{document}
\begin{frame}{Title}
${body}
\end{frame}
\end{document}`;

const packages = (preamble: string) => scanBeamerFontPackages(scanBeamerDocument(deck(preamble)))?.setup ?? null;

describe("a Beamer preamble's font packages", () => {
  it("sets the families each package names, in loading order", () => {
    expect(packages(String.raw`\usepackage{times}`)).toMatchObject({ encoding: "OT1", families: { rm: "ptm", sf: "phv", tt: "pcr" }, scales: {} });
    expect(packages(String.raw`\usepackage[T1]{fontenc}\usepackage[scaled=0.92]{helvet}`)).toMatchObject({ encoding: "T1", families: { sf: "phv" }, scales: { phv: "0.92" } });
    // helvet's `scaled` alone is .95; times after it keeps the factor.
    expect(packages(String.raw`\usepackage[scaled]{helvet}\usepackage{times}`)).toMatchObject({ families: { rm: "ptm", sf: "phv", tt: "pcr" }, scales: { phv: ".95" } });
    expect(packages(String.raw`\usepackage{newtxtext}`)).toMatchObject({ families: { rm: "ntxtlf", sf: "qhv", tt: "ntxtt" }, familyDefault: "rm", scales: { qhv: "0.94" } });
    // lmodern sets all three families; a package after it changes its own.
    expect(packages(String.raw`\usepackage{times}\usepackage{lmodern}`)).toBeNull();
    expect(packages(String.raw`\usepackage{lmodern}\usepackage{helvet}`)?.families).toEqual({ sf: "phv" });
  });

  it("uses them only in pdfLaTeX's OT1 and T1", () => {
    expect(packages(String.raw`\usepackage[T2A]{fontenc}\usepackage{times}`)).toBeNull();
    expect(packages(String.raw`\usepackage{fontspec}\usepackage{times}`)).toBeNull();
    expect(packages(String.raw`% !TEX program = lualatex
\usepackage{times}`)).toBeNull();
  });
});

describe("families a Beamer preamble names by hand", () => {
  it("sets them as the packages do", () => {
    expect(packages(String.raw`\renewcommand{\rmdefault}{ptm}\renewcommand{\sfdefault}{phv}\def\ttdefault{pcr}`))
      .toMatchObject({ families: { rm: "ptm", sf: "phv", tt: "pcr" }, packages: [] });
    // newtxtext's \familydefault stays \sfdefault when the preamble names it after the package.
    expect(packages(String.raw`\usepackage{newtxtext}\renewcommand{\familydefault}{\sfdefault}`)?.familyDefault).toBe("sf");
  });

  it("sets its text serif when \\familydefault is \\rmdefault, its math letters sans", () => {
    // pdfLaTeX: the text in cmr10, the frame title in cmr12, $x$ in cmssi10.
    const theme = resolveBeamerTheme(scanBeamerDocument(deck(String.raw`\renewcommand{\familydefault}{\rmdefault}`, "Text $x$")));
    expect(theme.diagnostics).toEqual([]);
    expect(theme.fonts["normal-text"]).toMatchObject({ family: "serif", mathFamily: "sans" });
    expect(theme.fonts["frame-title"]).toMatchObject({ family: "serif" });
    expect(resolveBeamerTheme(scanBeamerDocument(deck(String.raw`\usepackage{newtxtext}\renewcommand{\familydefault}{\sfdefault}`))).fonts["normal-text"].family).toBe("sans");
  });

  it("reports the options and families it does not set", () => {
    const source = deck(String.raw`\usepackage[sups,osf]{newtxtext}
\renewcommand{\sfdefault}{pag}`);
    const theme = resolveBeamerTheme(scanBeamerDocument(source));
    expect(theme.diagnostics.filter(diagnostic => diagnostic.code !== "beamer-font-unavailable").map(diagnostic => [diagnostic.code, diagnostic.message, source.slice(diagnostic.span.from, diagnostic.span.to)])).toEqual([
      ["beamer-font-option-ignored", "Package 'newtxtext': option 'sups' is not applied in this preview.", String.raw`\usepackage[sups,osf]{newtxtext}`],
      ["beamer-font-family-unknown", "The font family 'pag' that \\sfdefault names is not available in this preview; the current fonts are used instead.", String.raw`\renewcommand{\sfdefault}{pag}`],
    ]);
  });
});

describe("the faces NFSS loads for the packages", () => {
  it("scales sizes with TeX's arithmetic, as \\fontname shows them", () => {
    const at = (size: number, factor: string) => texScaledSizeSp(size, factor) / 65_536;
    expect(at(10.95, "0.92")).toBeCloseTo(10.07397, 5);
    expect(at(10.95, ".95")).toBeCloseTo(10.40245, 5);
    expect(at(10.95, "0.9")).toBeCloseTo(9.85492, 5);
    expect(at(10.95, "0.94")).toBeCloseTo(10.29301, 5);
    expect(at(14.4, ".95")).toBeCloseTo(13.67995, 5);
    expect(at(5.7, "1")).toBeCloseTo(5.7, 5);
  });

  it("names the face of each family, series and shape", () => {
    const times = texFileFontSetup([{ name: "times" }], "OT1");
    const helvet = texFileFontSetup([{ name: "helvet", scaled: "0.92" }], "T1");
    const newtx = texFileFontSetup([{ name: "newtxtext" }], "T1");
    expect(times && texFileFontFace(times, "sf", "m", "n", 10.95)).toMatchObject({ tfm: "phvr7t", atPt: 10.95, hyphenates: true });
    // phv has no italic: NFSS substitutes the oblique (sl).
    expect(times && texFileFontFace(times, "sf", "m", "it", 10.95)?.tfm).toBe("phvro7t");
    expect(times && texFileFontFace(times, "tt", "b", "n", 10.95)).toMatchObject({ tfm: "pcrb7t", hyphenates: false });
    expect(helvet && texFileFontFace(helvet, "sf", "b", "sc", 10.95)).toMatchObject({ tfm: "phvbc8t", atPt: texScaledSizeSp(10.95, "0.92") / 65_536 });
    expect(helvet && texFileFontFace(helvet, "rm", "m", "n", 10.95)).toBeNull();
    expect(newtx && texFileFontFace(newtx, "rm", "m", "sl", 12)?.tfm).toBe("ntxth-Italic-tlf-t1");
    expect(newtx && texFileFontFace(newtx, "sf", "bx", "sl", 12)?.tfm).toBe("ec-qhvb");
  });
});

describe("a deck with font packages and no TeX installation to read", () => {
  it("keeps its fonts and says so at each package", () => {
    const source = deck(String.raw`\usepackage{times}
\usepackage[scaled=0.92]{helvet}`);
    const theme = resolveBeamerTheme(scanBeamerDocument(source));
    const unavailable = theme.diagnostics.filter(diagnostic => diagnostic.code === "beamer-font-unavailable");
    expect(unavailable.map(diagnostic => source.slice(diagnostic.span.from, diagnostic.span.to)))
      .toEqual([String.raw`\usepackage{times}`, String.raw`\usepackage[scaled=0.92]{helvet}`]);
    expect(unavailable[0]?.message).toBe("The fonts of the package 'times' are not available to this preview, which reads them from a TeX installation; the current fonts are used instead.");
    const profile = createBeamerTexTextFontProfile(theme.fonts["normal-text"]);
    expect(profile.resolveTextFont(profile.defaultFontState, texLength(10.95), profile.metricProvider).id).toBe("lmsans10-regular");
  });
});

describe.skipIf(!haveFonts)("fonts read from a TeX installation", () => {
  beforeAll(async () => {
    setTexFontFileSource(files);
    await loadAllTexGlyphOutlines();
  });
  afterAll(() => setTexFontFileSource(null));

  // \setbox0\hbox{\fontsize{size}{size}\usefont{...}text}: \fontname, \wd0 and \ht0.
  it.each([
    { tfm: "phvr7t", encoding: "OT1" as const, size: 10.95, text: "Cafénaïve``office''--Wolf.", width: 113.47343, height: 8.23976 },
    { tfm: "ptmr8t", encoding: "T1" as const, size: 12, text: "AVATARWolfoffice``quoted''", width: 137.68713, height: 8.13588 },
    { tfm: "ntx-BoldItalic-tlf-t1", encoding: "T1" as const, size: 10, text: "BoldItalicffi", width: 49.45999, height: 6.87 },
    { tfm: "phvr8t", encoding: "T1" as const, size: texScaledSizeSp(10.95, "0.92") / 65_536, text: "ScaledHelvetica", width: 71.96773, height: 7.40938 },
    // TeX's \accent (OT1 has no accented letters), \r{A}'s ring and \c's cedilla.
    { tfm: "ptmr7t", encoding: "OT1" as const, size: 10, text: "ÅngströmçaÍ", width: 52.20944, height: 8.9999 },
  ])("sets $text in $tfm as pdfLaTeX does", async ({ tfm, encoding, size, text, width, height }) => {
    // A font's stand-in is its first declaration's (the Beamer profile's for phv: Latin Modern Sans).
    const id = texFileFontId(tfm, encoding, tfm.startsWith("phv") ? "lmsans10-regular" : "lmroman10-regular");
    expect(await loadTexFileFont(id)).not.toBeNull();
    const font = computerModernTexMetricProvider.resolveFont({ fontId: id, atPt: texLength(size) });
    expect(font.id).toBe(id);
    const shaped = computerModernTexMetricProvider.shapeText(text, font);
    expect(shaped.missingCharacters ?? []).toEqual([]);
    expect(Number(shaped.width)).toBeCloseTo(width, 3);
    expect(Math.max(...shaped.items.map(item => item.kind === "glyph" ? Number(item.height) : 0))).toBeCloseTo(height, 3);
    await loadTexGlyphOutlines([id]);
    expect(texGlyphOutline(id, text.codePointAt(0) ?? 0)).toMatch(/^M/u);
  });

  it("stands in a Latin Modern face until a font has loaded, and renders again once it has", async () => {
    const id = texFileFontId("ptmb8t", "T1", "lmroman10-bold");
    expect(texFileFont(id)).toBeUndefined();
    const before = texGlyphOutlineGeneration();
    expect(computerModernTexMetricProvider.resolveFont({ fontId: id, atPt: texLength(10) }).id).toBe("lmroman10-bold");
    await loadTexFileFont(id);
    expect(texGlyphOutlineGeneration()).toBeGreaterThan(before);
    expect(computerModernTexMetricProvider.resolveFont({ fontId: id, atPt: texLength(10) }).id).toBe(id);
  });

  it("evaluates a theme's em and ex in the font packages loaded before it", async () => {
    // latex: \usebeamerfont{frametitle} selects phv when helvet comes before
    // the theme (3em = 43.19998pt, 2ex = 15.06232pt); after it, ecss1440.
    // Packages and \sfdefault select no font: inmargin's and infolines'
    // normal font is the ecss1095 fontenc selected.
    const dims = async (preamble: string) => {
      const source = deck(preamble);
      await withTexGlyphOutlines(() => prepareBeamerDocument(source).renderFrame({ frameIndex: 0 }));
      const theme = resolveBeamerTheme(scanBeamerDocument(source));
      return { margin: theme.dimensions.textMarginLeftPt, sidebar: theme.templates.sidebar?.options };
    };
    const sidebar = String.raw`\useoutertheme[width=3em,height=2ex]{sidebar}`;
    expect((await dims(String.raw`\usepackage[T1]{fontenc}\usepackage{helvet}${sidebar}`)).sidebar)
      .toMatchObject({ widthPt: expect.closeTo(43.19998, 4), headHeightPt: expect.closeTo(15.06232, 4) });
    expect((await dims(String.raw`\usepackage[T1]{fontenc}${sidebar}\usepackage{helvet}`)).sidebar)
      .toMatchObject({ widthPt: expect.closeTo(41.16243, 4), headHeightPt: expect.closeTo(12.4812, 4) });
    expect((await dims(String.raw`\usepackage[T1]{fontenc}\renewcommand{\sfdefault}{phv}\useinnertheme{inmargin}`)).margin).toBeCloseTo(7.30002, 4);
    expect((await dims(String.raw`\usepackage[T1]{fontenc}\usepackage{times}\usepackage{helvet}\useoutertheme{infolines}`)).margin).toBeCloseTo(10.88002, 4);
  });

  it("follows the platform's source: a new one makes renders stale and decks choose their faces again", () => {
    const source = deck(String.raw`\usepackage{times}`);
    const normalText = () => {
      const theme = resolveBeamerTheme(scanBeamerDocument(source));
      const profile = createBeamerTexTextFontProfile(theme.fonts["normal-text"]);
      return { font: profile.resolveTextFont(profile.defaultFontState, texLength(10.95), profile.metricProvider), diagnostics: theme.diagnostics };
    };
    let generation = texGlyphOutlineGeneration();
    setTexFontFileSource(null);
    expect(texGlyphOutlineGeneration()).toBeGreaterThan(generation);
    expect(normalText().diagnostics.map(diagnostic => diagnostic.code)).toContain("beamer-font-unavailable");
    expect(normalText().font.id).toBe("lmsans10-regular");
    generation = texGlyphOutlineGeneration();
    setTexFontFileSource(files);
    expect(texGlyphOutlineGeneration()).toBeGreaterThan(generation);
    expect(normalText().diagnostics).toEqual([]);
    // The face loads on first use; until then its stand-in sets the text.
    expect(normalText().font.id).toBe("lmsans10-regular");
  });

  // latex + dvitype on the same decks: font, and position in pt from the page's top left.
  const body = [
    "Caf\\'e na\\\"ive \u0060\u0060office'' -- Wolf. \\textbf{Bold} \\textit{italic} \\textrm{Roman fi} \\texttt{code}.",
    "\\begin{itemize}",
    "\\item {\\large Large} item, \\textsc{Caps}.",
    "\\end{itemize}",
    "Math $x+1$.",
  ].join("\n");
  it.each([
    { preamble: String.raw`\usepackage{times}`, tex: [
      [0, "phvr7t", 8.53591, 20.13111], [20, "phvr7t", 45.49072, 114.61615], [23, "phvr7t", 66.79907, 114.61615],
      [26, "phvr7t", 84.1764, 114.61615], [38, "phvb7t", 157.86874, 114.61615], [42, "phvro7t", 185.24343, 114.61615],
      [48, "ptmr7t", 210.76187, 114.61615], [54, "pcrr7t", 254.26571, 114.61615], [64, "phvr7t", 74.36453, 131.21615],
      [70, "phvrc7t", 110.8527, 131.21615], [79, "phvro7t", 55.83828, 147.81616], [81, "phvr7t", 75.72576, 147.81616],
    ] },
    { preamble: String.raw`\usepackage[T1]{fontenc}
\usepackage[scaled=0.92]{helvet}`, tex: [
      [0, "phvr8t", 8.53591, 20.60727], [20, "phvr8t", 44.12765, 115.13195], [26, "phvr8t", 79.71841, 115.13195],
      [38, "phvb8t", 147.51519, 115.13195], [48, "ecrm1095", 196.17677, 115.13195], [54, "ectt1095", 242.67833, 115.13195],
      [58, "phvr8t", 265.31181, 115.13195], [70, "phvrc8t", 106.01255, 131.73196], [79, "phvro8t", 53.64737, 148.33197],
    ] },
    // newtxtext makes \familydefault \rmdefault: Beamer's text is serif, its math letters stay sans.
    { preamble: String.raw`\usepackage{newtxtext}`, tex: [
      [0, "ntx-regular-tlf-ot1", 8.53591, 21.05593], [26, "ntx-regular-tlf-ot1", 77.93573, 115.80175],
      [38, "ntx-bold-tlf-ot1", 150.90638, 115.80175], [42, "ntx-italic-tlf-ot1", 175.55476, 115.80175],
      [54, "txtt", 243.61978, 115.80175], [70, "ntx-regular-tlf-sc-ot1", 105.53833, 132.40176],
      [79, "rm-qhvri", 54.30566, 149.00177], [80, "cmss10", 62.51844, 149.00177], [81, "rm-qhvr", 73.46843, 149.00177],
    ] },
    // The same families named by hand: pdfLaTeX's DVI is the same glyph for glyph.
    { preamble: String.raw`\renewcommand{\rmdefault}{ptm}\renewcommand{\sfdefault}{phv}\def\ttdefault{pcr}`, tex: [
      [0, "phvr7t", 8.53591, 20.13111], [20, "phvr7t", 45.49072, 114.61615], [23, "phvr7t", 66.79907, 114.61615],
      [26, "phvr7t", 84.1764, 114.61615], [38, "phvb7t", 157.86874, 114.61615], [42, "phvro7t", 185.24343, 114.61615],
      [48, "ptmr7t", 210.76187, 114.61615], [54, "pcrr7t", 254.26571, 114.61615], [64, "phvr7t", 74.36453, 131.21615],
      [70, "phvrc7t", 110.8527, 131.21615], [79, "phvro7t", 55.83828, 147.81616], [81, "phvr7t", 75.72576, 147.81616],
    ] },
  ] as const)("sets a frame where pdfLaTeX does ($preamble)", async ({ preamble, tex }) => {
    const prepared = prepareBeamerDocument(deck(preamble, body).replace("{Title}", "{Frame Title, AVATAR}"));
    const render = await withTexGlyphOutlines(() => prepared.renderFrame({ frameIndex: 0 }));
    expect(render.diagnostics).toEqual([]);
    const glyphs = buildNativeBeamerPageTrace(render, computerModernTexMetricProvider).lines.flatMap(line => line.glyphs)
      .sort((left, right) => Math.abs(left.y - right.y) > 0.5 ? left.y - right.y : left.x - right.x);
    // TeX's 85 or 83 glyphs, an OT1 accent and its letter being one composite here.
    expect(glyphs).toHaveLength(83);
    for (const [index, font, x, y] of tex) {
      const glyph = glyphs[index];
      expect(glyph?.fontName).toBe(font);
      expect(Math.abs((glyph?.x ?? 0) - x)).toBeLessThan(1e-3);
      expect(Math.abs((glyph?.y ?? 0) - y)).toBeLessThan(1e-3);
    }
  });
});

describe.skipIf(!haveFonts)("a deck whose font package the TeX installation lacks", () => {
  afterAll(() => setTexFontFileSource(null));

  it("sets the text in the stand-in and warns at the package once the faces have failed to load", async () => {
    // An installation with times but without Helvetica's Type 1 font: its
    // TFMs and VFs are there, so only drawing a glyph fails.
    setTexFontFileSource({ read: (file: string) => Promise.resolve(file === "uhvr8a.pfb" ? null : texFile(file)) });
    const source = deck(String.raw`\usepackage{times}`);
    const prepared = prepareBeamerDocument(source);
    const render = await withTexGlyphOutlines(() => prepared.renderFrame({ frameIndex: 0 }));
    const missing = render.diagnostics.filter(diagnostic => diagnostic.code === "beamer-font-files-missing");
    expect(missing.map(diagnostic => diagnostic.message)).toEqual(["Package 'times': uhvr8a.pfb not found in the TeX installation. Latin Modern is used instead."]);
    expect(source.slice(missing[0]!.span.from, missing[0]!.span.to)).toBe(String.raw`\usepackage{times}`);
    const profile = createBeamerTexTextFontProfile(resolveBeamerTheme(scanBeamerDocument(source)).fonts["normal-text"]);
    expect(profile.resolveTextFont(profile.defaultFontState, texLength(10.95), profile.metricProvider).id).toBe("lmsans10-regular");
  });
});

// Verbatim material in a fragile frame: \@noligs sets `<>,'-` and ` apart
// (no ligature), and upquote (inconsolata loads it) sets ' and ` from TS1;
// listings likewise. latex + dvitype, "font:code@x,y" from the page's top left.
const haveVerbatimFonts = ["t1-zi4r-0.tfm", "ts1-zi4r.tfm", "Inconsolata-zi4r.pfb", "tctt1095.tfm", "sftt1095.pfb", "pdftex.map"].every(file => texFile(file) !== null);
const VERBATIM = String.raw`\begin{alltt}
a''b--c<<d>>e,,f` + "`" + String.raw`g'h!` + "`" + "i?`" + String.raw`j
\end{alltt}
\begin{lstlisting}[columns=fullflexible,basicstyle=\ttfamily]
a''b--c<<d>>e,,f` + "`" + String.raw`g'h
\end{lstlisting}`;
const verbatimDeck = (preamble: string, frameOptions = "[fragile]", body = VERBATIM) => String.raw`\documentclass{beamer}
${preamble}
\usepackage{alltt}
\usepackage{listings}
\begin{document}
\begin{frame}${frameOptions}
${body}
\end{frame}
\end{document}`;
const texGlyphs = (line: string) => line.split(" ").map(entry => {
  const [font = "", rest = ""] = entry.split(":");
  const [code = "", at = ""] = rest.split("@");
  const [x = "", y = ""] = at.split(",");
  return { font, code: Number(code), x: Number(x), y: Number(y) };
});

describe.skipIf(!haveFonts || !haveVerbatimFonts)("verbatim material in a fragile frame", () => {
  beforeAll(async () => {
    setTexFontFileSource(files);
    await loadAllTexGlyphOutlines();
  });
  afterAll(() => setTexFontFileSource(null));

  const zi4 = "t1-zi4r-0";
  // alltt's line, then the listing's (the same characters up to `h`).
  const inconsolata = [
    `${zi4}:97 ts1-zi4r:39 ts1-zi4r:39 ${zi4}:98 ${zi4}:45 ${zi4}:45 ${zi4}:99 ${zi4}:60 ${zi4}:60 ${zi4}:100 ${zi4}:62 ${zi4}:62 ${zi4}:101 ${zi4}:44 ${zi4}:44 ${zi4}:102 tctt1095:96 ${zi4}:103 ts1-zi4r:39 ${zi4}:104 ${zi4}:33 tctt1095:96 ${zi4}:105 ${zi4}:63 tctt1095:96 ${zi4}:106`,
    [28.453, 33.928, 39.403, 44.878, 50.353, 55.828, 61.303, 66.778, 72.253, 77.728, 83.203, 88.678, 94.153, 99.628, 105.103, 110.578, 116.053, 121.711, 127.186, 132.661, 138.136, 143.611, 149.269, 154.744, 160.219, 165.878],
  ] as const;
  const upquote = [
    "ectt1095:97 tctt1095:39 tctt1095:39 ectt1095:98 ectt1095:45 ectt1095:45 ectt1095:99 ectt1095:60 ectt1095:60 ectt1095:100 ectt1095:62 ectt1095:62 ectt1095:101 ectt1095:44 ectt1095:44 ectt1095:102 tctt1095:96 ectt1095:103 tctt1095:39 ectt1095:104 ectt1095:33 tctt1095:96 ectt1095:105 ectt1095:63 tctt1095:96 ectt1095:106",
    [28.453, 34.111, 39.769, 45.428, 51.086, 56.745, 62.403, 68.061, 73.72, 79.378, 85.036, 90.695, 96.353, 102.012, 107.67, 113.328, 118.987, 124.645, 130.303, 135.962, 141.62, 147.279, 152.937, 158.595, 164.254, 169.912],
  ] as const;
  it.each([
    { preamble: String.raw`\usepackage[T1]{fontenc}\usepackage{inconsolata}`, expected: inconsolata },
    { preamble: String.raw`\usepackage[T1]{fontenc}\usepackage{upquote}`, expected: upquote },
  ])("sets alltt and lstlisting where pdfLaTeX does ($preamble)", async ({ preamble, expected }) => {
    const render = await withTexGlyphOutlines(() => prepareBeamerDocument(verbatimDeck(preamble)).renderFrame({ frameIndex: 0 }));
    expect(render.diagnostics).toEqual([]);
    const lines = buildNativeBeamerPageTrace(render, computerModernTexMetricProvider).lines.map(line => line.glyphs);
    const [fonts, xs] = expected;
    const texLine = (y: number, count: number) => texGlyphs(fonts).slice(0, count).map((glyph, index) => ({ ...glyph, x: xs[index] ?? 0, y }));
    for (const [line, tex] of [[lines[0], texLine(105.747, 26)], [lines[1], texLine(134.347, 20)]] as const) {
      expect(line?.map(glyph => `${glyph.fontName}:${glyph.code}`)).toEqual(tex.map(glyph => `${glyph.font}:${glyph.code}`));
      line?.forEach((glyph, index) => {
        expect(Math.abs(glyph.x - (tex[index]?.x ?? 0))).toBeLessThan(2e-3);
        expect(Math.abs(glyph.y - (tex[index]?.y ?? 0))).toBeLessThan(2e-3);
      });
    }
  });

  it("keeps ligatures in alltt in a frame that is not fragile, which reads its body as an argument", async () => {
    const body = VERBATIM.slice(0, VERBATIM.indexOf(String.raw`\begin{lstlisting}`)) + "Text after.";
    const render = await withTexGlyphOutlines(() => prepareBeamerDocument(verbatimDeck(String.raw`\usepackage[T1]{fontenc}\usepackage{inconsolata}`, "", body)).renderFrame({ frameIndex: 0 }));
    const line = buildNativeBeamerPageTrace(render, computerModernTexMetricProvider).lines[0]?.glyphs ?? [];
    // pdfLaTeX: ” – « » „ ¡ ¿ are ligatures of t1-zi4r-0 (slots 17, 21, 19, 20, 18, 189, 190; the trace names
    // each slot by its first code), 19 glyphs 5.475pt apart.
    expect(line.map(glyph => glyph.code)).toEqual([97, 8221, 98, 8210, 99, 171, 100, 187, 101, 8222, 102, 96, 103, 39, 104, 161, 105, 191, 106]);
    expect(new Set(line.map(glyph => glyph.fontName))).toEqual(new Set([zi4]));
    line.forEach((glyph, index) => expect(Math.abs(glyph.x - (28.453 + 5.475 * index))).toBeLessThan(2e-3));
    expect(Math.abs((line[0]?.y ?? 0) - 112.179)).toBeLessThan(2e-3);
  });

  it("spaces listings as listings does: \\vspace{\\medskipamount} above and below, after any material", async () => {
    // pdfLaTeX: each line's first glyph (the item's bullet, the listing's cmtt10).
    const pages = [
      { body: String.raw`\begin{lstlisting}
first
\end{lstlisting}
\begin{lstlisting}
second
\end{lstlisting}`, baselines: [105.147, 130.747] },
      { body: String.raw`\begin{itemize}
\item Item
\end{itemize}
\begin{lstlisting}
code
\end{lstlisting}`, baselines: [103.297, 104.547, 127.147] },
    ];
    for (const { body, baselines } of pages) {
      const deck = String.raw`\documentclass{beamer}
\usepackage{listings}
\lstset{columns=fullflexible,basicstyle=\ttfamily}
\begin{document}
\begin{frame}[fragile]
${body}
\end{frame}
\end{document}`;
      const render = await withTexGlyphOutlines(() => prepareBeamerDocument(deck).renderFrame({ frameIndex: 0 }));
      const firsts = buildNativeBeamerPageTrace(render, computerModernTexMetricProvider).lines.map(line => line.glyphs[0]?.y ?? 0);
      expect(firsts).toHaveLength(baselines.length);
      firsts.forEach((y, index) => expect(Math.abs(y - (baselines[index] ?? 0))).toBeLessThan(2e-3));
    }
  });
});

describe("upquote in a deck's verbatim material", () => {
  const project = (preamble: string, frameOptions: string, body: string) => {
    const source = verbatimDeck(preamble, frameOptions, body);
    const from = source.indexOf(String.raw`\begin{frame}`), to = source.indexOf(String.raw`\end{frame}`);
    const diagnostics: Diagnostic[] = [];
    const text = projectBeamerPreformatted(createIdentityMappedText(source.slice(from, to), from), source, diagnostics).text;
    expect(diagnostics).toEqual([]);
    return text;
  };
  const listing = String.raw`\begin{lstlisting}[columns=fullflexible,basicstyle=\ttfamily]
a'b
\end{lstlisting}`;
  const listingWith = (options: string) => listing.replace("basicstyle", `${options},basicstyle`);
  const alltt = String.raw`\begin{alltt}
a'b
\end{alltt}`;

  // pdfLaTeX (latex + dvitype): which font ' is set in.
  it("follows the packages that load upquote, and listings' own key", () => {
    expect(project(String.raw`\usepackage{inconsolata}`, "[fragile]", listing)).toContain(String.raw`\textquotesingle`);
    expect(project(String.raw`\usepackage{upquote}`, "[fragile]", listing)).toContain(String.raw`\textquotesingle`);
    expect(project(String.raw`\usepackage[noupquote]{inconsolata}`, "[fragile]", listing)).not.toContain(String.raw`\textquotesingle`);
    expect(project("", "[fragile]", listing)).not.toContain(String.raw`\textquotesingle`);
    expect(project("", "[fragile]", listingWith("upquote"))).toContain(String.raw`\textquotesingle`);
    expect(project(String.raw`\usepackage{upquote}`, "[fragile]", listingWith("upquote=false"))).not.toContain(String.raw`\textquotesingle`);
    // inconsolata loads upquote at \begin{document}, after listings has looked for it.
    const late = String.raw`\documentclass{beamer}\usepackage{listings}\usepackage{inconsolata}\begin{document}\begin{frame}[fragile]
${listing}
${alltt}
\end{frame}\end{document}`;
    const from = late.indexOf(String.raw`\begin{frame}`), to = late.indexOf(String.raw`\end{frame}`);
    const projected = projectBeamerPreformatted(createIdentityMappedText(late.slice(from, to), from), late, []).text;
    expect(projected.match(/\\textquotesingle/gu)).toHaveLength(1);
  });

  it("changes alltt only in a fragile frame", () => {
    expect(project(String.raw`\usepackage{inconsolata}`, "[fragile]", alltt)).toContain(String.raw`\textquotesingle`);
    expect(project(String.raw`\usepackage{inconsolata}`, "[containsverbatim]", alltt)).toContain(String.raw`\textquotesingle`);
    expect(project(String.raw`\usepackage{inconsolata}`, "<2>[fragile=singleslide]", alltt)).toContain(String.raw`\textquotesingle`);
    const plain = project(String.raw`\usepackage{inconsolata}`, "", alltt);
    expect(plain).not.toContain(String.raw`\textquotesingle`);
    expect(plain).not.toContain(String.raw`\kern`);
    expect(project("", "[fragile]", alltt)).toContain(String.raw`\kern0pt '`);
  });
});
