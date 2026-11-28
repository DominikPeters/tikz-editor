import { describe, expect, it } from "vitest";

import { buildNativeBeamerPageTrace } from "../scripts/lib/beamer-frame-compare.mjs";
import { renderBeamerFrame } from "../packages/core/src/beamer/index.js";
import { computerModernTexMetricProvider } from "../packages/core/src/text/tex/index.js";
import { parseSimpleTexParagraphIr } from "../packages/core/src/text/tex/ir.js";

const frame = (body: string, preamble = "") => String.raw`\documentclass{beamer}
${preamble}
\begin{document}
\begin{frame}
${body}
\end{frame}
\end{document}`;

async function glyphs(source: string) {
  const trace = buildNativeBeamerPageTrace(await renderBeamerFrame(source), computerModernTexMetricProvider);
  return trace.lines.flatMap(line => line.glyphs.map(glyph => ({ ...glyph, baselineY: line.baselineY })));
}

describe("\\textsuperscript and \\textsubscript", () => {
  // artifacts/poster-fixes/headline/scripts.tex (LuaLaTeX, beamer 11pt):
  // \hbox{\textsuperscript{1}} is 9.38966pt high = 5.416 (the 8pt digit) + sup2 of cmsy at 10.95pt (3.9737),
  // and 4.748pt wide = the 8pt digit + \scriptspace (0.5pt); at 24.88pt the content is 20.74pt
  // (fontmath.ltx \DeclareMathSizes) and raised by 9.029pt. \textsubscript{2} is 1.644pt deep (sub1).
  it("sets the script at \\sf@size, shifted by the text-style math parameters, followed by \\scriptspace", async () => {
    const small = await glyphs(frame(String.raw`A\textsuperscript{1}B H\textsubscript{2}O`));
    const at = (list: typeof small, code: number) => list.find(glyph => glyph.code === code)!;
    const one = at(small, 49);
    expect(one.fontSize).toBeCloseTo(8, 3);
    expect(at(small, 65).y - one.y).toBeCloseTo(3.9737, 3);
    expect(at(small, 66).x - (one.x + one.width)).toBeCloseTo(0.5, 3);
    expect(at(small, 50).y - at(small, 72).y).toBeCloseTo(1.6425, 2);
    const large = await glyphs(frame(String.raw`{\fontsize{24.88}{30}\selectfont C\textsuperscript{1}D}`));
    const big = at(large, 49);
    expect(big.fontSize).toBeCloseTo(20.74, 3);
    expect(at(large, 67).y - big.y).toBeCloseTo(9.0288, 3);
  });

  it("is what \\inst becomes in a headline institute, with \\ignorespaces after it", async () => {
    const source = String.raw`\documentclass{beamer}
\setbeamertemplate{headline}{\begin{beamercolorbox}[wd=\paperwidth]{headline}\insertinstitute\par\end{beamercolorbox}}
\institute{\inst{1} Some Place}
\begin{document}
\begin{frame}Body\end{frame}
\end{document}`;
    const all = await glyphs(source);
    const one = all.find(glyph => glyph.code === 49)!;
    const s = all.find(glyph => glyph.code === 83)!;
    // Only \scriptspace separates the mark from the text.
    expect(s.x - (one.x + one.width)).toBeCloseTo(0.5, 3);
  });
});

describe("TeX primitives in text", () => {
  it("reads \\hskip <glue> and \\kern <dimen> with literal dimensions", () => {
    const skips = (text: string) => parseSimpleTexParagraphIr(text).nodes.filter(node => node.kind === "hskip");
    expect(skips(String.raw`a \hskip .5cm b`)).toMatchObject([{ width: { kind: "absolute", value: expect.closeTo(14.2264, 3) } }]);
    expect(skips(String.raw`a\hskip8cm\textbf{x}`)).toMatchObject([{ text: "\\hskip8cm" }]);
    expect(skips(String.raw`a \hskip 0pt plus 1fill b`)).toMatchObject([{ infiniteStretch: { coefficient: 1, order: 2 } }]);
    expect(skips(String.raw`a \hskip 1em plus 2pt minus 1pt b`)).toMatchObject([{ width: { kind: "contextual", factor: 1, reference: "em" } }]);
    expect(skips(String.raw`a\kern-2pt b`)).toMatchObject([{ kern: true, width: { value: -2 } }]);
    expect(parseSimpleTexParagraphIr(String.raw`a \hskip .5cm b`).unsupportedCommand).toBe(false);
  });

  it("treats \\boldmath as a math version switch, not text", async () => {
    const ir = parseSimpleTexParagraphIr(String.raw`\boldmath Title $x$`);
    expect(ir.nodes[0]).toMatchObject({ kind: "font-declaration", command: "boldmath" });
    const all = await glyphs(frame(String.raw`{\boldmath Title $x$} $x$`));
    expect(all.map(glyph => String.fromCharCode(glyph.code)).join("")).not.toContain("boldmath");
    const xs = all.filter(glyph => glyph.code === 120);
    expect(xs).toHaveLength(2);
    expect(xs[0]!.fontName).not.toBe(xs[1]!.fontName);
  });
});

describe("Latin Modern prose glyphs", () => {
  it("draws daggers and Romanian comma-below letters", async () => {
    const all = await glyphs(frame("Timișoara † ‡ ȘȚț"));
    for (const code of [0x0219, 0x2020, 0x2021, 0x0218, 0x021a, 0x021b]) expect(all.some(glyph => glyph.code === code)).toBe(true);
  });
});
