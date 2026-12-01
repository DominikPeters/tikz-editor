import { describe, expect, it } from "vitest";
import { buildNativeBeamerPageTrace } from "../scripts/lib/beamer-frame-compare.mjs";
import { prepareBeamerDocument } from "../packages/core/src/beamer/index.js";
import { withTexGlyphOutlines } from "../packages/core/src/text/tex/fonts/glyph-outlines.js";
import { computerModernTexMetricProvider } from "../packages/core/src/text/tex/index.js";

// \usebeamerfont{name} and \usebeamercolor[fg]{name} in frame text select
// the theme's font and color for that name. Expected fonts, colors and
// baselines are latex + dvitype's (T1, Madrid, TeX Live 2023).
describe("\\usebeamerfont and \\usebeamercolor in frame text", () => {
  it("select the theme's fonts and colors", async () => {
    // The preview printed the commands as source text.
    const source = String.raw`\documentclass{beamer}
\usepackage[T1]{fontenc}
\usetheme{Madrid}
\begin{document}
\begin{frame}[t]
Intro.\par
{\usebeamerfont{title}\usebeamercolor[fg]{title} Title font}\par
{\usebeamerfont{frametitle}Frame title font}\par
{\usebeamerfont{block title}\usebeamercolor[fg]{block title}Block title}\par
{\usebeamercolor[fg]{alerted text}Alerted} and {\usebeamercolor[fg]{structure}structure}\par
{\usebeamerfont{quote}Quote font} {\usebeamercolor{title}plain}\par
{\usebeamerfont*{author}Author} {\usebeamerfont{date}Date}\par
\end{frame}
\end{document}`;
    const render = await withTexGlyphOutlines(() => prepareBeamerDocument(source).renderFrame({ frameIndex: 0 }));
    expect(render.diagnostics).toEqual([]);
    const lines = buildNativeBeamerPageTrace(render, computerModernTexMetricProvider).lines.slice(0, 7);
    expect(lines.map(line => line.glyphs.map(glyph => String.fromCodePoint(glyph.code)).join(""))).toEqual([
      "Intro.", "Titlefont", "Frametitlefont", "Blocktitle", "Alertedandstructure", "Quotefontplain", "AuthorDate",
    ]);
    expect(lines.map(line => line.glyphs[0]?.fontName)).toEqual(["ecss1095", "ecss1440", "ecss1440", "ecss1200", "ecss1095", "ecsi1095", "ecss1095"]);
    const tex = [19.29048, 32.89048, 46.49049, 60.0905, 73.6905, 87.29051, 100.89051];
    lines.forEach((line, index) => expect(Math.abs((line.glyphs[0]?.y ?? Number.NaN) - (tex[index] ?? Number.NaN))).toBeLessThan(1e-3));
    // infolines' text margin is 1em: ecss1095's quad, 10.88003pt (the preview used 10.95pt).
    lines.forEach(line => expect(Math.abs((line.glyphs[0]?.x ?? Number.NaN) - 10.88003)).toBeLessThan(1e-3));
    // Colors: title and block title white (gray 1), alerted text red,
    // structure rgb .2 .2 .7; \usebeamercolor without [fg] selects none.
    const colors = new Map([...JSON.stringify(render).matchAll(/"text":"([A-Za-z]+)","sourceKind":"text","fontId":"[^"]+","fontAtPt":[\d.]+(?:,"color":"([^"]*)")?/gu)]
      .map(match => [match[1], match[2] ?? null]));
    expect(Object.fromEntries(["Title", "Frame", "Block", "Alerted", "and", "structure", "plain"].map(word => [word, colors.get(word)]))).toEqual({
      Title: "#ffffff", Frame: null, Block: "#ffffff", Alerted: "#ff0000", and: null, structure: "#3333b3", plain: null,
    });
  });
});
