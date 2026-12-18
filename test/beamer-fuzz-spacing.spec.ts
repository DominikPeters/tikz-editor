import { describe, expect, it } from "vitest";
import { renderBeamerFrame } from "../packages/core/src/beamer/index.js";
import { computerModernTexMetricProvider } from "../packages/core/src/text/tex/index.js";
import { buildNativeBeamerPageTrace } from "../scripts/lib/beamer-frame-compare.mjs";

function slide(body: string, size = 11, theme = "Boadilla"): string {
  return String.raw`\documentclass[${size}pt]{beamer}
\usepackage{tikz}
\usetheme{${theme}}
\setbeamertemplate{navigation symbols}{}
\begin{document}
\begin{frame}[t,shrink=5]{Spacing}
${body}
\end{frame}
\end{document}`;
}

// Baselines checked against independent LuaLaTeX renders of these small cases.
// Assert painted positions, including the frame shrink transform.
const cases = [
  {
    name: "starts a rounded block's flush environment without an extra lineskip",
    source: slide(String.raw`\begin{block}{Alpha}\begin{flushleft}\begin{tikzpicture}\draw (0,0) rectangle (2,1);\node at (1,.5){Box};\end{tikzpicture}\end{flushleft}\par Tail\end{block}\par Witness`),
    baselines: [["Alpha", 46.952881], ["Box", 72.597809], ["Tail", 104.221405], ["Witness", 124.395721]],
  },
  {
    name: "combines a terminal display skip with a default block's closing list skip",
    source: slide(String.raw`\begin{exampleblock}{Alpha}\begin{enumerate}\item First\item \begin{itemize}\item Second\item \[\begin{aligned}a+b&=c\\d-e&=f\end{aligned}\]\end{itemize}\end{enumerate}\end{exampleblock}\par\begin{tikzpicture}\node {Witness};\end{tikzpicture}`, 9, "default"),
    baselines: [["Alpha", 40.755554], ["Witness", 109.287582]],
  },
  {
    name: "starts a display after nested columns without another empty-line baseline",
    source: slide(String.raw`\begin{columns}[onlytextwidth,T]\begin{column}{.46\textwidth}\begin{columns}[onlytextwidth,c]\begin{column}{.38\textwidth}Alpha\end{column}\begin{column}{.58\textwidth}\[E=\sum_{i=1}^{n}w_i x_i\]\end{column}\end{columns}\par\[E=\sum_{i=1}^{n}w_i x_i\]\par Tail\end{column}\begin{column}{.46\textwidth}Peer\end{column}\end{columns}\par Witness`, 12),
    baselines: [["Alpha", 66.31813], ["Tail", 136.525543], ["Witness", 145.501419]],
  },
  {
    name: "keeps the negative paragraph skip of an inherited item before an external block",
    source: slide(String.raw`\begin{itemize}\item First\item \begin{columns}[onlytextwidth,t]\begin{column}{.38\textwidth}\begin{itemize}\item \begin{block}{Alpha}Inside\end{block}\item Second\item Third\end{itemize}\end{column}\begin{column}{.58\textwidth}Peer\end{column}\end{columns}\end{itemize}\par\begin{tikzpicture}\node {Witness};\end{tikzpicture}`, 9, "Madrid"),
    baselines: [["Alpha", 71.001877], ["Inside", 84.294708], ["Second", 112.410843], ["Third", 122.861176], ["Witness", 135.520981]],
  },
  {
    name: "retains the anonymous flushleft item after external blocks",
    source: slide(String.raw`\begin{columns}[onlytextwidth,c]\begin{column}{.46\textwidth}\begin{flushleft}\begin{exampleblock}{Alpha}First\end{exampleblock}\begin{block}{Beta}Second\end{block}\end{flushleft}\par Tail\end{column}\begin{column}{.5\textwidth}Peer\end{column}\end{columns}\par Witness`),
    baselines: [["Alpha", 56.453539], ["Beta", 97.659095], ["Tail", 154.467184], ["Peer", 95.606793], ["Witness", 162.751208]],
  },
  {
    name: "restores alignment skips between separate cramped lists",
    source: slide(String.raw`\begin{exampleblock}{Alpha}\begin{itemize}\item First\item Second\end{itemize}\par\begin{flushright}Right\end{flushright}\par\begin{description}\item[Stage] Third\end{description}\end{exampleblock}\par Witness`),
    baselines: [["Right", 96.919545], ["StageThird", 121.240313], ["Witness", 143.443179]],
  },
  {
    name: "selects display skips from the empty line and equation width",
    source: slide(String.raw`\begin{columns}[onlytextwidth,T]\begin{column}{.22\textwidth}\[\begin{pmatrix}a&b\\c&d\end{pmatrix}\begin{pmatrix}x\\y\end{pmatrix}\]\end{column}\begin{column}{.7\textwidth}\[\begin{aligned}a+b&=c\\d-e&=f\end{aligned}\]\end{column}\end{columns}\par Witness`),
    baselines: [["Witness", 82.28911]],
  },
  {
    name: "uses normal skips after an explicit paragraph in center",
    source: slide(String.raw`\begin{center}Alpha\par \[\begin{pmatrix}a&b\\c&d\end{pmatrix}\begin{pmatrix}x\\y\end{pmatrix}\]\end{center}\par Witness`),
    baselines: [["Alpha", 50.047487], ["Witness", 118.828644]],
  },
  {
    name: "breaks after the anonymous center label before an overwide table",
    source: slide(String.raw`\begin{columns}[onlytextwidth,T]\begin{column}{.22\textwidth}Alpha\par\begin{center}\begin{tabular}{lrr}Method&Cost&Error\\\hline Fresh&12&17\\Local&14&1\\\end{tabular}\end{center}\par Tail\end{column}\begin{column}{.7\textwidth}Peer\end{column}\end{columns}\par Witness`, 12),
    baselines: [["Alpha", 48.556689], ["MethodCostError", 82.425209], ["Tail", 132.850907], ["Peer", 48.556689], ["Witness", 141.826791]],
  },
  {
    name: "inserts interline glue after nested columns",
    source: slide(String.raw`\begin{columns}[onlytextwidth,T]\begin{column}{.46\textwidth}\begin{columns}[onlytextwidth,b]\begin{column}{.46\textwidth}Alpha\end{column}\begin{column}{.5\textwidth}Beta\end{column}\end{columns}\par \begin{tabular}{lrr}Method&Cost&Error\\\hline Fresh&12&17\\Local&14&1\\\end{tabular}\par Tail\end{column}\begin{column}{.5\textwidth}Peer\end{column}\end{columns}\par Witness`),
    baselines: [["MethodCostError", 56.110348], ["Tail", 94.376904], ["Witness", 102.660928]],
  },
  {
    name: "keeps list depth and pending labels inside default blocks",
    source: slide(String.raw`\begin{columns}[onlytextwidth,c]\begin{column}{.46\textwidth}\begin{itemize}\item First\item\begin{alertblock}{Alpha}\begin{enumerate}\item Second\item \[\begin{pmatrix}a&b\\c&d\end{pmatrix}\begin{pmatrix}x\\y\end{pmatrix}\]\end{enumerate}\end{alertblock}\item\begin{alertblock}{Beta}Third\end{alertblock}\end{itemize}\end{column}\begin{column}{.5\textwidth}Peer\end{column}\end{columns}\par Witness`, 9, "default"),
    baselines: [["Alpha", 54.958853], ["Beta", 114.897377], ["Peer", 84.997941], ["Witness", 145.437041]],
  },
  {
    name: "honors pending parent items at sibling list and external block boundaries",
    source: slide(String.raw`\begin{itemize}\item\begin{enumerate}\item First\item Second\end{enumerate}\par\begin{description}\item[Stage]\begin{block}{Alpha}Third\end{block}\item[Next]\begin{columns}[onlytextwidth,T]\begin{column}{.46\textwidth}Fourth\end{column}\begin{column}{.5\textwidth}Fifth\end{column}\end{columns}\end{description}\item Tail\end{itemize}\par Witness`),
    baselines: [["Alpha", 74.713116], ["Fourth", 126.014972], ["Fifth", 126.129404], ["Tail", 151.155142], ["Witness", 166.92564]],
  },
  {
    name: "omits the anonymous alignment label consumed by a list inside a block",
    source: slide(String.raw`\begin{itemize}\item\begin{flushright}\begin{block}{Alpha}\begin{itemize}\item First\item Second\end{itemize}\end{block}\end{flushright}\item Tail\end{itemize}\par Witness`),
    baselines: [["Alpha", 49.803329], ["Tail", 99.274241], ["Witness", 115.044739]],
  },
  {
    name: "uses the nested ball template for an enumerate inside a column",
    source: slide(String.raw`\begin{enumerate}\item \begin{columns}[onlytextwidth,T]\begin{column}{.5\textwidth}\begin{enumerate}\item Alpha\item Beta\end{enumerate}\end{column}\end{columns}\end{enumerate}\par Witness`, 11, "Madrid"),
    baselines: [["2", 68.745193], ["Alpha", 54.885223], ["Witness", 80.259857]],
  },
  {
    name: "respects a scoped raggedleft declaration before a display",
    source: slide(String.raw`First\par {\footnotesize\raggedleft \[x=y\]\par} Tail`, 10, "Boadilla"),
    baselines: [["x=y", 63.490189], ["Tail", 80.590729]],
  },
  {
    name: "applies interline glue once when a list follows a column block",
    source: slide(String.raw`\begin{columns}[onlytextwidth,T]\begin{column}{.5\textwidth}\begin{block}{Title}First\end{block}\par\begin{description}\item[Stage] Alpha\end{description}\end{column}\end{columns}\par Witness`, 11, "Madrid"),
    baselines: [["StageAlpha", 99.653366], ["Witness", 109.965958]],
  },
  {
    name: "keeps the size of the outer list for its closing skip",
    source: slide(String.raw`First\par {\small\begin{itemize}\item Alpha\item \begin{enumerate}\item Beta\end{enumerate}\end{itemize}\par} Witness`, 12, "Madrid"),
    baselines: [["Beta", 91.908447], ["Witness", 114.234146]],
  },
  {
    name: "opens a nested list after an item ending in display math",
    source: slide(String.raw`\begin{description}\item[First] \[x=y\]\par\begin{description}\item[Stage] Alpha\end{description}\end{description}\par Witness`, 10, "Madrid"),
    baselines: [["StageAlpha", 80.526382], ["Witness", 94.776825]],
  },
  {
    name: "retains the parent paragraph skip when the next item starts a list",
    source: slide(String.raw`\begin{columns}[onlytextwidth,T]\begin{column}{.5\textwidth}{\small\centering\begin{itemize}\item {\scriptsize\centering \[x=y\]\par}\item \begin{description}\item[Stage] Alpha\end{description}\end{itemize}\par}\end{column}\end{columns}\par Witness`, 10, "Madrid"),
    baselines: [["StageAlpha", 87.619659], ["Witness", 96.924255]],
  },
  {
    name: "closes the previous list before a sibling starting with a nested list",
    source: slide(String.raw`\begin{block}{Title}\begin{description}\item[Stage] First\end{description}\par\begin{itemize}\item \begin{enumerate}\item Alpha\end{enumerate}\end{itemize}\end{block}\par Witness`, 11, "Madrid"),
    baselines: [["Alpha", 86.638031], ["Witness", 108.540985]],
  },
  {
    name: "combines the closing list skip with a terminal block skip",
    source: slide(String.raw`\begin{alertblock}{Title}\begin{enumerate}\item First\item \begin{block}{Alpha}Beta\end{block}\end{enumerate}\end{alertblock}\par Witness`, 9, "default"),
    baselines: [["Beta", 82.463791], ["Witness", 111.819717]],
  },
  {
    name: "keeps the center environment around a column list",
    source: slide(String.raw`\begin{columns}[onlytextwidth,t]\begin{column}{.5\textwidth}\begin{center}\begin{itemize}\item Alpha\item Beta\end{itemize}\end{center}\end{column}\end{columns}\par Witness`, 10, "Madrid"),
    baselines: [["Alpha", 66.27594], ["Witness", 85.324051]],
  },
  {
    name: "uses the previous line depth before a column display",
    source: slide(String.raw`\begin{columns}[onlytextwidth,T]\begin{column}{.5\textwidth}\begin{itemize}\item Deep\end{itemize}\par\[x=y\]\par Tail\end{column}\end{columns}\par Witness`, 11, "Madrid"),
    baselines: [["x=y", 83.17453], ["Tail", 102.270142]],
  },
  {
    name: "keeps the display depth and closing skip before the next list",
    source: slide(String.raw`\begin{columns}[onlytextwidth,T]\begin{column}{.5\textwidth}First\par\begin{center}\[\begin{pmatrix}a&b\\c&d\end{pmatrix}\]\end{center}\par\begin{description}\item[Stage] Alpha\end{description}\end{column}\end{columns}\par Witness`, 9, "Madrid"),
    baselines: [["StageAlpha", 107.684464], ["Witness", 116.329742]],
  },
  {
    name: "uses the surrounding cramped list spacing in a column",
    source: slide(String.raw`\begin{itemize}\item \begin{columns}[onlytextwidth,t]\begin{column}{.5\textwidth}\begin{flushleft}\begin{exampleblock}{Alpha}Beta\end{exampleblock}\end{flushleft}\end{column}\end{columns}\end{itemize}\par Witness`, 11, "Madrid"),
    baselines: [["Alpha", 70.259323], ["Witness", 117.059769]],
  },
  {
    name: "starts a grouped block after the column's empty line",
    source: slide(String.raw`\begin{columns}[onlytextwidth,c]\begin{column}{.5\textwidth}{\small\raggedright \begin{alertblock}{Alpha}Beta\end{alertblock}\par}\end{column}\end{columns}\par Witness`, 12, "Madrid"),
    baselines: [["Alpha", 60.375656], ["Witness", 89.690125]],
  },
  {
    name: "honors a scoped baseline when a block follows another block",
    source: slide(String.raw`\begin{columns}[onlytextwidth,T]\begin{column}{.5\textwidth}\begin{block}{Title}First\end{block}\par {\scriptsize\raggedright \begin{block}{Alpha}Beta\end{block}\par}\end{column}\end{columns}\par Witness`, 9, "default"),
    baselines: [["Alpha", 70.142914], ["Witness", 85.894409]],
  },
  {
    name: "combines adjacent alignment skips after a short display",
    source: slide(String.raw`\begin{columns}[onlytextwidth,T]\begin{column}{.5\textwidth}\begin{flushleft}\[x=y\]\end{flushleft}\par\begin{center}\[\begin{pmatrix}a&b\\c&d\end{pmatrix}\]\end{center}\par\begin{description}\item[Stage] Alpha\end{description}\end{column}\end{columns}\par Witness`, 9, "Madrid"),
    baselines: [["cd", 101.032303], ["StageAlpha", 121.675522]],
  },
  {
    name: "closes the nested list once before the parent item's display",
    source: slide(String.raw`\begin{enumerate}\item First\item<1->\begin{description}\item[Stage] Alpha\end{description}\par\[x=y\]\end{enumerate}\par Witness`, 11, "Madrid"),
    baselines: [["x=y", 90.644104], ["Witness", 125.510223]],
  },
  {
    name: "keeps a pending label when columns precede the nested list",
    source: slide(String.raw`\begin{enumerate}\item First\item \begin{columns}[onlytextwidth,c]\begin{column}{.5\textwidth}Alpha\end{column}\end{columns}\begin{enumerate}\item Second\end{enumerate}\end{enumerate}\par Witness`, 11, "Madrid"),
    baselines: [["Second", 76.20372], ["Witness", 91.974228]],
  },
  {
    name: "places centered columns at the top of a default block",
    source: slide(String.raw`\begin{exampleblock}{Title}\begin{columns}[onlytextwidth,c]\begin{column}{.5\textwidth}Alpha\par Bravo\par Charlie\end{column}\end{columns}\end{exampleblock}\par Witness`, 11, "default"),
    baselines: [["Alpha", 55.276047], ["Witness", 92.250992]],
  },
  {
    name: "merges nested list and alignment skips inside a parent item",
    source: slide(String.raw`\begin{itemize}\item Alpha\begin{description}\item[Stage] Beta\end{description}\par\begin{flushleft}Bravo\end{flushleft}\end{itemize}\par Witness`, 11, "default"),
    baselines: [["Bravo", 73.987976], ["Witness", 89.758484]],
  },
  {
    name: "merges the display skip with a following alignment in a column",
    source: slide(String.raw`\begin{columns}[onlytextwidth,t]\begin{column}{.5\textwidth}\begin{enumerate}\item \[x=y\]\par\begin{flushleft}Alpha\end{flushleft}\end{enumerate}\end{column}\end{columns}\par Witness`, 12, "Madrid"),
    baselines: [["Alpha", 103.593796], ["Witness", 114.667358]],
  },
  {
    name: "inserts a baseline for an explicit paragraph between two displays",
    source: slide(String.raw`\begin{columns}[onlytextwidth,t]\begin{column}{.5\textwidth}\[\begin{pmatrix}a&b\\c&d\end{pmatrix}\]\par\[x=y\]\par Alpha\end{column}\end{columns}\par Witness`, 9, "default"),
    baselines: [["x=y", 74.101639], ["Alpha", 89.254608]],
  },
  {
    name: "clears the depth of a default block ending in a nested block",
    source: slide(String.raw`\begin{block}{Title}\begin{exampleblock}{Inner}\begin{tabular}{ll}A&B\\C&D\end{tabular}\end{exampleblock}\end{block}\par Witness`, 11, "default"),
    baselines: [["Inner", 65.72699], ["Witness", 111.047745]],
  },
  {
    name: "carries the outer enumerate counter into a default block",
    source: slide(String.raw`\begin{enumerate}\item Alpha\item \begin{exampleblock}{Title}\begin{enumerate}\item Bravo\item Charlie\end{enumerate}\end{exampleblock}\end{enumerate}\par Witness`, 9, "default"),
    baselines: [["2.2.1Bravo", 62.664276], ["2.2Charlie", 71.214554]],
  },
  {
    name: "combines the display and closing list skips within a column",
    source: slide(String.raw`\begin{columns}[onlytextwidth,b]\begin{column}{.5\textwidth}\begin{enumerate}\item \[x=y\]\end{enumerate}\par Alpha\end{column}\end{columns}\par Witness`, 9, "default"),
    baselines: [["Alpha", 64.411407], ["Witness", 74.81424]],
  },
  {
    name: "clears the depth of a default block ending in list glue",
    source: slide(String.raw`\begin{block}{Title}\begin{itemize}\item Ending\end{itemize}\end{block}\par Witness`, 9, "default"),
    baselines: [["Ending", 54.114044], ["Witness", 71.978409]],
  },
  {
    name: "shares the block's closing skip with an alignment in a column",
    source: slide(String.raw`\begin{columns}[onlytextwidth,t]\begin{column}{.5\textwidth}\begin{block}{Title}Alpha\end{block}\par\begin{flushleft}Bravo\end{flushleft}\end{column}\end{columns}\par Witness`, 12, "Madrid"),
    baselines: [["Bravo", 118.489853], ["Witness", 127.465729]],
  },
  {
    name: "uses first-level spacing after a list in a nested column",
    source: slide(String.raw`\begin{columns}[onlytextwidth,c]\begin{column}{.6\textwidth}\begin{itemize}\item \begin{columns}[onlytextwidth,c]\begin{column}{.5\textwidth}\begin{enumerate}\item First\end{enumerate}\end{column}\end{columns}\item Second\item \begin{itemize}\item \[x=y\]\item Third\end{itemize}\end{itemize}\end{column}\end{columns}\par Witness`, 9, "default"),
    baselines: [["Third", 79.659348]],
  },
  {
    name: "preserves nested spacing after a column with only prose",
    source: slide(String.raw`\begin{columns}[onlytextwidth,c]\begin{column}{.6\textwidth}\begin{itemize}\item \begin{columns}[onlytextwidth,c]\begin{column}{.5\textwidth}First\end{column}\end{columns}\item Second\item \begin{itemize}\item \[x=y\]\item Third\end{itemize}\end{itemize}\end{column}\end{columns}\par Witness`, 9, "default"),
    baselines: [["Third", 88.162094]],
  },
  {
    name: "uses the parent paragraph skip for a sibling after a centered nested list",
    source: slide(String.raw`Firstline\par {\footnotesize\begin{itemize}\item First\item \begin{center}\begin{enumerate}\item Alpha\end{enumerate}\end{center}\par\begin{enumerate}\item Bravo\end{enumerate}\item Tail\end{itemize}\par}\par Witness`, 9, "Madrid"),
    baselines: [["Bravo", 75.842392], ["Witness", 100.495667]],
  },
  {
    name: "uses the parent paragraph skip after a nested first item",
    source: slide(String.raw`Firstline\par {\footnotesize\begin{itemize}\item \begin{enumerate}\item Alpha\end{enumerate}\par\begin{enumerate}\item Bravo\end{enumerate}\item Tail\end{itemize}\par}\par Witness`, 9, "Madrid"),
    baselines: [["Bravo", 66.342117], ["Witness", 90.995392]],
  },
  {
    name: "retains the depth of a display when a transferred label suppresses the closing skip",
    source: slide(String.raw`\begin{description}\item[Outer] \begin{columns}[onlytextwidth,b]\begin{column}{.5\textwidth}Alpha\par Bravo\par Charlie\par Delta\par Echo\end{column}\begin{column}{.4\textwidth}\begin{description}\item[Inner] \[\begin{aligned}a+b&=c\\ d-e&=f\end{aligned}\]\end{description}\end{column}\end{columns}\end{description}\par Witness`, 10, "Madrid"),
    baselines: [["Inner", 75.510162], ["Witness", 112.713333]],
  },
  {
    name: "preserves the alignment skip before a block in a small list",
    source: slide(String.raw`Firstline\par {\footnotesize\begin{enumerate}\item Alpha\par\begin{flushleft}Bravo\end{flushleft}\item \begin{block}{Title}Inside\end{block}\end{enumerate}\par}\par Witness`, 9, "Madrid"),
    baselines: [["Title", 80.616241], ["Witness", 122.790924]],
  },
  {
    name: "drops the final alignment skip after columns in a rounded block",
    source: slide(String.raw`\begin{exampleblock}{Title}\begin{columns}[onlytextwidth,c]\begin{column}{.5\textwidth}Alpha\end{column}\end{columns}\par\begin{flushright}Bravo\end{flushright}\end{exampleblock}\par Witness`, 12, "Madrid"),
    baselines: [["Bravo", 98.213379], ["Witness", 119.242294]],
  },
  {
    name: "uses the scoped baseline before a frame block",
    source: slide(String.raw`First\par {\small\begin{block}{Title}Inside\end{block}\par}\par Witness`, 9, "default"),
    baselines: [["Title", 49.305939], ["Witness", 71.109131]],
  },
  {
    name: "uses first-level registers after a rounded block containing a list",
    source: slide(String.raw`\begin{columns}[onlytextwidth,T]\begin{column}{.5\textwidth}\begin{enumerate}\item \begin{block}{Title}\begin{enumerate}\item Alpha\end{enumerate}\end{block}\item \begin{itemize}\item Bravo\item Charlie\end{itemize}\end{enumerate}\end{column}\end{columns}\par Witness`, 12, "Boadilla"),
    baselines: [["Charlie", 117.729034], ["Witness", 126.705353]],
  },
  {
    name: "keeps the color boundary between alignments before a display",
    source: slide(String.raw`\begin{block}{Title}\begin{flushleft}First\end{flushleft}\par {\small\color{blue}\raggedleft\begin{flushright}\[\begin{pmatrix}a&b\\c&d\end{pmatrix}\]\end{flushright}\par}\par\begin{columns}[onlytextwidth,b]\begin{column}{.5\textwidth}Alpha\end{column}\end{columns}\end{block}\par Witness`, 12, "default"),
    baselines: [["ab", 126.869049], ["Alpha", 162.977814]],
  },
  {
    name: "suppresses the opening skip of a list that consumes a pending alignment label",
    source: slide(String.raw`First\par \begin{flushright}\begin{columns}[onlytextwidth,b]\begin{column}{.5\textwidth}\begin{description}\item[Inner] Alpha\item[Next] Bravo\end{description}\end{column}\end{columns}\end{flushright}\par Witness`, 9, "Madrid"),
    baselines: [["InnerAlpha", 59.738464], ["Witness", 86.244293]],
  },
  {
    name: "merges a block's closing skip with a following alignment",
    source: slide(String.raw`First\par {\small\begin{exampleblock}{Title}Inside\end{exampleblock}\begin{flushright}Alpha\end{flushright}\par}\par Witness`, 9, "Madrid"),
    baselines: [["Alpha", 91.23381], ["Witness", 107.336823]],
  },
  {
    name: "merges the display skip with the closing alignment skip through a nested list",
    source: slide(String.raw`First\par {\footnotesize\begin{flushright}\begin{enumerate}\item Alpha\item \[x=y\]\end{enumerate}\end{flushright}\par}\par Witness`, 9, "Madrid"),
    baselines: [["x=y", 72.992325], ["Witness", 89.095337]],
  },
  {
    name: "keeps paragraph glue after an alignment that started an item",
    source: slide(String.raw`First\par {\footnotesize\begin{enumerate}\item \begin{flushright}Alpha\end{flushright}\item Bravo\end{enumerate}\par}\par Witness`, 9, "Madrid"),
    baselines: [["Bravo", 62.542038], ["Witness", 75.794952]],
  },
  {
    name: "resolves the depth of nested bottom-aligned columns after a display",
    source: slide(String.raw`\begin{columns}[onlytextwidth,b]\begin{column}{.46\textwidth}Alpha\par Bravo\par Charlie\par Delta\par Echo\end{column}\begin{column}{.5\textwidth}\begin{columns}[onlytextwidth,b]\begin{column}{.46\textwidth}\begin{flushleft}\[\begin{aligned}a+b&=c\\ d-e&=f\end{aligned}\]\end{flushleft}\end{column}\begin{column}{.5\textwidth}\begin{center}\[x=y\]\end{center}\end{column}\end{columns}\end{column}\end{columns}\par Witness`, 11, "Madrid"),
    baselines: [["a+b=c", 79.927734], ["x=y", 97.441818], ["Witness", 112.494812]],
  },
  {
    name: "retains display depth when an alignment consumes a transferred label",
    source: slide(String.raw`\begin{description}\item[Outer] \begin{columns}[onlytextwidth,b]\begin{column}{.5\textwidth}Alpha\par Bravo\par Charlie\par Delta\par Echo\end{column}\begin{column}{.4\textwidth}\begin{flushleft}\[E=\sum_{i=1}^{n}w_i x_i\]\end{flushleft}\end{column}\end{columns}\end{description}\par Witness`, 11, "Madrid"),
    baselines: [["Outer", 80.140457], ["Witness", 123.474487]],
  },
  {
    name: "uses the nested list boundary after a centered display in a list",
    source: slide(String.raw`\begin{enumerate}\item First\par\begin{center}\[\begin{pmatrix}a&b\\c&d\end{pmatrix}\]\end{center}\par\begin{description}\item[Key] Alpha\end{description}\end{enumerate}\par Witness`, 12, "Madrid"),
    baselines: [["KeyAlpha", 132.406189], ["Witness", 149.031708]],
  },
] as const;

describe("Beamer fuzz spacing regressions", () => {
  it.each(cases)("$name", async ({ source, baselines }) => {
    const rendered = await renderBeamerFrame(source);
    expect(rendered.diagnostics).toEqual([]);
    const trace = buildNativeBeamerPageTrace(rendered, computerModernTexMetricProvider);
    for (const [text, expected] of baselines) {
      const line = trace.lines.find(candidate => candidate.text === text);
      expect(line, text).toBeDefined();
      expect(line!.baselineY, text).toBeCloseTo(expected, 2);
    }
  });
});
