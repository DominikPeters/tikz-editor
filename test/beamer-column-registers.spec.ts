import { describe, expect, it } from "vitest";
import { beamerColumnDividers, beamerColumnResizePatches, prepareBeamerDocument, type BeamerColumnDivider } from "../packages/core/src/beamer/index.js";
import { POINTER_TOLERANCE_PT } from "../packages/core/src/edit/format.js";
import type { SourcePatch } from "../packages/core/src/edit/types.js";

// Column widths given by length registers, in the shapes of the poster corpus
// (design/beamerposter.md, Poster editing): Gemini's \sepwidth/\colwidth with a
// \separatorcolumn macro, and confposter's \sepwid/\onecolwid columns.

const gemini = (lengths = String.raw`\setlength{\sepwidth}{0.025\paperwidth}
\setlength{\colwidth}{0.3\paperwidth}`) => String.raw`\documentclass[final]{beamer}
\usepackage[size=custom,width=118.9,height=84.1,scale=1.0]{beamerposter}
\usetheme{Berlin}
\newlength{\sepwidth}
\newlength{\colwidth}
${lengths}
\newcommand{\separatorcolumn}{\begin{column}{\sepwidth}\end{column}}
\begin{document}
\begin{frame}[t]
\begin{columns}[t]
\separatorcolumn
\begin{column}{\colwidth}
\begin{block}{A}Text one\end{block}
\end{column}
\separatorcolumn
\begin{column}{\colwidth}
\begin{block}{B}Text two\end{block}
\end{column}
\separatorcolumn
\begin{column}{\colwidth}
\begin{block}{C}Text three\end{block}
\end{column}
\separatorcolumn
\end{columns}
\end{frame}
\end{document}`;

const confposter = String.raw`\documentclass[final]{beamer}
\usepackage[scale=1.24]{beamerposter}
\newlength{\sepwid}
\newlength{\onecolwid}
\setlength{\sepwid}{0.024\paperwidth}
\setlength{\onecolwid}{0.22\paperwidth}
\begin{document}
\begin{frame}[t]
\begin{columns}[t]
\begin{column}{\sepwid}\end{column}
\begin{column}{\onecolwid}
\begin{block}{Objectives}Text\end{block}
\end{column}
\begin{column}{\sepwid}\end{column}
\begin{column}{\onecolwid}
\begin{block}{Results}Text\end{block}
\end{column}
\begin{column}{\sepwid}\end{column}
\end{columns}
\end{frame}
\end{document}`;

async function render(source: string) {
  return (await prepareBeamerDocument(source).renderFrame({ frameIndex: 0, step: 1 })).layout;
}
function apply(source: string, patches: readonly SourcePatch[]) {
  return [...patches].reverse().reduce((text, p) => text.slice(0, p.oldSpan.from) + p.replacement + text.slice(p.oldSpan.to), source);
}
const setlength = (source: string, name: string) => new RegExp(String.raw`\\setlength\{\\${name}\}\{([^}]*)\}`, "u").exec(source)?.[1];
const edges = (dividers: readonly BeamerColumnDivider[]) => dividers.filter(divider => !divider.gutter);
const gutters = (dividers: readonly BeamerColumnDivider[]) => dividers.filter(divider => divider.gutter);
const widths = async (source: string) => {
  const layout = await render(source);
  return edges(beamerColumnDividers(source, layout)).flatMap((divider, i) => i === 0 ? [divider.leftWidth, divider.rightWidth] : [divider.rightWidth]);
};

describe("column widths through length registers", () => {
  it("drags a Gemini column edge: \\colwidth changes for every column, in units of \\paperwidth", async () => {
    const source = gemini();
    const dividers = beamerColumnDividers(source, await render(source));
    // Six column edges and a handle in each of the four gutters.
    expect(edges(dividers)).toHaveLength(6);
    expect(gutters(dividers)).toHaveLength(4);
    // The first column's right edge, next to the second separator.
    const divider = edges(dividers)[1];
    expect(divider.sources.map(length => length.register)).toEqual(["colwidth"]);
    const next = apply(source, beamerColumnResizePatches(source, divider, -40));
    // Only the assignment changes, and stays a factor of \paperwidth.
    expect(next.replace(/\\setlength\{\\colwidth\}\{[^}]*\}/u, "")).toBe(source.replace(/\\setlength\{\\colwidth\}\{[^}]*\}/u, ""));
    expect(setlength(next, "colwidth")).toMatch(/^0\.\d+\\paperwidth$/u);
    const [before, after] = [await widths(source), await widths(next)];
    // Columns 1, 3, 5 are content; each is 40pt narrower, within half a pixel; the gutters keep theirs.
    for (const j of [1, 3, 5]) expect(Math.abs(after[j] - (before[j] - 40))).toBeLessThanOrEqual(POINTER_TOLERANCE_PT);
    for (const j of [0, 2, 4, 6]) expect(after[j]).toBeCloseTo(before[j], 3);
  });

  it("widens a column dragged by its left edge to the left", async () => {
    const source = gemini();
    const divider = edges(beamerColumnDividers(source, await render(source)))[0];
    expect(divider.sources.map(length => length.register)).toEqual(["colwidth"]);
    const after = await widths(apply(source, beamerColumnResizePatches(source, divider, -30)));
    expect(Math.abs(after[1] - ((await widths(source))[1] + 30))).toBeLessThanOrEqual(POINTER_TOLERANCE_PT);
  });

  it("drags a Gemini gutter: \\sepwidth changes for every separator", async () => {
    const source = gemini();
    const gutter = gutters(beamerColumnDividers(source, await render(source)))[1];
    expect(gutter.sources.map(length => length.register)).toEqual(["sepwidth"]);
    const next = apply(source, beamerColumnResizePatches(source, gutter, 20));
    expect(setlength(next, "sepwidth")).toMatch(/^0\.0\d+\\paperwidth$/u);
    expect(setlength(next, "colwidth")).toBe(String.raw`0.3\paperwidth`);
    const [before, after] = [await widths(source), await widths(next)];
    for (const j of [0, 2, 4, 6]) expect(Math.abs(after[j] - (before[j] + 20))).toBeLessThanOrEqual(POINTER_TOLERANCE_PT);
  });

  it("stops where a column would become unusable and lets a gutter close", async () => {
    const source = gemini();
    const dividers = beamerColumnDividers(source, await render(source));
    const narrow = await widths(apply(source, beamerColumnResizePatches(source, edges(dividers)[1], -1e5)));
    expect(Math.abs(narrow[1] - 12)).toBeLessThanOrEqual(POINTER_TOLERANCE_PT);
    const closed = apply(source, beamerColumnResizePatches(source, gutters(dividers)[0], -1e5));
    expect(setlength(closed, "sepwidth")).toBe(String.raw`0\paperwidth`);
  });

  it("drags confposter's \\sepwid and \\onecolwid columns", async () => {
    const dividers = beamerColumnDividers(confposter, await render(confposter));
    expect(edges(dividers)).toHaveLength(4);
    const next = apply(confposter, beamerColumnResizePatches(confposter, edges(dividers)[1], 15));
    expect(setlength(next, "onecolwid")).not.toBe(String.raw`0.22\paperwidth`);
    expect(setlength(next, "sepwid")).toBe(String.raw`0.024\paperwidth`);
    const gutter = apply(confposter, beamerColumnResizePatches(confposter, gutters(dividers)[0], 15));
    expect(setlength(gutter, "sepwid")).not.toBe(String.raw`0.024\paperwidth`);
    expect(next.match(/\\begin\{column\}\{\\(?:sepwid|onecolwid)\}/gu)).toHaveLength(5);
  });

  it("changes a register shared by adjacent content columns of a deck", async () => {
    const source = String.raw`\documentclass{beamer}
\newlength{\colwidth}
\setlength{\colwidth}{0.4\textwidth}
\begin{document}\begin{frame}[t]
\begin{columns}[t]
\begin{column}{\colwidth}Left column text\end{column}
\begin{column}{\colwidth}Right column text\end{column}
\end{columns}
\end{frame}\end{document}`;
    const [divider] = beamerColumnDividers(source, await render(source));
    expect(divider?.sources.map(length => length.register)).toEqual(["colwidth"]);
    const next = apply(source, beamerColumnResizePatches(source, divider, 20));
    expect(setlength(next, "colwidth")).toMatch(/^0\.\d+\\textwidth$/u);
    const after = await widths(next);
    expect(after[0]).toBeCloseTo(after[1], 3);
    expect(Math.abs(after[0] - ((await widths(source))[0] + 20))).toBeLessThanOrEqual(POINTER_TOLERANCE_PT);
  });

  it("offers the source of a computed register instead of guessing", async () => {
    const computed = gemini(String.raw`\setlength{\sepwidth}{0.025\paperwidth}
\setlength{\colwidth}{0.3\paperwidth}
\addtolength{\colwidth}{-1cm}`);
    const divider = edges(beamerColumnDividers(computed, await render(computed)))[1];
    expect(divider.computed && computed.slice(divider.computed.from, divider.computed.to)).toBe(String.raw`\addtolength{\colwidth}{-1cm}`);
    expect(beamerColumnResizePatches(computed, divider, 10)).toEqual([]);
    const expression = gemini(String.raw`\setlength{\sepwidth}{0.025\paperwidth}
\setlength{\colwidth}{0.3\paperwidth-2\sepwidth}`);
    const [first] = beamerColumnDividers(expression, await render(expression));
    expect(first?.computed && expression.slice(first.computed.from, first.computed.to)).toContain(String.raw`\setlength{\colwidth}`);
  });

  it("edits a literal width inside a separator macro, shared by every separator", async () => {
    const source = gemini().replace(String.raw`\begin{column}{\sepwidth}`, String.raw`\begin{column}{2.5cm}`);
    const gutter = gutters(beamerColumnDividers(source, await render(source)))[0];
    const next = apply(source, beamerColumnResizePatches(source, gutter, 10));
    expect(next).toMatch(/\\newcommand\{\\separatorcolumn\}\{\\begin\{column\}\{\d+(?:\.\d+)?cm\}\\end\{column\}\}/u);
    expect(next).not.toContain("{2.5cm}");
  });

  it("keeps two columns with widths of their own trading width", async () => {
    const source = gemini().replace(String.raw`\setlength{\colwidth}{0.3\paperwidth}`, "")
      .replace(String.raw`\begin{column}{\colwidth}`, String.raw`\begin{column}{.3\paperwidth}`);
    const literal = edges(beamerColumnDividers(source, await render(source)))[0];
    // A shared gutter next to a column of its own: the column's edge.
    expect(literal.sources).toHaveLength(1);
    expect(literal.sources[0]?.register).toBeNull();
  });
});
