import { describe, expect, it } from "vitest";

import { prepareBeamerDocument } from "../packages/core/src/beamer/index.js";
import { computerModernTexMetricProvider } from "../packages/core/src/text/tex/fonts/computer-modern.js";
import { buildNativeBeamerPageTrace } from "../scripts/lib/beamer-frame-compare.mjs";

// The default block template's body is a vbox (beamercolorbox, vmode): a final
// center, figure or table keeps \endtrivlist's closing \addvspace\@topsepadd
// (9pt here). Expected heights are LuaLaTeX traces of the same sources
// (artifacts/poster-fixes/offsets/figure; poster finding: a Results block
// ending in a captioned figure was 9pt short).
const deck = (body: string) => String.raw`\documentclass{beamer}
\usetheme{Berlin}
\setbeamertemplate{caption}[numbered]
\setbeamertemplate{navigation symbols}{}
\begin{document}
\begin{frame}[t]
\begin{block}{Results}
${body}
\end{block}
\end{frame}
\end{document}
`;

async function bodyHeight(source: string): Promise<number> {
  const render = await prepareBeamerDocument(source).renderFrame({ frameIndex: 0 });
  const rect = buildNativeBeamerPageTrace(render, computerModernTexMetricProvider).rectangles.find(entry => entry.id === "frame:0:block:0:body:background");
  return rect!.height;
}

describe("a block ending in a trivlist environment", () => {
  it("keeps the closing topsep of a captioned figure", async () => {
    expect(await bodyHeight(deck(String.raw`\begin{figure}
\rule{2cm}{1cm}
\caption{Average utility.}
\end{figure}`))).toBeCloseTo(80.759, 2);
  });

  it("keeps it for center and for a figure without a caption", async () => {
    const center = await bodyHeight(deck(String.raw`\begin{center}
\rule{2cm}{1cm}
\end{center}`));
    const figure = await bodyHeight(deck(String.raw`\begin{figure}
\rule{2cm}{1cm}
\end{figure}`));
    expect(center).toBeCloseTo(figure, 3);
    expect(figure).toBeCloseTo(51.099, 2);
  });

  it("has no depth after a closing list, so the next block ignores the last line's descenders", async () => {
    // LuaLaTeX: the Outlook title sits at 88.5908pt whether the last item ends in "it." or "gy."
    // (run12b case 5, artifacts/poster-fixes/offsets/r5/s.tex).
    const source = String.raw`\documentclass{beamer}
\setbeamertemplate{navigation symbols}{}
\begin{document}
\begin{frame}[t]
\begin{block}{Background}
\begin{itemize}\item Alpha is listed.\item Omega closes gy.\end{itemize}
\end{block}
\begin{exampleblock}{Outlook}
Figure Alpha shows Omega.
\end{exampleblock}
\end{frame}
\end{document}
`;
    const render = await prepareBeamerDocument(source).renderFrame({ frameIndex: 0 });
    const lines = buildNativeBeamerPageTrace(render, computerModernTexMetricProvider).lines;
    expect(lines.find(line => line.text === "Outlook")!.baselineY).toBeCloseTo(88.5908, 3);
  });
});
