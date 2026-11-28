import { describe, expect, it } from "vitest";

import { prepareBeamerDocument } from "../packages/core/src/beamer/index.js";
import { computerModernTexMetricProvider } from "../packages/core/src/text/tex/fonts/computer-modern.js";
import { buildNativeBeamerPageTrace } from "../scripts/lib/beamer-frame-compare.mjs";

// The default block with coloured title and body: the title box opens with
// `.75ex` of the surrounding font and closes with `.75ex` of the title font
// (beamerinnerthemedefault.sty). Expected baselines are LuaLaTeX traces of the
// same sources (poster fuzz finding 4, artifacts/poster-fuzz/reduce).
const COLORS = String.raw`\setbeamercolor{block title}{fg=blue,bg=white}\setbeamercolor{block body}{fg=black,bg=white}`;
const deck = (head: string, body: string) => `${head}
\\setbeamertemplate{navigation symbols}{}
${COLORS}
\\begin{document}
\\begin{frame}[t]
\\begin{block}{Background}
${body}
\\end{block}
\\end{frame}
\\end{document}
`;

async function baselines(source: string): Promise<{ title: number; body: number }> {
  const render = await prepareBeamerDocument(source).renderFrame({ frameIndex: 0 });
  const lines = buildNativeBeamerPageTrace(render, computerModernTexMetricProvider).lines;
  return { title: lines.find(line => line.role === "block-title")!.baselineY, body: lines.find(line => line.role === "block-body")!.baselineY };
}

describe("coloured default blocks", () => {
  it("start the body a body baselineskip below the title box on a poster", async () => {
    const { title, body } = await baselines(deck(String.raw`\documentclass[final,11pt]{beamer}
\usepackage[size=custom,width=100,height=70,orientation=portrait,scale=1.0]{beamerposter}`, "Alpha holds for every n. Omega follows."));
    expect(title).toBeCloseTo(41.456, 2);
    expect(body).toBeCloseTo(86.699, 2);
  });

  it("do so on a slide, where the title font is larger than the text's", async () => {
    const { body } = await baselines(deck(String.raw`\documentclass{beamer}`, String.raw`Alpha holds for every $n$:\[ \sum_{i=1}^{n} x_i \leq n^2 \]Omega follows.`));
    expect(body).toBeCloseTo(44.221, 2);
  });
});
