import { describe, expect, it } from "vitest";
import { prepareBeamerDocument } from "../packages/core/src/beamer/index.js";
import { computerModernTexMetricProvider, texLength } from "../packages/core/src/text/tex/index.js";

// TeX drops a character its font has no glyph for, with "Missing character:
// There is no П (U+041F) in font [lmsans10-regular]" in the log, and keeps
// typesetting (issue #47: a Cyrillic word took the whole frame down).
describe("characters the font lacks", () => {
  // Beamer's text fonts drop them (theme/font.ts); elsewhere shaping throws,
  // so a TikZ node falls back to plain text the browser can draw.
  const font = { ...computerModernTexMetricProvider.resolveFont({ fontId: "lmsans10-regular", atPt: texLength(10) }), dropMissingCharacters: true };

  it("fail shaping unless the font drops them", () => {
    const plain = computerModernTexMetricProvider.resolveFont({ fontId: "lmsans10-regular", atPt: texLength(10) });
    expect(() => computerModernTexMetricProvider.shapeText("aПb", plain)).toThrow(/no TFM metric/u);
  });

  it("are dropped with no width, keeping the source map", () => {
    const ab = computerModernTexMetricProvider.shapeText("ab", font);
    const run = computerModernTexMetricProvider.shapeText("aПb", font, { sourceStart: 10 });
    expect(run.width).toBe(ab.width);
    expect(run.items.map(item => item.kind === "glyph" ? item.code : "kern")).toEqual([97, 98]);
    expect(run.missingCharacters).toEqual([{ code: 0x41f, sourceStart: 11, sourceEnd: 12 }]);
    // The dropped character's stops coincide: the caret can sit on either side of it.
    expect(run.sourceCaretStops.map(stop => stop.sourceOffset)).toEqual([10, 11, 12, 13]);
    expect(run.caretStops[1]).toBe(run.caretStops[2]);
    expect(run.caretStops[3]).toBe(ab.width);
  });

  it("keep their stops in place at the end of a run", () => {
    const run = computerModernTexMetricProvider.shapeText("abПр", font);
    const ab = computerModernTexMetricProvider.shapeText("ab", font);
    expect(run.caretStops).toEqual([...ab.caretStops, ab.width, ab.width]);
    expect(run.missingCharacters?.map(char => char.code)).toEqual([0x41f, 0x440]);
  });

  it("break no ligature or kern across them", () => {
    // "AV" kerns and "fi" ligates; with a dropped character between, neither applies.
    expect(computerModernTexMetricProvider.shapeText("AV", font).items.some(item => item.kind === "kern")).toBe(true);
    expect(computerModernTexMetricProvider.shapeText("fi", font).items).toHaveLength(1);
    const run = computerModernTexMetricProvider.shapeText("AПVfПi", font);
    expect(run.items.every(item => item.kind === "glyph")).toBe(true);
    expect(run.items.map(item => item.kind === "glyph" ? item.code : 0)).toEqual([65, 86, 102, 105]);
  });

  it("can emit visible fallback glyphs with caret stops when fallbackMissingCharacters is enabled", () => {
    const fallbackFont = { ...computerModernTexMetricProvider.resolveFont({ fontId: "lmsans10-regular", atPt: texLength(10) }), fallbackMissingCharacters: true };
    const run = computerModernTexMetricProvider.shapeText("a你b", fallbackFont, { sourceStart: 10 });
    expect(run.missingCharacters).toEqual([{ code: 0x4f60, sourceStart: 11, sourceEnd: 12 }]);
    expect(run.items).toHaveLength(3);
    expect(run.items[1]).toMatchObject({ kind: "glyph", code: 0x4f60, fallbackText: "你" });
    expect(run.items[1]?.width).toBeGreaterThan(0);
    expect(run.sourceCaretStops.map(stop => stop.sourceOffset)).toEqual([10, 11, 12, 13]);
    expect(run.caretStops[2]).toBeGreaterThan(run.caretStops[1] ?? 0);
  });

  it("are reported and drawn with browser fallback text at the Beamer paragraph instead of failing the frame", async () => {
    const source = String.raw`\documentclass{beamer}
\begin{document}
\begin{frame}
  Привет abc 你好 مرحبا שלום नमस्ते
\end{frame}
\end{document}`;
    const result = await prepareBeamerDocument(source).renderFrame({ frameIndex: 0 });
    expect(result.svg.svg).not.toContain("could not be laid out");
    expect(result.svg.svg).toContain('data-tex-fallback-glyph="true"');
    expect(result.svg.svg).toContain(">Привет</text>");
    expect(result.svg.svg).toContain(">你好</text>");
    expect(result.svg.svg).toContain(">مرحبا</text>");
    expect(result.svg.svg).toContain(">שלום</text>");
    expect(result.svg.svg).toContain(">नमस्ते</text>");
    const missing = result.diagnostics.filter(diagnostic => diagnostic.code === "tex-missing-character");
    expect(missing).toHaveLength(1);
    expect(missing[0]?.message).toContain("draws them with a fallback system font.");
    expect(missing[0]?.message).toContain(String.raw`\usepackage[T2A]{fontenc}`);
    expect(source.slice(missing[0]?.span.from, missing[0]?.span.to)).toContain("Привет");
  });

  it("fits a browser fallback run to its layout advance next to native glyphs", async () => {
    const source = String.raw`\documentclass{beamer}
\begin{document}
\begin{frame}AШШШШШШШШШШB\end{frame}
\end{document}`;
    const { svg } = await prepareBeamerDocument(source).renderFrame();
    const fallback = /<text[^>]*data-tex-fallback-glyph="true"[^>]*>/u.exec(svg.svg)?.[0] ?? "";
    const start = Number(/\bx="([\d.]+)"/u.exec(fallback)?.[1]);
    const width = Number(/\btextLength="([\d.]+)"/u.exec(fallback)?.[1]);
    const next = Number(/<use[^>]*data-tex-glyph="66"[^>]*transform="translate\(([\d.]+)/u.exec(svg.svg)?.[1]);
    expect(fallback).toContain('lengthAdjust="spacingAndGlyphs"');
    expect(width).toBeGreaterThan(0);
    expect(start + width).toBeCloseTo(next, 4);
  });
});
