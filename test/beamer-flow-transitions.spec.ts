import { describe, expect, it } from "vitest";
import { renderBeamerFrame } from "../packages/core/src/beamer/index.js";
import { computerModernTexMetricProvider } from "../packages/core/src/text/tex/index.js";
import { buildNativeBeamerPageTrace } from "../scripts/lib/beamer-frame-compare.mjs";

async function render(body: string, preamble = "", step = 1) {
  const page = await renderBeamerFrame(String.raw`\documentclass[11pt]{beamer}
\usepackage{tikz}
\usetheme{default}
\setbeamertemplate{navigation symbols}{}
${preamble}
\begin{document}
\begin{frame}[t,shrink=5]{Spacing}
${body}\par Witness
\end{frame}
\end{document}`, { step });
  expect(page.diagnostics).toEqual([]);
  const trace = buildNativeBeamerPageTrace(page, computerModernTexMetricProvider);
  return new Map(trace.lines.map(line => [line.text, line.baselineY]));
}

const math = String.raw`\[x=y\]`;
const nextMath = String.raw`\[a=b\]`;
const centered = String.raw`\begin{center}${math}\end{center}`;
const nextCentered = String.raw`\begin{center}${nextMath}\end{center}`;
const list = String.raw`\begin{itemize}\item Beta\end{itemize}`;
const block = String.raw`\begin{block}{}Beta\end{block}`;

// LuaLaTeX baselines after the pair, with and without an explicit paragraph
// break. A display resumes horizontal mode even when no text follows it.
describe("Beamer display boundaries", () => {
  it.each([
    ["frame", math, list, 105.05394, 92.13356],
    ["frame", math, block, 120.824402, 107.904022],
    ["frame", math, nextMath, 92.608566, 105.528946],
    ["frame", centered, nextMath, 115.884247, 128.804626],
    ["frame", centered, nextCentered, 143.530045, 143.530045],
    ["frame", centered, String.raw`\begin{enumerate}\item Beta\end{enumerate}`, 115.409225, 115.409225],
    ["column", math, list, 90.233505, 77.313126],
    ["column", math, block, 106.003967, 93.083588],
    ["column", centered, nextCentered, 134.144211, 134.144211],
    ["column", String.raw`\begin{itemize}\item Alpha\end{itemize}`, nextMath, 73.988022, 86.908401],
    ["column", String.raw`\begin{block}{}Alpha\end{block}`, nextMath, 102.678864, 102.678864],
  ] as const)("%s from %s to %s", async (scope, first, second, adjacent, separated) => {
    for (const [separator, baseline] of [[" ", adjacent], [String.raw`\par `, separated]] as const) {
      const pair = first + separator + second;
      const body = scope === "frame" ? pair
        : String.raw`\begin{columns}[onlytextwidth,b]\begin{column}{.63\textwidth}${pair}\end{column}\end{columns}`;
      expect((await render(body)).get("Witness")).toBeCloseTo(baseline, 2);
    }
  });
});

describe("Beamer blocks with empty titles", () => {
  it.each([
    ["", 60.117569, 75.888077],
    [String.raw`\setbeamertemplate{blocks}[rounded]`, 48.635818, 68.806656],
    [String.raw`\setbeamertemplate{blocks}[rounded][shadow=true]`, 48.635803, 70.713837],
    [String.raw`\setbeamertemplate{blocks}[rounded][shadow]\setbeamertemplate{blocks}[default]`, 60.117569, 75.888077],
    [String.raw`\setbeamercolor{block title}{fg=white,bg=blue}\setbeamercolor{block body}{bg=cyan}`, 59.642548, 80.89534],
  ] as const)("keeps the body and template spacing for %s", async (settings, alpha, witness) => {
    const lines = await render(String.raw`\begin{block}{}Alpha\end{block}`, settings);
    expect(lines.get("Alpha")).toBeCloseTo(alpha, 2);
    expect(lines.get("Witness")).toBeCloseTo(witness, 2);
  });

  it.each(["block", "alertblock", "exampleblock"])("keeps the %s body when only the title is removed", async environment => {
    const body = String.raw`\begin{${environment}}{\only<2>{Title}}Alpha\end{${environment}}`;
    const settings = String.raw`\setbeamertemplate{blocks}[rounded][shadow=false]`;
    const first = await render(body, settings);
    expect(first.has("Title")).toBe(false);
    expect(first.get("Alpha")).toBeCloseTo(48.635818, 2);
    const second = await render(body, settings, 2);
    expect(second.has("Title")).toBe(true);
    expect(second.get("Alpha")).toBeCloseTo(61.772797, 2);
  });
});
