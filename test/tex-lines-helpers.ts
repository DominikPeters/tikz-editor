import { expect } from "vitest";
import type { renderTikzToSvgAsync } from "../packages/core/src/render/index.js";

// Node text of a rendered TikZ picture compared with pdfLaTeX's: each
// line's glyphs' fonts (TFM names) and x from its start (latex + dvitype),
// and the line's origin from the picture's first glyph (pdflatex + mutool).

/** The glyphs of a rendered picture's node text, in page order, at their positions in the SVG (pt; math's groups are scaled). */
export function svgGlyphs(svg: string): { font: string; code: number; x: number; y: number }[] {
  const glyphs: { font: string; code: number; x: number; y: number }[] = [];
  const stack: (readonly [number, number, number])[] = [];
  for (const match of svg.matchAll(/<(\/?)(svg|g|use)\b([^>]*?)(\/?)>/gu)) {
    const [, close, tag, attributes = "", selfClosing] = match;
    if (close) {
      stack.pop();
      continue;
    }
    const base = stack.at(-1) ?? [0, 0, 1];
    const offset = tag === "svg"
      ? [Number(/\sx="([-\d.]+)"/u.exec(attributes)?.[1] ?? 0), Number(/\sy="([-\d.]+)"/u.exec(attributes)?.[1] ?? 0)]
      : (/transform="translate\(([-\d.]+)[ ,]+([-\d.]+)\)/u.exec(attributes)?.slice(1).map(Number) ?? [0, 0]);
    const scale = tag === "g" ? Number(/transform="translate\([^)]*\) scale\(([-\d.]+)\)/u.exec(attributes)?.[1] ?? 1) : 1;
    const here = [base[0] + (offset[0] ?? 0) * base[2], base[1] + (offset[1] ?? 0) * base[2], base[2] * scale] as const;
    if (tag === "use") {
      const font = /data-tex-font="([^"]+)"/u.exec(attributes)?.[1];
      if (font) glyphs.push({ font: font.replace(/^tex:/u, "").replace(/@.*$/u, ""), code: Number(/data-tex-glyph="(\d+)"/u.exec(attributes)?.[1]), x: here[0], y: here[1] });
    } else if (!selfClosing) stack.push(here);
  }
  return glyphs;
}

export function svgMarkup(result: Awaited<ReturnType<typeof renderTikzToSvgAsync>>): string {
  return result.svg.svg;
}

export type TexLine = readonly [readonly [number, number], string, string, readonly number[]];

/** Compares glyphs with pdfLaTeX's lines: their fonts ("font 4:font" from a glyph on), x within each line, and each line's origin. */
export function expectTexLines(glyphs: readonly { font: string; x: number; y: number }[], lines: readonly TexLine[]): { dx: number; dy: number } {
  expect(glyphs).toHaveLength(lines.reduce((count, line) => count + line[1].length, 0));
  const first = glyphs[0] ?? { x: 0, y: 0 };
  let index = 0;
  let dx = 0;
  let dy = 0;
  for (const [[x0, y0], text, fontRuns, positions] of lines) {
    const start = glyphs[index] ?? first;
    dx = Math.max(dx, Math.abs(start.x - first.x - x0));
    dy = Math.max(dy, Math.abs(start.y - first.y - y0));
    const runs = fontRuns.split(" ").map(run => /^(?:(\d+):)?(.+)$/u.exec(run)).map(match => [Number(match?.[1] ?? 0), match?.[2] ?? ""] as const);
    for (let offset = 0; offset < text.length; offset++) {
      const glyph = glyphs[index + offset];
      const font = [...runs].reverse().find(([from]) => from <= offset)?.[1];
      expect(glyph?.font, `${text}[${offset}]`).toBe(font);
      dx = Math.max(dx, Math.abs((glyph?.x ?? 0) - start.x - (positions[offset] ?? 0)));
    }
    index += text.length;
  }
  // dvitype's positions to 1e-4pt, the PDF's to 1e-3bp.
  expect(dx).toBeLessThan(2e-3);
  expect(dy).toBeLessThan(2e-3);
  return { dx, dy };
}

/** pdfLaTeX's glyphs of a page in lines by baseline: y and each glyph's x from the page's top left (pt), its text and fonts. */
export type TexPageLine = readonly [number, string, string, readonly number[]];

/** Compares a page's glyphs (sorted into lines by baseline, as latex + dvitype gives them) with pdfLaTeX's. */
export function expectTexPageLines(glyphs: readonly { font: string; x: number; y: number }[], lines: readonly TexPageLine[]): { dx: number; dy: number } {
  const sorted = [...glyphs].sort((left, right) => Math.abs(left.y - right.y) > 0.5 ? left.y - right.y : left.x - right.x);
  expect(sorted).toHaveLength(lines.reduce((count, line) => count + line[1].length, 0));
  let index = 0;
  let dx = 0;
  let dy = 0;
  for (const [y, text, fontRuns, positions] of lines) {
    const runs = fontRuns.split(" ").map(run => /^(?:(\d+):)?(.+)$/u.exec(run)).map(match => [Number(match?.[1] ?? 0), match?.[2] ?? ""] as const);
    for (let offset = 0; offset < text.length; offset++) {
      const glyph = sorted[index + offset];
      const font = [...runs].reverse().find(([from]) => from <= offset)?.[1];
      expect(glyph?.font, `${text}[${offset}]`).toBe(font);
      dx = Math.max(dx, Math.abs((glyph?.x ?? 0) - (positions[offset] ?? 0)));
      dy = Math.max(dy, Math.abs((glyph?.y ?? 0) - y));
    }
    index += text.length;
  }
  // dvitype's positions, to 1e-4pt.
  expect(dx).toBeLessThan(2e-3);
  expect(dy).toBeLessThan(2e-3);
  return { dx, dy };
}
