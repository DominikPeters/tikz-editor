import { describe, expect, it } from "vitest";

import { prepareBeamerDocument } from "../packages/core/src/beamer/index.js";
import { createIdentityMappedText } from "../packages/core/src/text/source-map.js";
import { withParagraphSkip } from "../packages/core/src/beamer/theme/template-block.js";
import { computerModernTexMetricProvider } from "../packages/core/src/text/tex/fonts/computer-modern.js";
import { buildNativeBeamerPageTrace } from "../scripts/lib/beamer-frame-compare.mjs";

// A block template that sets \parskip (poster fuzz plots-12 case 9): LaTeX's
// \@trivlist adds \parskip to \@topsep, so a center or list that text runs
// into sits one \parskip lower, and text after it starts a paragraph with its
// own \parskip. Expected values are LuaLaTeX traces
// (artifacts/poster-fixes/offsets/case9).
const deck = (body: string) => String.raw`\documentclass{beamer}
\setbeamercolor{block title}{fg=blue,bg=white}
\setbeamercolor{block body}{fg=black,bg=white}
\setbeamertemplate{navigation symbols}{}
\setbeamertemplate{block begin}{
  \begin{beamercolorbox}[colsep*=0ex,dp=2ex,center]{block title}
    \vskip0pt
    \usebeamerfont{block title}\insertblocktitle
  \end{beamercolorbox}
  {\parskip0pt\par}
  \usebeamerfont{block body}
  \begin{beamercolorbox}[colsep*=0ex]{block body}
  \raggedright
  \setlength{\parskip}{1ex}
}
\setbeamertemplate{block end}{
  \end{beamercolorbox}
  \vskip3ex
}
\begin{document}
\begin{frame}[t]
\begin{block}{Methods}
${body}
\end{block}
\end{frame}
\end{document}
`;

async function trace(source: string) {
  const render = await prepareBeamerDocument(source).renderFrame({ frameIndex: 0 });
  return buildNativeBeamerPageTrace(render, computerModernTexMetricProvider);
}

describe("a template \\parskip around trivlist environments", () => {
  it("breaks the paragraph before a center that text runs into, and after it", () => {
    const text = String.raw`Alpha.\begin{center}x\end{center}After.`;
    expect(withParagraphSkip(createIdentityMappedText(text, 0), 4, { from: 0, to: text.length }).text)
      .toBe(String.raw`Alpha.\par\vspace{4pt}\begin{center}x\end{center}\par\vspace{4pt}After.`);
    const vertical = String.raw`\begin{center}x\end{center}`;
    expect(withParagraphSkip(createIdentityMappedText(vertical, 0), 4, { from: 0, to: vertical.length }).text).toBe(vertical);
    // An explicit \par starts the next paragraph with \parskip too (run12b case 4).
    const explicit = String.raw`{\raggedright Alpha.\par}\tikz\fill (0,0) circle (1pt);\par Omega.\par`;
    expect(withParagraphSkip(createIdentityMappedText(explicit, 0), 4, { from: 0, to: explicit.length }).text)
      .toBe(String.raw`{\raggedright Alpha.\par\vspace{4pt}}\tikz\fill (0,0) circle (1pt);\par\vspace{4pt} Omega.\par`);
  });

  it.each(["center", "flushleft", "flushright"])("keeps paragraph skips in %s but lets a nested list set its own", name => {
    const body = String.raw`\begin{${name}}First\par Second\begin{itemize}\item A\par B\end{itemize}\end{${name}}`;
    const skipped = withParagraphSkip(createIdentityMappedText(body, 0), 4, { from: 0, to: body.length });
    expect(skipped.text).toBe(body.replace("First\\par", "First\\par\\vspace{4pt}"));
  });

  it("lowers a center after text, and the text after it, by \\parskip", async () => {
    const page = await trace(deck(String.raw`Alpha plots it.\begin{center}\rule{2cm}{1cm}\end{center}
After.`));
    expect(page.rectangles.find(rect => rect.id === "frame:0:block:0:body:line:1:math-rule:3:0")!.y).toBeCloseTo(55.9995, 3);
    expect(page.rectangles.find(rect => rect.id === "frame:0:block:0:template:1:background")!.height).toBeCloseTo(80.6204, 3);
    expect(page.lines.find(line => line.text === "After.")!.baselineY).toBeCloseTo(111.914, 3);
  });

  it("adds \\parskip after explicit \\par breaks", async () => {
    const page = await trace(deck(String.raw`\relax{\raggedright Alpha has a short argument.\par}\rule{1.8cm}{1.8cm}\par Omega is the conclusion.`));
    expect(page.lines.find(line => line.text === "Omegaistheconclusion.")!.baselineY).toBeCloseTo(116.8077, 3);
  });

  it("lowers an itemize after text by \\parskip", async () => {
    const page = await trace(deck(String.raw`Alpha plots it.\begin{itemize}\item One\end{itemize}`));
    expect(page.lines.find(line => line.text === "One")!.baselineY).toBeCloseTo(60.4752, 3);
  });
});
