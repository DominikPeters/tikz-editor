import { describe, expect, it } from "vitest";
import { renderBeamerFrame } from "../packages/core/src/beamer/index.js";
import { computerModernTexMetricProvider } from "../packages/core/src/text/tex/index.js";
import { buildNativeBeamerPageTrace } from "../scripts/lib/beamer-frame-compare.mjs";

// Reduced from Beamer slide and poster fuzzing. Page-relative baselines in TeX points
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
  it("keeps inner closing glue above the bottom of a column", async () => {
    const { line } = await frame("", String.raw`\begin{columns}[onlytextwidth,b]
\begin{column}{.6\textwidth}
\begin{enumerate}\item First\par\begin{description}\item[Key] \begin{tabular}{c}A\\B\\C\end{tabular}\end{description}\end{enumerate}
\end{column}
\begin{column}{.3\textwidth}Peer\end{column}
\end{columns}`);
    expect(line("Peer")?.baselineY).toBeCloseTo(67.210892, 2);
  });

  it("resets list spacing after a list buried inside rounded blocks", async () => {
    const { line } = await frame(String.raw`\usetheme{Madrid}`, String.raw`\begin{columns}[onlytextwidth,t]
\begin{column}{.7\textwidth}
\begin{enumerate}
\item \begin{exampleblock}{Outer}\begin{block}{Inner}\begin{center}\begin{description}\item[Key] First\end{description}\end{center}\end{block}\end{exampleblock}
\item \begin{enumerate}\item Alpha\item Beta\end{enumerate}
\end{enumerate}
\end{column}
\end{columns}`);
    expect(line("Beta")?.baselineY).toBeCloseTo(128.525162, 2);
  });

  it("keeps the parent counter in a sibling column after emitting the label", async () => {
    const { line } = await frame("", String.raw`\begin{enumerate}
\item Prior
\item \begin{columns}[onlytextwidth,T]
\begin{column}{.4\textwidth}\begin{flushright}Left\end{flushright}\end{column}
\begin{column}{.5\textwidth}\begin{enumerate}\item \rule{10pt}{20pt}\item Right\end{enumerate}\end{column}
\end{columns}
\end{enumerate}`);
    expect(line("2.1")?.baselineY).toBeCloseTo(60.028671, 2);
    expect(line("2.2Right")?.baselineY).toBeCloseTo(78.028671, 2);
  });

  it("adjusts the final block skip for the list paragraph spacing", async () => {
    const { line } = await frame("", String.raw`Intro\par {\footnotesize\begin{enumerate}
\item First
\item \begin{alertblock}{Title}\begin{itemize}\item Text\end{itemize}\end{alertblock}
\end{enumerate}\par}
\par Body`);
    expect(line("Body")?.baselineY).toBeCloseTo(84.011475, 2);
  });

  it("restores the headline font across horizontal fill", async () => {
    const { line } = await frame(String.raw`\institute{Lab}\title{Title}
\setbeamerfont{headline title}{size=\Large,series=\bfseries}
\setbeamertemplate{headline}{\begin{beamercolorbox}[wd=\paperwidth]{headline}\hspace{1cm}{\usebeamerfont{headline title}\insertshorttitle}\hfill\insertinstitute\hspace{1cm} \end{beamercolorbox}}`, "Body");
    expect(line("Title")?.glyphs[0]?.fontName).toBe("lmsans10-bold");
    expect(line("Lab")?.glyphs[0]?.fontName).toBe("lmsans8-regular");
    expect(line("Lab")?.glyphs[0]?.x).toBeCloseTo(325.920624, 2);
  });

  it("breaks before a full-width headline box and retains its trailing skip", async () => {
    const { line } = await frame(String.raw`\institute{Lab}\title{Title}
\setbeamerfont{headline title}{size=\Large,series=\bfseries}
\setbeamertemplate{headline}{\begin{beamercolorbox}[wd=\paperwidth]{headline}\hspace{1cm}{\usebeamerfont{headline title}\insertshorttitle}\hfill\vbox{\insertinstitute}\hspace{1cm} \end{beamercolorbox}}`, "Body");
    expect(line("Lab")?.baselineY).toBeCloseTo(16.993591, 2);
    expect(line("Body")?.baselineY).toBeCloseTo(43.284058, 2);
  });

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
