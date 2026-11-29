import { describe, expect, it } from "vitest";

import { prepareBeamerDocument } from "../packages/core/src/beamer/index.js";
import { computerModernTexMetricProvider } from "../packages/core/src/text/tex/fonts/computer-modern.js";
import { buildNativeBeamerPageTrace } from "../scripts/lib/beamer-frame-compare.mjs";

// The default block template with only one of its two colour boxes coloured,
// and a block whose body starts with columns (poster fuzz plots-12 case 0,
// seed 20261129). A coloured title box closes with its colour separation, so
// its depth is zero and interline glue sees its whole height; a coloured body
// box below an uncoloured title is separated from it by interline glue, and
// its .75ex colour separation cancels the template's \vskip-.75ex. A leading
// columns hbox takes interline glue from the template's \vbox{} like a line.
// Expected values are LuaLaTeX traces (artifacts/poster-fixes/offsets/case0).
const deck = (preamble: string, body: string, title = "Methods") => String.raw`\documentclass{beamer}
${preamble}
\setbeamertemplate{navigation symbols}{}
\begin{document}
\begin{frame}[t]
\begin{block}{${title}}
${body}
\end{block}
\end{frame}
\end{document}
`;

async function trace(source: string) {
  const render = await prepareBeamerDocument(source).renderFrame({ frameIndex: 0 });
  return buildNativeBeamerPageTrace(render, computerModernTexMetricProvider);
}

describe("default blocks with one coloured box", () => {
  it("place a coloured title over an uncoloured body", async () => {
    const page = await trace(deck(String.raw`\setbeamercolor{block title}{fg=blue,bg=white}`, "Alpha is listed."));
    expect(page.rectangles.find(rect => rect.id === "frame:0:block:0:title:background")!.y).toBeCloseTo(12.6905, 3);
    expect(page.lines.find(line => line.role === "block-title")!.baselineY).toBeCloseTo(24.6648, 3);
    expect(page.lines.find(line => line.role === "block-body")!.baselineY).toBeCloseTo(42.3808, 3);
  });

  it("place a coloured body under an uncoloured title", async () => {
    const page = await trace(deck(String.raw`\setbeamercolor{block body}{bg=white}`, "Alpha is listed."));
    const body = page.rectangles.find(rect => rect.id === "frame:0:block:0:body:background")!;
    expect(body.y).toBeCloseTo(26.4105, 3);
    expect(body.height).toBeCloseTo(19.3707, 3);
    expect(page.lines.find(line => line.role === "block-title")!.baselineY).toBeCloseTo(25.2905, 3);
    expect(page.lines.find(line => line.role === "block-body")!.baselineY).toBeCloseTo(40.0105, 3);
  });

  // The title's descender (g) enters the interline glue above the body box.
  it("set a body that starts with columns a baselineskip below the template's empty vbox", async () => {
    const page = await trace(deck("", String.raw`\begin{columns}[onlytextwidth,t]\begin{column}{0.56\textwidth}Omega is the conclusion.\end{column}\begin{column}{0.38\textwidth}Neighbor\end{column}\end{columns}`, "Background"));
    expect(page.lines.find(line => line.role === "body")!.baselineY).toBeCloseTo(41.135, 3);
  });
});
