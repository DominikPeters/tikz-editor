import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

import { prepareBeamerDocument } from "../packages/core/src/beamer/index.js";
import { resolveBeamerTheme } from "../packages/core/src/beamer/theme/resolve.js";
import { scanBeamerDocument } from "../packages/core/src/beamer/scan.js";
import { computerModernTexMetricProvider } from "../packages/core/src/text/tex/index.js";
import { buildNativeBeamerPageTrace, compareBeamerPageTraces, type OracleBeamerPageTrace } from "../scripts/lib/beamer-frame-compare.mjs";
import { collectTemplateDefinitions, findUnsupportedTemplateCommand, TemplateMachine, tikzPictureSize } from "../packages/core/src/beamer/theme/template-machine.js";
import { fragFromSource } from "../packages/core/src/beamer/theme/template-lexer.js";

// Template vocabulary from corpus poster themes (Dreuw/I6, ZH, LLT, uvt, Gemini forks).
// Probes and LuaLaTeX page traces: test/fixtures/beamer/template-vocabulary (traces from
// scripts/compare-beamer-frame.mjs --structural-only on the same sources).
const fixture = (name: string) => readFileSync(new URL(`./fixtures/beamer/template-vocabulary/${name}`, import.meta.url), "utf8");
const oracle = (name: string) => (JSON.parse(fixture(`${name}.oracle.json`)) as { pages: Array<{ trace: OracleBeamerPageTrace }> }).pages[0].trace;

async function compared(name: string) {
  const source = fixture(`${name}.tex`);
  const prepared = prepareBeamerDocument(source);
  const result = await prepared.renderFrame({});
  const diagnostics = [...prepared.theme.diagnostics, ...result.diagnostics].filter(item => item.code === "beamer-template-unsupported");
  const { summary } = compareBeamerPageTraces(buildNativeBeamerPageTrace(result, computerModernTexMetricProvider), oracle(name));
  return { summary, diagnostics };
}

describe("template vocabulary against LuaLaTeX", () => {
  it("Dreuw-style headline, blocks and footline: \\color{fg}, \\vbox{}, \\@ifundefined, \\\\ as a comma", async () => {
    const { summary, diagnostics } = await compared("a");
    expect(diagnostics).toEqual([]);
    // The comma \def\\{,} prints in the headline is a text line of its own; the space before
    // \vspace{0.3cm}\\ stays in the raggedleft title line; the title box's closing colsep*
    // is in the title font.
    expect(summary).toMatchObject({ unmatchedNativeTextLines: 0, unmatchedOracleTextLines: 0, matchedTextLines: 10 });
    expect(summary.maxAbsoluteGlyphDxPt).toBeLessThan(0.02);
    expect(summary.maxAbsoluteGlyphDyPt).toBeLessThan(0.01);
    expect(summary.maxRectangleEdgeDeltaPt).toBeLessThan(0.01);
  });

  it("LLT parbox headline, ZH minipage blocks and \\hskip in \\institute", async () => {
    const { summary, diagnostics } = await compared("b");
    expect(diagnostics).toEqual([]);
    // One space after a unit belongs to \hskip; a title box wider than \textwidth moves left.
    expect(summary).toMatchObject({ unmatchedNativeTextLines: 0, unmatchedOracleTextLines: 0, matchedTextLines: 8 });
    expect(summary.maxAbsoluteGlyphDxPt).toBeLessThan(0.02);
    expect(summary.maxAbsoluteGlyphDyPt).toBeLessThan(0.01);
    expect(summary.maxRectangleEdgeDeltaPt).toBeLessThan(0.01);
  });

  it("minipages side by side, \\vtop, \\hrule and an xparse block command", async () => {
    const { summary, diagnostics } = await compared("c");
    expect(diagnostics).toEqual([]);
    expect(summary).toMatchObject({ unmatchedNativeTextLines: 0, unmatchedOracleTextLines: 0, matchedTextLines: 10 });
    expect(summary.maxAbsoluteGlyphDxPt).toBeLessThan(0.02);
    expect(summary.maxAbsoluteGlyphDyPt).toBeLessThan(0.01);
  });
});

describe("template vocabulary: material between columns", () => {
  it("puts \\hskip and spaces between columns beside the \\hfills, and drops \\vspace there", async () => {
    const { summary, diagnostics } = await compared("d");
    expect(diagnostics).toEqual([]);
    expect(summary).toMatchObject({ unmatchedNativeTextLines: 0, unmatchedOracleTextLines: 0, matchedTextLines: 3 });
    expect(summary.maxAbsoluteGlyphDxPt).toBeLessThan(0.02);
    expect(summary.maxAbsoluteGlyphDyPt).toBeLessThan(0.01);
    expect(summary.maxRectangleEdgeDeltaPt).toBeLessThan(0.01);
  });
});

describe("template vocabulary: the static check", () => {
  const check = (body: string, theme = "") => findUnsupportedTemplateCommand(body, collectTemplateDefinitions([theme]));

  it("admits the constructs above and follows theme macros, including xparse ones", () => {
    expect(check(String.raw`\usebeamercolor{title in headline}{\color{fg}\textbf{\LARGE{\inserttitle}}\\[1ex]}`)).toBeNull();
    expect(check(String.raw`\begin{minipage}[c][2cm]{\linewidth}x\end{minipage}\vbox{}\vskip\medskipamount\hskip5cm\parbox[t]{3cm}{y}`)).toBeNull();
    expect(check(String.raw`\@ifundefined{foo}{}{\foo}`)).toBeNull();
    expect(check(String.raw`\theme@block{block}`, String.raw`\NewDocumentCommand \theme@block {m} {\vbox{}\hrule height \theme@rule #1}\newlength{\theme@rule}`)).toBeNull();
    expect(check(String.raw`\theme@block{block}`, String.raw`\NewDocumentCommand \theme@block {m} {\mysterything}`)).toBe("\\mysterything");
    expect(check(String.raw`\begin{tcolorbox}x\end{tcolorbox}`)).toBe("\\begin{tcolorbox}");
  });

  it("keeps tikzpictures out unless the caller sizes them", () => {
    const body = String.raw`\begin{tikzpicture}[remember picture,overlay]\node {x};\end{tikzpicture}\begin{tikzpicture}\useasboundingbox (0,0) rectangle (\paperwidth,2cm);\draw (0,0) -- (1,1);\end{tikzpicture}`;
    const definitions = collectTemplateDefinitions([""]);
    expect(findUnsupportedTemplateCommand(body, definitions)).toBe("\\begin{tikzpicture}");
    expect(findUnsupportedTemplateCommand(body, definitions, { tikzPictures: "size" })).toBeNull();
    expect(findUnsupportedTemplateCommand(String.raw`\begin{tikzpicture}\draw (0,0) -- (1,1);\end{tikzpicture}`, definitions, { tikzPictures: "size" })).toBe("a tikzpicture without a bounding box");
  });

  it("sizes a picture by overlay or its leading bounding box", () => {
    const lengths: Record<string, number> = { "\\paperwidth": 1000, "0.5\\paperwidth": 500 };
    const evaluate = (text: string) => lengths[text] ?? null;
    expect(tikzPictureSize("remember picture, overlay", "\\fill (0,0) circle (1);", evaluate)).toEqual({ width: 0, height: 0 });
    expect(tikzPictureSize("", "\n  \\useasboundingbox (0, 0) rectangle (\\paperwidth, 0.5\\paperwidth);\n\\fill (0,0) circle (1);", evaluate)).toEqual({ width: 1000, height: 500 });
    expect(tikzPictureSize("", "\\useasboundingbox (0,0) rectangle (2,1);", evaluate)?.width).toBeCloseTo(2 * 72.27 / 2.54, 6);
    expect(tikzPictureSize("", "\\fill (0,0) circle (1); \\useasboundingbox (0,0) rectangle (2,1);", evaluate)).toBeNull();
  });

  it("reports the unsupported command of a local theme no longer for \\color, \\vbox or minipage", () => {
    const source = String.raw`\documentclass{beamer}
\setbeamertemplate{headline}{\begin{beamercolorbox}[wd=\paperwidth]{headline}\color{red}\vbox{}\begin{minipage}{3cm}x\end{minipage}\end{beamercolorbox}}
\begin{document}\begin{frame}x\end{frame}\end{document}`;
    const theme = resolveBeamerTheme(scanBeamerDocument(source));
    expect(theme.diagnostics.some(item => item.code === "beamer-template-unsupported")).toBe(false);
  });
});

describe("template vocabulary: inserted text", () => {
  const poster = (title: string, extra = "") => String.raw`\documentclass[final]{beamer}
\usepackage[size=custom,width=60,height=40,scale=1.0]{beamerposter}
\setbeamercolor{headline}{fg=white,bg=blue}
\setbeamertemplate{headline}{\begin{beamercolorbox}[wd=\paperwidth]{headline}\centering
{\Large\inserttitle\par}{\insertauthor\par}{\insertinstitute\par}\end{beamercolorbox}}
\setbeamertemplate{footline}{\begin{beamercolorbox}[vmode]{headline}\centering\hspace{1cm}
  \hfill Right side
\hspace{1cm}\end{beamercolorbox}}
\title{${title}}
\author{Ann Author\inst{1}, Bob Builder\inst{2}}
\institute{\inst{1} First Place \and \inst{2} Second Place}
${extra}\begin{document}\begin{frame}x\end{frame}\end{document}`;

  async function render(source: string) {
    const prepared = prepareBeamerDocument(source);
    const rendered = await prepared.renderFrame({});
    const diagnostics = [...prepared.theme.diagnostics, ...rendered.diagnostics].filter(item => /template/u.test(item.code ?? ""));
    const texts = rendered.layout.paragraphs.map(paragraph => ({ id: paragraph.paragraphId, text: source.slice(paragraph.sourceSpan.from, paragraph.sourceSpan.to) }));
    return { diagnostics, texts };
  }

  it("maps inserted authors and institutes over their braces", async () => {
    const source = poster("A title");
    const { diagnostics, texts } = await render(source);
    expect(diagnostics).toEqual([]);
    expect(texts.map(item => item.text)).toContain("Ann Author\\inst{1}, Bob Builder\\inst{2}");
    // \and is a line break in institutes; \inst becomes generated \textsuperscript standing for
    // the command, so each line spans the \inst it draws.
    expect(texts.map(item => item.text)).toContain("\\inst{1} First Place");
    expect(texts.map(item => item.text)).toContain("\\inst{2} Second Place");
    expect(texts.map(item => item.text)).toContain("A title");
  });

  it("runs \\boldmath in a title and glue-only pieces of an \\hfill line", async () => {
    const { diagnostics, texts } = await render(poster("\\boldmath A bold-math title"));
    expect(diagnostics).toEqual([]);
    expect(texts.some(item => item.text.includes("A bold-math title"))).toBe(true);
    expect(texts.some(item => item.id.includes("footline") && item.text.includes("Right side"))).toBe(true);
  });
});

describe("template vocabulary: a colour box wider than \\textwidth", () => {
  const theme = resolveBeamerTheme(scanBeamerDocument(String.raw`\documentclass{beamer}
\setbeamercolor{painted}{bg=red}
\setbeamercolor{plain}{fg=black}
\begin{document}\begin{frame}x\end{frame}\end{document}`));
  const run = (options: string, role: string) => {
    const machine = new TemplateMachine({
      theme, metadata: {}, owner: { from: 0, to: 0 }, paperWidth: 400, paperHeight: 300, width: 300,
      leftMargin: 10, rightMargin: 30, registers: new Map(), frameNumber: 1, totalFrames: 1, idPrefix: "t",
      font: theme.fonts["normal-text"], measure: () => null,
    });
    const box = machine.runTemplate(fragFromSource(String.raw`\begin{beamercolorbox}[wd=340pt,${options}]{${role}}\rule{5pt}{5pt}\end{beamercolorbox}`, null));
    return box.paint.filter(paint => paint.kind === "fill").map(paint => paint.x);
  };

  it("moves as beamerbasecolor.sty moves it", () => {
    // Square box: \hbox to\textwidth with the margins (10pt, 30pt) as shrink: a quarter of the 40pt excess to the left.
    expect(run("rounded=false", "painted")[0]).toBeCloseTo(-10, 6);
    expect(run("rounded=false", "plain")[0]).toBeCloseTo(-10, 6);
    // Rounded with a background: beamerboxesrounded, not moved. Rounded without one: centred with \hss.
    expect(run("rounded=true", "painted")[0]).toBeCloseTo(0, 6);
    expect(run("rounded=true", "plain")[0]).toBeCloseTo(-20, 6);
  });
});
