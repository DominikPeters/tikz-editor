import { describe, expect, it } from "vitest";

import { prepareBeamerDocument } from "../packages/core/src/beamer/index.js";

async function render(source: string) {
  const prepared = prepareBeamerDocument(source);
  const rendered = await prepared.renderFrame({});
  const paragraphs = rendered.layout.paragraphs.map(paragraph => ({
    id: paragraph.paragraphId,
    y: paragraph.bounds.y,
    text: paragraph.report.lines.flatMap(line => line.segments.map(segment => segment.text ?? "")).join(""),
    firstX: paragraph.bounds.x + Number(paragraph.report.lines[0]?.segments.find(segment => segment.kind === "text")?.x ?? 0),
  }));
  return { paragraphs, diagnostics: [...prepared.theme.diagnostics, ...rendered.diagnostics] };
}

describe("poster fuzzer findings, 2026-11-27", () => {
  // artifacts/poster-fixes/headline/berlin-and.tex: LuaLaTeX prints "Ann Author, Bob Builder"
  // (beamerbasetitle.sty: \insertshortauthor gobbles \inst, \and is \unskip, ).
  it("typesets \\and and \\inst in head and foot lines as \\insertshortauthor does", async () => {
    const { paragraphs } = await render(String.raw`\documentclass{beamer}
\usetheme{Berlin}
\title{T}\author{Ann Author\inst{1} \and Bob Builder}\institute{\inst{1} Fuzz Institute}
\begin{document}
\begin{frame}Body\end{frame}
\end{document}`);
    expect(paragraphs.find(paragraph => paragraph.id.endsWith("footline:author"))?.text).toBe("Ann Author, Bob Builder");
    expect(paragraphs.find(paragraph => paragraph.id.endsWith("footline:institute"))?.text).toBe("Fuzz Institute");
  });

  // artifacts/poster-fixes/headline/modelen.tex: LuaLaTeX gives \colw = 113.81102pt (4cm).
  it("assigns lengths as presentation mode reads the preamble, without diagnosing skipped ones", async () => {
    const { paragraphs, diagnostics } = await render(String.raw`\documentclass{beamer}
\newlength{\colw}
\setlength{\colw}{3cm}
\mode<article>{\setlength{\colw}{\linewidth minus 2\fboxsep}}
\mode<presentation>{\setlength{\colw}{4cm}}
\begin{document}
\begin{frame}\hspace{\colw}X\end{frame}
\end{document}`);
    expect(diagnostics.filter(item => item.code === "beamer-length-unsupported")).toEqual([]);
    expect(paragraphs[0]!.firstX - 28.452756).toBeCloseTo(113.81102, 3);
  });

  // rej-20261130 case 6: LuaLaTeX puts the second block directly below the first;
  // a column is a minipage at its natural height, so \vfill adds nothing.
  it("gives \\vfill between blocks in a column its natural size", async () => {
    const source = (separator: string) => String.raw`\documentclass{beamer}
\begin{document}
\begin{frame}[t]
\begin{columns}[T]
\begin{column}{0.4\textwidth}
\begin{block}{One}
A
\end{block}
${separator}
\begin{block}{Two}
B
\end{block}
\end{column}
\begin{column}{0.4\textwidth}
\begin{block}{Tall}
C\par C\par C\par C\par C\par C
\end{block}
\end{column}
\end{columns}
\end{frame}
\end{document}`;
    const title = (layout: Awaited<ReturnType<typeof render>>) => layout.paragraphs.find(paragraph => paragraph.id.endsWith("column:0:block:1:title"))!.y;
    expect(title(await render(source("\\vfill")))).toBeCloseTo(title(await render(source(""))), 3);
  });

  // artifacts/poster-fixes/headline/leadspace.tex: LuaLaTeX starts "Figure" 11.055pt (two
  // interword spaces) right of "Second": the template's line end inside the open colour box and
  // the line end after \begin{block}{title}.
  it("starts a block body with the spaces the template and the block header leave in its paragraph", async () => {
    const theme = String.raw`\setbeamertemplate{block begin}{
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
}`;
    const source = (body: string) => String.raw`\documentclass[final,14pt]{beamer}
\usepackage[size=a1,orientation=portrait,scale=1.0]{beamerposter}
${theme}
\begin{document}
\begin{frame}[t]
\begin{block}{Methods}
${body}
\end{block}
\end{frame}
\end{document}`;
    for (const body of ["Figure\\par Second", "\\relax{\\raggedright Figure\\par}\\begin{itemize}\\item x\\end{itemize}Second"]) {
      const { paragraphs } = await render(source(body));
      const first = paragraphs.find(paragraph => paragraph.text.startsWith("Figure"))!;
      expect(first.firstX - 28.452756).toBeCloseTo(2 * 5.527573, 2);
    }
  });
});
