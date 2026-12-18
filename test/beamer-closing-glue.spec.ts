import { describe, expect, it } from "vitest";
import { renderBeamerFrame } from "../packages/core/src/beamer/index.js";
import { computerModernTexMetricProvider } from "../packages/core/src/text/tex/index.js";
import { buildNativeBeamerPageTrace } from "../scripts/lib/beamer-frame-compare.mjs";

const columns = String.raw`\begin{columns}[onlytextwidth,b]\begin{column}{.64\textwidth}Beta\end{column}\end{columns}`;
const containers = {
  block: (body: string) => String.raw`\begin{block}{Title}${body}\end{block}`,
  frame: (body: string) => String.raw`${body}\par ${columns}`,
  column: (body: string) => String.raw`\begin{columns}[onlytextwidth,b]\begin{column}{.6\textwidth}${body}\par\begin{block}{Title}Beta\end{block}\end{column}\end{columns}`,
  split: (body: string) => String.raw`\begin{block}{Title}${body}\par ${columns}\end{block}`,
};

// LuaLaTeX baselines of Witness, including the frame shrink transform.
// Each row uses the same ending in four containers at 9, 11 and 12pt.
// A trailing comment must preserve both the scope and all painted positions.
const sizes = [9, 11, 12] as const;
const endings = [
  {
    name: "list",
    body: String.raw`\begin{itemize}\item Alpha\end{itemize}`,
    block: [71.875809, 83.515717, 89.540741],
    frame: [61.561356, 73.037994, 78.957428],
    column: [78.614349, 92.608566, 99.383026],
    split: [80.619858, 94.417953, 101.104462],
  },
  {
    name: "small",
    body: String.raw`{\small\begin{enumerate}\item Alpha\end{enumerate}\par}`,
    block: [69.838959, 87.520752, 99.892517],
    frame: [77.458389, 101.41745, 116.081879],
    column: [76.761795, 96.788681, 109.928329],
    split: [78.767303, 98.598068, 111.64978],
  },
  {
    name: "nested",
    body: String.raw`\begin{itemize}\item \begin{enumerate}\item Alpha\end{enumerate}\end{itemize}`,
    block: [69.838959, 81.820587, 88.492188],
    frame: [59.708801, 71.517944, 78.102402],
    column: [76.761795, 91.088516, 98.528],
    split: [78.767303, 92.897903, 100.249451],
  },
  {
    name: "align",
    body: String.raw`\begin{flushleft}Alpha\end{flushleft}`,
    block: [77.575974, 94.916046, 102.841125],
    frame: [67.26152, 84.438324, 92.257813],
    column: [84.314514, 104.008896, 112.683411],
    split: [86.320023, 105.818283, 114.404846],
  },
  {
    name: "math",
    body: String.raw`\begin{flushleft}\[x=y\]\end{flushleft}`,
    block: [88.07283, 107.950851, 116.730515],
    frame: [77.664322, 97.358704, 106.033218],
    column: [94.7173, 116.929276, 126.458801],
    split: [96.722824, 118.738663, 128.180252],
  },
  {
    name: "normal",
    body: String.raw`\begin{center}\[\begin{aligned}a&=b\\c&=d\end{aligned}\]\end{center}`,
    block: [110.023193, 134.889114, 145.280731],
    frame: [97.848587, 121.678741, 131.995544],
    column: [115.560898, 141.941589, 154.003494],
    split: [116.907089, 143.058685, 154.142593],
  },
  {
    name: "scoped",
    body: String.raw`\begin{itemize}\item \begin{center}Alpha\end{center}\end{itemize}\par\begin{flushright}Last\end{flushright}`,
    block: [89.26416, 108.782806, 117.368927],
    frame: [80.514404, 100.208786, 108.883301],
    column: [97.567383, 119.779358, 129.308884],
    split: [99.572906, 121.588745, 131.030334],
  },
] as const;

describe.each(endings)("Beamer closing glue for $name", (ending) => {
  for (const container of Object.keys(containers) as (keyof typeof containers)[]) {
    sizes.forEach((size, index) => {
      it(`positions the next paragraph after a ${container} at ${size}pt`, async () => {
        const render = async (suffix: string) => {
          const content = containers[container](ending.body + suffix);
          const result = await renderBeamerFrame(String.raw`\documentclass[${size}pt]{beamer}
\usepackage{tikz}
\usetheme{default}
\setbeamertemplate{navigation symbols}{}
\begin{document}
\begin{frame}[t,shrink=5]{Spacing}
${content}\par Witness
\end{frame}
\end{document}`);
          expect(result.diagnostics).toEqual([]);
          const trace = buildNativeBeamerPageTrace(result, computerModernTexMetricProvider);
          return trace.lines.map(({ text, x, baselineY }) => ({ text, x, baselineY }));
        };
        const lines = await render("");
        expect(lines.find(line => line.text === "Witness")?.baselineY).toBeCloseTo(ending[container][index], 2);
        expect(await render("% trailing comment\n")).toEqual(lines);
        // Immediately after the title, Beamer takes a braced group as the
        // subtitle. Its list resets the colorbox's left skip.
        if (container === "frame" && ending.name === "small") {
          const label = lines.find(line => line.text === "1.Alpha");
          expect(label?.x).toBeCloseTo([6.891998, 8.645004, 9.480896][index], 2);
          expect(label?.baselineY).toBeCloseTo([40.174118, 53.242325, 62.688263][index], 2);
        }
      });
    });
  }
});

describe("Beamer top-aligned column opening", () => {
  it.each([
    ["", 57.266846],
    [String.raw`\footnotesize`, 55.981171],
    [String.raw`\color{blue}`, 52.647995],
    [String.raw`\footnotesize\color{blue}\raggedright`, 51.36232],
  ] as const)("uses the material before the alignment for %s", async (declarations, baseline) => {
    const result = await renderBeamerFrame(String.raw`\documentclass[11pt]{beamer}
\usepackage{tikz}
\usetheme{default}
\setbeamertemplate{navigation symbols}{}
\begin{document}
\begin{frame}[t,shrink=5]{Spacing}
\begin{columns}[onlytextwidth,T]
\begin{column}{.45\textwidth}{${declarations}\begin{flushright}Alpha\end{flushright}\par}\end{column}
\begin{column}{.45\textwidth}Beta\end{column}
\end{columns}\par Witness
\end{frame}
\end{document}`);
    expect(result.diagnostics).toEqual([]);
    const trace = buildNativeBeamerPageTrace(result, computerModernTexMetricProvider);
    expect(trace.lines.find(line => line.text === "Alpha")?.baselineY).toBeCloseTo(baseline, 2);
  });
});
