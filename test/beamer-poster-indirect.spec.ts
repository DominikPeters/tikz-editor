import { describe, expect, it } from "vitest";

import { prepareBeamerDocument, resolveBeamerPageGeometry, scanBeamerDocument } from "../packages/core/src/beamer/index.js";
import { resolveBeamerThemeColor } from "../packages/core/src/beamer/theme/resolve.js";
import { buildBeamerEffectivePreamble } from "../packages/core/src/beamer/input-files.js";
import { beamerPosterUnsupportedLoad, scanBeamerPoster } from "../packages/core/src/beamer/poster.js";
import { collectBeamerProjectFiles, createBeamerProjectFiles, withBeamerProjectFiles } from "../packages/core/src/beamer/project-files.js";

const files = (entries: Record<string, string>) => createBeamerProjectFiles(new Map(Object.entries(entries)), JSON.stringify(entries));

/** The preamble document the renderer scans: `\input` files and local packages in place, project files attached. */
function preambleDocument(source: string, entries: Record<string, string>) {
  const projectFiles = files(entries);
  const scanned = scanBeamerDocument(source);
  const effective = buildBeamerEffectivePreamble(source, scanned, projectFiles);
  return withBeamerProjectFiles(effective ? scanBeamerDocument(effective.source) : scanned, projectFiles);
}

const doc = (preamble: string) => String.raw`\documentclass[final]{beamer}
${preamble}
\begin{document}
\begin{frame}Text\end{frame}
\end{document}`;

// The UVT and HRIA poster themes: kvoptions' default handler passes every
// option the theme does not declare on to beamerposter.
const FORWARDING_THEME = String.raw`\ProvidesPackage{beamerthemeprobe}
\RequirePackage{kvoptions}
\SetupKeyvalOptions{family=probe,prefix=probe@}
\DeclareBoolOption[false]{showframe}
\DeclareStringOption[english]{language}
\ProcessOptionsBeamer
\DeclareDefaultOption{\PassOptionsToPackage{\CurrentOption}{beamerposter}}
\ProcessKeyvalOptions*
\RequirePackage{beamerposter}
\RequirePackage{tikz}`;

// Expected values are LuaLaTeX probes against TeX Live 2026's beamerposter
// 1.13 (artifacts/poster-fixes/indirect/p1): \the\paperwidth, \myfontscale.
describe("beamerposter loaded by a local theme", () => {
  it("takes the options the theme passes on, and not the ones it declares", () => {
    const source = doc(String.raw`\usetheme[size=a1, orientation=landscape, scale=1.3, showframe, language=romanian]{probe}`);
    const poster = scanBeamerPoster(preambleDocument(source, { "beamerthemeprobe.sty": FORWARDING_THEME }));
    expect(poster?.size).toBe("a1");
    expect(poster?.portrait).toBe(false);
    expect(poster?.fontScale).toBe(0.92);
    expect(poster?.paper.widthPt).toBeCloseTo(2392.87694, 3);
    expect(poster?.paper.heightPt).toBeCloseTo(1690.09352, 3);
    expect(poster?.diagnostics).toEqual([]);
    // Reported at the \usetheme that loads it.
    expect(poster?.span.from).toBe(source.indexOf("\\usetheme"));
  });

  it("renders the poster page through the theme", () => {
    const source = doc(String.raw`\usetheme[size=a4, orientation=portrait]{probe}`);
    const prepared = prepareBeamerDocument(source, { projectFiles: files({ "beamerthemeprobe.sty": FORWARDING_THEME }) });
    const geometry = resolveBeamerPageGeometry(preambleDocument(source, { "beamerthemeprobe.sty": FORWARDING_THEME }), prepared.theme);
    expect(geometry.page.width).toBeCloseTo(597.50787, 3);
    expect(geometry.page.height).toBeCloseTo(845.04675, 3);
  });

  it("follows a theme a theme loads, and a later paper assignment in the document still applies", () => {
    const source = doc(String.raw`\usetheme{outer}
\setlength{\paperwidth}{48in}`);
    const poster = scanBeamerPoster(preambleDocument(source, {
      "beamerthemeouter.sty": String.raw`\useoutertheme{inner}`,
      "beamerouterthemeinner.sty": String.raw`\RequirePackage[size=a1]{beamerposter}`,
    }));
    expect(poster?.size).toBe("a1");
    expect(poster?.geometryPaper.widthPt).toBeCloseTo(2392.87694, 3);
    expect(poster?.paper.widthPt).toBeCloseTo(3468.95999, 3);
  });

  it("keeps the first load: a later \\usepackage{beamerposter} only clashes", () => {
    const source = doc(String.raw`\usetheme{probe}
\usepackage[size=a3]{beamerposter}`);
    const poster = scanBeamerPoster(preambleDocument(source, { "beamerthemeprobe.sty": String.raw`\usepackage[size=a1]{beamerposter}` }));
    expect(poster?.size).toBe("a1");
    expect(poster?.fontScale).toBe(0.71);
  });

  it("reports a load inside a conditional in a theme file at the \\usetheme", () => {
    const source = doc(String.raw`\usetheme{probe}`);
    const document = preambleDocument(source, { "beamerthemeprobe.sty": String.raw`\ifx\probe\undefined\usepackage{beamerposter}\fi` });
    expect(scanBeamerPoster(document)).toBeNull();
    expect(beamerPosterUnsupportedLoad(document)?.span.from).toBe(source.indexOf("\\usetheme"));
  });
});

describe("beamerposter options passed ahead", () => {
  it("puts \\PassOptionsToPackage options before the load's own, later ones winning", () => {
    // LuaLaTeX: \opt@beamerposter.sty is the passed options, then the load's.
    const source = doc(String.raw`\PassOptionsToPackage{orientation=portrait}{beamerposter}
\PassOptionsToPackage{orientation=landscape,size=a2}{beamerposter}
\usepackage[size=a1,scale=1.4]{beamerposter}`);
    const poster = scanBeamerPoster(scanBeamerDocument(source));
    expect(poster?.size).toBe("a1");
    expect(poster?.portrait).toBe(false);
    expect(poster?.fontScale).toBe(0.99);
  });
});

describe("beamerposter loaded by a local package", () => {
  // spacelab's spacelab_poster.sty and rate-experiments' TUINFPST.sty.
  const PACKAGE = String.raw`\ProvidesPackage{lab_poster}
\usepackage[size=a0,scale=1.18,orientation=landscape]{beamerposter}
\definecolor{RoyalNavy}{HTML}{0E1C3B}
\setbeamercolor{block title}{fg=white,bg=RoyalNavy}
\endinput
\setbeamercolor{block title}{fg=white,bg=red}`;

  it("reads the package in place, up to \\endinput", () => {
    const source = doc(String.raw`\usepackage{lab_poster}`);
    const poster = scanBeamerPoster(preambleDocument(source, { "lab_poster.sty": PACKAGE }));
    expect(poster?.fontScale).toBe(1.18);
    expect(poster?.paper.widthPt).toBeCloseTo(3383.0325, 3);
    const prepared = prepareBeamerDocument(source, { projectFiles: files({ "lab_poster.sty": PACKAGE }) });
    expect(resolveBeamerThemeColor(prepared.theme, "block title").bg?.toLowerCase()).toBe("#0e1c3b");
  });

  it("finds a load in a package that a theme requires", () => {
    const source = doc(String.raw`\usetheme{probe}`);
    const poster = scanBeamerPoster(preambleDocument(source, {
      "beamerthemeprobe.sty": String.raw`\RequirePackage{probestyle}`,
      "probestyle.sty": String.raw`\RequirePackage[size=a2]{beamerposter}`,
    }));
    expect(poster?.size).toBe("a2");
  });

  it("leaves bundled copies of general packages out of the preamble", () => {
    const source = doc(String.raw`\usepackage{xkeyval}`);
    expect(buildBeamerEffectivePreamble(source, scanBeamerDocument(source), files({ "xkeyval.sty": String.raw`\def\XKV@a{}` }))).toBeNull();
  });

  it("collects local packages in Beamer documents, and their themes", async () => {
    const requested: string[] = [];
    const project: Record<string, string> = { "lab_poster.sty": String.raw`\usetheme{lab}\RequirePackage{tikz}` };
    const collected = await collectBeamerProjectFiles(doc(String.raw`\usepackage{lab_poster,amsmath}`), async name => { requested.push(name); return project[name] ?? null; });
    expect([...collected.keys()]).toEqual(["lab_poster.sty"]);
    expect(requested).toEqual(["lab_poster.sty", "amsmath.sty", "beamerthemelab.sty", "tikz.sty"]);
    const article: string[] = [];
    await collectBeamerProjectFiles(String.raw`\documentclass{article}\usepackage{lab_poster}\begin{document}\end{document}`, async name => { article.push(name); return null; });
    expect(article).toEqual([]);
  });
});
