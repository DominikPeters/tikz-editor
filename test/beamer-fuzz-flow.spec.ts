import { describe, expect, it } from "vitest";
import { renderBeamerFrame } from "../packages/core/src/beamer/index.js";
import { computerModernTexMetricProvider } from "../packages/core/src/text/tex/index.js";
import { buildNativeBeamerPageTrace } from "../scripts/lib/beamer-frame-compare.mjs";

// Reduced from Beamer fuzz seed 89. Page-relative baselines in TeX points
// measured independently with LuaLaTeX and Beamer 3.72.
async function frame(preamble: string, body: string) {
  const page = await renderBeamerFrame(String.raw`\documentclass{beamer}
\usepackage{tikz}
${preamble}
\setbeamertemplate{navigation symbols}{}
\begin{document}
\begin{frame}[t]
${body}
\end{frame}
\end{document}`);
  expect(page.diagnostics).toEqual([]);
  const trace = buildNativeBeamerPageTrace(page, computerModernTexMetricProvider);
  return { svg: page.svg.svg, pictures: page.layout.embeddedTikz, line: (text: string) => trace.lines.find(item => item.text === text) };
}

describe("Beamer column and poster layout", () => {
  it("adds interline glue only once for a list inside a following alignment", async () => {
    const { line } = await frame("", String.raw`\begin{columns}[onlytextwidth,b]
\begin{column}{.6\textwidth}
\begin{enumerate}\item Before\end{enumerate}
\par\begin{flushright}\begin{itemize}\item \rule{10pt}{22pt}\end{itemize}\end{flushright}
\end{column}
\begin{column}{.3\textwidth}Peer\end{column}
\end{columns}`);
    expect(line("Peer")?.baselineY).toBeCloseTo(55.410919, 2);
  });

  it("retains the caption skip inside a rounded block", async () => {
    const { line } = await frame(String.raw`\usetheme{Madrid}`, String.raw`\begin{block}{First}Body\begin{figure}Plot\caption{Value}\end{figure}\end{block}
\begin{block}{Second}Tail\end{block}`);
    expect(line("Second")?.baselineY).toBeCloseTo(119.978775, 2);
  });

  it("keeps a template skip between blocks and removes the last one before centering", async () => {
    const { line } = await frame(String.raw`\setbeamertemplate{block begin}{\begin{beamercolorbox}{block title}\insertblocktitle\end{beamercolorbox}\begin{beamercolorbox}{block body}}
\setbeamertemplate{block end}{\end{beamercolorbox}\vskip18pt}`, String.raw`\begin{columns}[onlytextwidth,c]
\begin{column}{.5\textwidth}
\begin{block}{First}Body\end{block}
\begin{block}{Second}Tail\end{block}
\end{column}
\begin{column}{.4\textwidth}Peer\end{column}
\end{columns}`);
    expect(line("Second")?.baselineY).toBeCloseTo(65.490479, 2);
    expect(line("Peer")?.baselineY).toBeCloseTo(46.690125, 2);
  });

  it("places a lone picture after the spaces left by the block template", async () => {
    const { pictures } = await frame(String.raw`\setbeamertemplate{block begin}{\begin{beamercolorbox}{block title}\insertblocktitle\end{beamercolorbox}\begin{beamercolorbox}{block body}
\raggedright
}
\setbeamertemplate{block end}{\end{beamercolorbox}}`, String.raw`\begin{block}{First}
\begin{tikzpicture}\fill[magenta] (0,0) rectangle (1,1);\end{tikzpicture}
\end{block}`);
    expect(pictures[0]?.bounds.x).toBeCloseTo(32.0991, 2);
  });

  it("selects the type1cm triangle at the poster's 8.71pt text size", async () => {
    const { line } = await frame(String.raw`\usepackage[size=a3,scale=1.0]{beamerposter}`, String.raw`\begin{itemize}\item First\end{itemize}`);
    expect(line("I")?.glyphs[0]?.fontName).toBe("msam7");
  });

  it("paints a solid headline picture and reserves its height", async () => {
    const { svg, line } = await frame(String.raw`\definecolor{bar}{RGB}{18,137,67}
\setbeamertemplate{headline}{\centering\begin{tikzpicture}\fill[bar] (1,1) rectangle (4,2);\end{tikzpicture}\par}`, "Body");
    expect(svg).toContain('fill="#128943"');
    expect(line("Body")?.baselineY).toBeCloseTo(47.74321, 2);
  });

  it("packs a large plot with the TeX unit vector before placing the next block", async () => {
    const { line } = await frame(String.raw`\usepackage{pgfplots}
\pgfplotsset{compat=1.18}
\usepackage[size=a0,scale=1.0]{beamerposter}`, String.raw`\begin{block}{First}Body\begin{center}\begin{tikzpicture}\begin{axis}[width=450pt,height=640.19351pt]
\addplot[domain=-2:2,samples=25] {sin(deg(x))};
\end{axis}\end{tikzpicture}\end{center}\end{block}\begin{block}{Witness}Tail\end{block}`);
    expect(line("Witness")?.baselineY).toBeCloseTo(764.25558, 2);
  });
});
