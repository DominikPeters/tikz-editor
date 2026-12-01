import { describe, expect, it } from "vitest";
import { buildNativeBeamerPageTrace } from "../scripts/lib/beamer-frame-compare.mjs";
import { prepareBeamerDocument } from "../packages/core/src/beamer/index.js";
import { buildBeamerBuildModel } from "../packages/core/src/beamer/builds.js";
import { withTexGlyphOutlines } from "../packages/core/src/text/tex/fonts/glyph-outlines.js";
import { computerModernTexMetricProvider } from "../packages/core/src/text/tex/index.js";

// \beamerdefaultoverlayspecification and a frame's [<spec>] option
// (beamerbaseoverlay.sty, beamerbaseframe.sty): a plain \item and every
// environment that opens actionenv (blocks, theorems, proof, quote, columns,
// column) take the default specification. Expected pages are pdfLaTeX's
// (TeX Live 2023): the frame's page count and each page's text, line by line.
async function pages(document: string, frameIndex: number): Promise<string[]> {
  const prepared = prepareBeamerDocument(document);
  const first = await withTexGlyphOutlines(() => prepared.renderFrame({ frameIndex }));
  expect(first.diagnostics).toEqual([]);
  const result: string[] = [];
  for (let step = 1; step <= first.layout.stepCount; step++) {
    const render = await withTexGlyphOutlines(() => prepared.renderFrame({ frameIndex, step }));
    result.push(buildNativeBeamerPageTrace(render, computerModernTexMetricProvider).lines
      .map(line => line.glyphs.map(glyph => String.fromCodePoint(glyph.code)).join("")).join(" | "));
  }
  return result;
}

const preamble = String.raw`\documentclass{beamer}
\beamerdefaultoverlayspecification{<+->}
\newtheorem{claim}{Claim}
\begin{document}
`;

describe("\\beamerdefaultoverlayspecification", () => {
  it("uncovers items, blocks, theorems and quotes one by one", async () => {
    // The preview showed the whole frame on one page.
    expect(await pages(String.raw`${preamble}\begin{frame}{F1}
\begin{itemize}
\item One
\item Two
\end{itemize}
\begin{block}{Blk}Body\end{block}
\begin{theorem}Thm\end{theorem}
\begin{quote}Q\end{quote}
\end{frame}
\end{document}`, 0)).toEqual([
      "F1 | I | One",
      "F1 | I | One | I | Two",
      "F1 | I | One | I | Two | Blk | Body",
      "F1 | I | One | I | Two | Blk | Body | Theorem | Thm",
      "F1 | I | One | I | Two | Blk | Body | Theorem | Thm | Q",
    ]);
  });

  it("leaves an item's own specification and a list's [<spec>] in charge", async () => {
    const document = String.raw`${preamble}\begin{frame}{F2}
\begin{enumerate}
\item A
\item<1-> B
\item C
\end{enumerate}
\end{frame}
\begin{frame}{F4}
\begin{itemize}[<1->]
\item P
\item Q
\end{itemize}
\begin{description}
\item[a] d1
\item[b] d2
\end{description}
\end{frame}
\end{document}`;
    expect(await pages(document, 0)).toEqual(["F2 | 1.A | 2.B", "F2 | 1.A | 2.B | 3.C"]);
    expect(await pages(document, 1)).toEqual(["F4 | I | P | I | Q | ad1", "F4 | I | P | I | Q | ad1 | bd2"]);
  });

  it("gives each column, and the columns environment, a step", async () => {
    const document = String.raw`${preamble}\begin{frame}{C1}
\begin{columns}
\begin{column}{.4\textwidth}Left\end{column}
\begin{column}{.4\textwidth}Right\end{column}
\end{columns}
\end{frame}
\begin{frame}{C2}
\begin{claim}A claim\end{claim}
\begin{proof}A proof\end{proof}
\begin{alertblock}{T}x\end{alertblock}
\end{frame}
\end{document}`;
    // The columns environment shows nothing on its own first page.
    expect((await pages(document, 0)).map(page => page.split(" | ").sort().join(" | "))).toEqual(["C1", "C1 | Left", "C1 | Left | Right"]);
    expect(await pages(document, 1)).toEqual([
      "C2 | Claim | Aclaim",
      "C2 | Claim | Aclaim | Proof. | Aproof",
      "C2 | Claim | Aclaim | Proof. | Aproof | T | x",
    ]);
  });

  it("is reset by {}, scoped to its group in a frame, and replaced by a frame's [<spec>]", async () => {
    const document = String.raw`\documentclass{beamer}
\begin{document}
\begin{frame}[<+->]{D1}
\begin{itemize}
\item One
\item Two
\end{itemize}
\begin{block}{B}x\end{block}
\end{frame}
\begin{frame}{D2}
Intro.\par{\beamerdefaultoverlayspecification{<+->}
\begin{itemize}
\item A
\item B
\end{itemize}}
\begin{itemize}
\item C
\item D
\end{itemize}
\end{frame}
\beamerdefaultoverlayspecification{<+(1)->}
\begin{frame}{D3}
\begin{itemize}
\item E
\item F
\end{itemize}
\end{frame}
\beamerdefaultoverlayspecification{}
\begin{frame}{F3}
\begin{itemize}
\item X
\item Y
\end{itemize}
Text \action{acted} \begin{onlyenv}only\end{onlyenv}
\end{frame}
\end{document}`;
    expect(await pages(document, 0)).toEqual(["D1 | I | One", "D1 | I | One | I | Two", "D1 | I | One | I | Two | B | x"]);
    expect(await pages(document, 1)).toEqual(["D2 | Intro. | I | A | I | C | I | D", "D2 | Intro. | I | A | I | B | I | C | I | D"]);
    expect(await pages(document, 2)).toEqual(["D3", "D3 | I | E", "D3 | I | E | I | F"]);
    // \action and onlyenv without a specification were shown as source text.
    expect(await pages(document, 3)).toEqual(["F3 | I | X | I | Y | Textactedonly"]);
  });

  it("is not shown in a frame title or subtitle, and does not reach the body from there", async () => {
    // pdfLaTeX: one page each; the declarations were shown as source text.
    const document = String.raw`\documentclass{beamer}
\begin{document}
\begin{frame}{Title}{\beamerdefaultoverlayspecification{<+->}Sub}
\begin{itemize}
\item One
\item Two
\end{itemize}
\end{frame}
\begin{frame}
\frametitle{\beamerdefaultoverlayspecification{}Head}
\framesubtitle{\beamerdefaultoverlayspecification{<+->}Low}
Body
\end{frame}
\end{document}`;
    expect(await pages(document, 0)).toEqual(["Title | Sub | I | One | I | Two"]);
    expect(await pages(document, 1)).toEqual(["Head | Low | Body"]);
  });

  it("lists inherited rules in the builds panel as not editable", () => {
    const model = buildBeamerBuildModel(String.raw`${preamble}\begin{frame}{F}
\begin{itemize}
\item One
\end{itemize}
\begin{block}{B}x\end{block}
\end{frame}
\end{document}`, "frame:0");
    expect(model?.rows.filter(row => row.kind === "content").map(row => [row.provenance, row.editable])).toEqual([
      ["list-default", false], ["list-default", false],
    ]);
  });
});
