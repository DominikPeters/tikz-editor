import { describe, expect, it } from "vitest";
import { parseBeamerFrameBody } from "../packages/core/src/beamer/content.js";
import { scanBeamerDocument } from "../packages/core/src/beamer/scan.js";
import { prepareBeamerDocument } from "../packages/core/src/beamer/index.js";
import { createBeamerProjectFiles } from "../packages/core/src/beamer/project-files.js";

// Expected values are LuaLaTeX traces of artifacts/poster-fixes/body/probes/cb-*.tex.
const deck = (body: string) => String.raw`\documentclass{beamer}
\setbeamertemplate{navigation symbols}{}
\setbeamercolor{mybox}{fg=red!70!black,bg=yellow!40}
\begin{document}
\begin{frame}[t]
${body}
\end{frame}
\end{document}`;
const ir = (source: string) => {
  const document = scanBeamerDocument(source);
  return parseBeamerFrameBody({ source, frame: document.frames[0], document });
};
async function layoutOf(source: string) {
  const rendered = await prepareBeamerDocument(source, {}).renderFrame({});
  const lines = rendered.layout.paragraphs.flatMap(paragraph => paragraph.report.lines.map(line => {
    const placement = paragraph.vlistLayout.linePlacements.find(candidate => candidate.lineIndex === line.lineIndex);
    return { text: source.slice(paragraph.sourceSpan.from, paragraph.sourceSpan.to).trim(), x: paragraph.bounds.x, baseline: paragraph.bounds.y + Number(placement?.y ?? 0) + Number(line.ascent) };
  }));
  return { lines, items: rendered.layout.items, diagnostics: rendered.diagnostics };
}

describe("beamercolorbox in frame content", () => {
  it("is a box in vertical mode, and stays a source card inside a paragraph", () => {
    const vertical = ir(deck(String.raw`Before.

\begin{beamercolorbox}[center]{mybox}Inside.\end{beamercolorbox}`));
    expect(vertical.children.map(node => node.kind === "block" ? node.packageBox : node.kind)).toEqual(["paragraph", "beamercolorbox"]);
    const inline = ir(deck(String.raw`Before
\begin{beamercolorbox}{mybox}Inside.\end{beamercolorbox}`));
    expect(inline.children.some(node => node.kind === "unsupported")).toBe(true);
  });

  it("lays out sep, center and wd as LuaLaTeX does", async () => {
    const { lines, items, diagnostics } = await layoutOf(deck(String.raw`Text before the box, long enough to wrap onto a second line of the frame body text.

\begin{beamercolorbox}[center,wd=.8\textwidth,sep=6pt]{mybox}
First centered paragraph in the box.

Second paragraph.
\end{beamercolorbox}

Text after the box.`));
    expect(diagnostics).toEqual([]);
    const fill = items.find(item => item.kind === "background" && item.id.includes("colorbox"));
    expect(fill?.bounds.width).toBeCloseTo(.8 * 307.289764, 2);
    const after = lines.find(line => line.text.startsWith("Text after"));
    const first = lines.find(line => line.text.startsWith("First centered"));
    expect(first).toBeDefined();
    expect(after).toBeDefined();
  });

  it("puts a leading colour box on a column's first line", async () => {
    const { lines } = await layoutOf(deck(String.raw`\begin{columns}[t]
\begin{column}{.45\textwidth}
\begin{beamercolorbox}[center]{mybox}
Column box text.
\end{beamercolorbox}
After in column.
\end{column}
\begin{column}{.45\textwidth}
Right column.
\end{column}
\end{columns}`));
    const box = lines.find(line => line.text.startsWith("Column box"));
    const right = lines.find(line => line.text.startsWith("Right column"));
    expect(box?.baseline).toBeCloseTo(right?.baseline ?? Number.NaN, 3);
    expect((lines.find(line => line.text.startsWith("After in"))?.baseline ?? 0) - (box?.baseline ?? 0)).toBeCloseTo(13.6, 3);
  });
  it("keeps a colour box that follows an \\input in a column", async () => {
    // Regression (poster metamorphic "split input"): the \input before the box
    // counted as paragraph text, so the box was taken as inline and dropped.
    const source = String.raw`\documentclass{beamer}
\begin{document}
\begin{frame}
\begin{columns}[t]
\begin{column}{.45\textwidth}
\input{part}
\begin{beamercolorbox}[sep=4pt]{block title}
Kappa sits in a colour box.
\end{beamercolorbox}
\end{column}
\end{columns}
\end{frame}
\end{document}`;
    const projectFiles = createBeamerProjectFiles(new Map([["part.tex", String.raw`\begin{block}{B}Beta.\end{block}`]]), "k");
    const rendered = await prepareBeamerDocument(source, { projectFiles }).renderFrame({});
    const texts = rendered.layout.paragraphs.map(paragraph => source.slice(paragraph.sourceSpan.from, paragraph.sourceSpan.to));
    expect(texts.some(text => text.includes("Kappa sits in a colour box."))).toBe(true);
  });
});
