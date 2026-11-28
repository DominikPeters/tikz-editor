import { describe, expect, it } from "vitest";
import { scanBeamerDocument } from "../packages/core/src/beamer/scan.js";
import { createBeamerProjectFiles } from "../packages/core/src/beamer/project-files.js";
import { prepareBeamerDocument } from "../packages/core/src/beamer/index.js";
import { resolveBeamerTheme } from "../packages/core/src/beamer/theme/resolve.js";
import { beamerFontCodeEffect } from "../packages/core/src/beamer/theme/font-declarations.js";
import { interpretBodyColorBox } from "../packages/core/src/beamer/body-colorbox.js";
import type { BeamerBlockBodyNode } from "../packages/core/src/beamer/content-types.js";

const deck = (preamble: string) => String.raw`\documentclass{beamer}
${preamble}
\begin{document}\begin{frame}x\end{frame}\end{document}`;
const codes = (preamble: string) => resolveBeamerTheme(scanBeamerDocument(deck(preamble))).diagnostics.map(item => item.code);

describe("colour commands inside template bodies", () => {
  it("does not report \\usebeamercolor in \\setbeamertemplate, \\defbeamertemplate or \\addtobeamertemplate bodies", () => {
    expect(codes(String.raw`\setbeamertemplate{headline}{{\usebeamercolor[fg]{headline title}\inserttitle}}
\defbeamertemplate*{footline}{mine}[1][]{{\usebeamercolor{x}\setbeamercolor{y}{fg=red}#1}}
\addtobeamertemplate{block begin}{{\usebeamercolor[fg]{a}}}{{\usebeamercolor[fg]{b}}}
\setbeamertemplate{itemize item}[circle]`)).not.toContain("beamer-color-scoped-declaration");
  });

  it("still reports grouped preamble declarations outside templates", () => {
    expect(codes(String.raw`\setbeamertemplate{headline}{}{\setbeamercolor{x}{fg=red}}`)).toContain("beamer-color-scoped-declaration");
    expect(codes(String.raw`\begingroup\setbeamercolor{x}{fg=red}\endgroup`)).toContain("beamer-color-scoped-declaration");
  });

  it("does not report a Gemini-style headline in a local theme file", async () => {
    const theme = String.raw`\setbeamertemplate{headline}{
  \begin{beamercolorbox}{headline}
    \centering
    {\usebeamerfont{headline title}\usebeamercolor[fg]{headline title}\inserttitle\\[0.5ex]}
  \end{beamercolorbox}}`;
    const source = String.raw`\documentclass{beamer}
\usetheme{mine}
\title{T}
\begin{document}\begin{frame}x\end{frame}\end{document}`;
    const prepared = prepareBeamerDocument(source, { projectFiles: createBeamerProjectFiles(new Map([["beamerthememine.sty", theme]]), "k") });
    expect(prepared.theme.diagnostics.map(item => item.message)).not.toContainEqual(expect.stringContaining("Grouped preamble color declarations"));
  });
});

describe("\\setbeamerfont keys as font code", () => {
  // LuaLaTeX (artifacts/poster-fixes/body/font-probe.tex): series=\rmfamily selects lmroman;
  // family=\rmfamily,series=\sffamily\bfseries gives roman bold (shape, series, family run in that order).
  it("runs size, shape, series and family values in Beamer's order", () => {
    expect(beamerFontCodeEffect({ series: String.raw`\rmfamily` })).toEqual({ family: "serif" });
    expect(beamerFontCodeEffect({ family: String.raw`\rmfamily`, series: String.raw`\sffamily\bfseries` })).toEqual({ family: "serif", series: "bold" });
    expect(beamerFontCodeEffect({ shape: String.raw`\ttfamily` })).toEqual({ family: "monospace" });
    expect(beamerFontCodeEffect({ series: String.raw`\bfseries`, shape: String.raw`\itshape` })).toEqual({ series: "bold", shape: "italic" });
  });

  it("switches the confposter block body to the roman family", () => {
    const theme = resolveBeamerTheme(scanBeamerDocument(deck(String.raw`\setbeamerfont{block body}{series=\rmfamily}`)));
    expect(theme.fonts["block-body"].family).toBe("serif");
    expect(theme.fonts["block-body"].series).not.toBe("bold");
  });
});

describe("beamercolorbox geometry for frame content", () => {
  const source = String.raw`\documentclass{beamer}
\setbeamercolor{mybox}{fg=red,bg=yellow}
\begin{document}\begin{frame}x\end{frame}\end{document}`;
  const theme = resolveBeamerTheme(scanBeamerDocument(source));
  const node = (options: string, role = "mybox"): BeamerBlockBodyNode => ({
    kind: "block", packageBox: "beamercolorbox", environment: "block", id: "box", span: { from: 0, to: 0 },
    beginSpan: { from: 0, to: 0 }, endSpan: { from: 0, to: 0 },
    ...(options ? { options: { span: { from: 0, to: 0 }, contentSpan: { from: 0, to: 0 }, value: options } } : {}),
    colorRole: { span: { from: 0, to: 0 }, contentSpan: { from: 0, to: 0 }, value: role },
    title: { span: { from: 0, to: 0 }, contentSpan: { from: 0, to: 0 }, value: "" },
    bodySpan: { from: 0, to: 0 },
    children: [{ kind: "paragraph", id: "p", span: { from: 0, to: 1 } }],
  });
  const plan = (options: string, role?: string) => {
    const result = interpretBodyColorBox({
      node: node(options, role), source: "x", theme, environment: "block", metadata: {}, owner: { from: 0, to: 0 },
      width: 300, paperWidth: 364, paperHeight: 273, registers: undefined, title: { value: "", from: 0 }, idPrefix: "box", measure: () => null,
    });
    if (!result) throw new Error("expected an interpreted colour box");
    return result;
  };
  // A one-line body of a 10.95pt font: 7.6pt above the baseline, 2.2pt below.
  const body = { extent: 9.8, endingDepth: 2.2, firstHeight: 7.6, baselineSkip: 13.6 };

  it("pads a box by sep and colsep, and paints colsep* outside it", () => {
    const layout = plan("sep=6pt,colsep=4pt,colsep*=3pt,leftskip=1em").layout(body);
    const fill = layout.paint.find(entry => entry.kind === "fill");
    expect(fill).toMatchObject({ x: -3, y: 0, w: 306, color: "#ffff00" });
    // sep + colsep + colsep* above and below the body; the closing skip leaves no depth.
    expect(layout.height).toBeCloseTo(2 * (6 + 4 + 3) + 9.8, 6);
    expect(layout.endingDepth).toBe(0);
    expect(layout.slot.y).toBeCloseTo(13, 6);
    expect(layout.slot.x).toBeCloseTo(10 + theme.fonts["normal-text"].sizePt, 3);
  });

  it("keeps the body's depth without sep, and overrides height and depth with ht and dp", () => {
    const natural = plan("").layout(body);
    expect(natural.height).toBeCloseTo(9.8, 9);
    expect(natural.firstHeight).toBeCloseTo(7.6, 9);
    expect(natural.endingDepth).toBeCloseTo(2.2, 9);
    const fixed = plan("ht=30pt,dp=10pt").layout(body);
    expect(fixed).toMatchObject({ height: 40, firstHeight: 30, endingDepth: 10 });
    // \ht moves the top, not the baseline: the body sits 22.4pt down.
    expect(fixed.slot.y).toBeCloseTo(22.4, 6);
  });

  it("centres and right-aligns lines with center and right", () => {
    expect(plan("center").slot.alignment).toBe("center");
    expect(plan("right").slot.alignment).toBe("right");
    expect(plan("").slot.alignment).toBe("left");
    expect(plan("").slot.color).toBe("#ff0000");
  });

  it("puts a rounded box into beamerboxesrounded", () => {
    const bp = 72.27 / 72;
    const layout = plan("rounded=true").layout(body);
    const fill = layout.paint.find(entry => entry.kind === "fill");
    expect(fill).toMatchObject({ x: -4 * bp, w: 300 + 8 * bp, radius: 4 * bp });
    expect(layout.slot.y).toBeCloseTo(4 * bp + 2.5, 6);
    expect(layout.height).toBeCloseTo(4 * bp + 2.5 + 9.8 + .5 + 2 * bp, 6);
    expect(plan("rounded=true,shadow=true").layout(body).height).toBeCloseTo(4 * bp + 2.5 + 9.8 + .5 + 4 * bp, 6);
  });

  it("extends a box wider than \\textwidth into the margins", () => {
    const layout = plan("wd=\\paperwidth").layout(body);
    const fill = layout.paint.find(entry => entry.kind === "fill");
    // 64pt too wide, more than both margins shrink: the left margin goes entirely, the rest overhangs right.
    expect(fill?.x).toBeCloseTo(-theme.dimensions.textMarginLeftPt, 6);
    expect(fill?.w).toBeCloseTo(364, 6);
  });
});
