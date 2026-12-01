import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildNativeBeamerPageTrace } from "../scripts/lib/beamer-frame-compare.mjs";
import { prepareBeamerDocument, resolveBeamerTheme, scanBeamerDocument } from "../packages/core/src/beamer/index.js";
import { createBeamerTexTextFontProfile } from "../packages/core/src/beamer/theme/font.js";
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
