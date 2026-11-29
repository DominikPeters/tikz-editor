import { describe, expect, it } from "vitest";
import { renderBeamerFrame } from "../packages/core/src/beamer/index";
import { evaluatePgfMathExpression } from "../packages/core/src/semantic/pgfmath/evaluator";
import { substitutePgfMathRegisters, withPgfMathRuntime } from "../packages/core/src/semantic/pgfmath/runtime";
import { createPgfRandom } from "../packages/core/src/semantic/pgfmath/rng";

// LuaLaTeX, artifacts/poster-fixes/offsets/lengths/probe.tex (beamer, Berlin and Warsaw):
// frame \textwidth = \linewidth = \columnwidth = 307.28987pt; in a 0.4\textwidth column all
// three are 122.91406pt, in a block too; an itemize narrows \linewidth to 101.01407pt.
const frame = (body: string): string => String.raw`\documentclass{beamer}
\usepackage{tikz}
\begin{document}
\begin{frame}
${body}
\end{frame}
\end{document}`;

describe("length registers in TikZ pictures on slides", () => {
  it("reads a register as a length and a number before it as a factor (pgfmathparser.code.tex)", () => {
    const registers = { linewidth: 100 };
    expect(substitutePgfMathRegisters(String.raw`\linewidth`, registers)).toBe("(100pt)");
    expect(substitutePgfMathRegisters(String.raw`0.5\linewidth+\x`, registers)).toBe(String.raw`(50pt)+\x`);
    expect(substitutePgfMathRegisters(String.raw`\linewidthx`, registers)).toBe(String.raw`\linewidthx`);
    const value = withPgfMathRuntime({ rng: createPgfRandom(1), registers }, () => evaluatePgfMathExpression(String.raw`2*0.25\linewidth`));
    expect(value).toEqual({ ok: true, quantity: { kind: "length", value: 50 } });
  });

  it("draws to \\linewidth, \\textwidth and \\paperheight in coordinates", async () => {
    const result = await renderBeamerFrame(frame(String.raw`\begin{tikzpicture}\fill (0,0) rectangle (\linewidth,2);\fill (0,3) rectangle (0.5\textwidth,{\paperheight/10});\end{tikzpicture}`), { frameIndex: 0 });
    expect(result.diagnostics).toEqual([]);
    const [picture] = result.layout.embeddedTikz;
    expect(picture.viewBox.width).toBeCloseTo(307.29, 1);
    expect(picture.viewBox.height).toBeCloseTo(3 * 72.27 / 2.54, 2);
  });

  it("uses the column's width in a column, a block and a list, and in picture options and \\pgfmathsetmacro", async () => {
    const result = await renderBeamerFrame(frame(String.raw`\begin{columns}
\begin{column}{0.4\textwidth}
\begin{tikzpicture}\pgfmathsetmacro\w{\linewidth/2}\fill (0,0) rectangle (\w pt,1pt);\end{tikzpicture}
\begin{block}{B}
\begin{tikzpicture}[x=\columnwidth]\fill (0,0) rectangle (1,1pt);\end{tikzpicture}
\begin{itemize}\item \begin{tikzpicture}\fill (0,0) rectangle (\linewidth,1pt);\end{tikzpicture}\end{itemize}
\end{block}
\end{column}
\end{columns}`), { frameIndex: 0 });
    expect(result.diagnostics).toEqual([]);
    expect(result.layout.embeddedTikz.map(picture => picture.viewBox.width)).toEqual([
      expect.closeTo(122.914 / 2, 1), expect.closeTo(122.914, 1), expect.closeTo(101.014, 1)]);
  });

  it("gives an overlay picture the paper size", async () => {
    const result = await renderBeamerFrame(frame(String.raw`Text \begin{tikzpicture}[remember picture,overlay]\fill (current page.south west) rectangle ++(0.25\paperwidth,1);\end{tikzpicture}`), { frameIndex: 0 });
    expect(result.diagnostics).toEqual([]);
    const overlay = result.layout.embeddedTikz.find(picture => picture.overlay);
    expect(overlay!.viewBox.width).toBeCloseTo(364.19536 / 4, 1);
  });
});
