import { beforeAll, describe, expect, it } from "vitest";
import { renderTikzToSvgAsync } from "../packages/core/src/render/index.js";
import { loadAllEncodedTexFonts } from "../packages/core/src/text/tex/fonts/encoded-fonts.js";
import { loadAllTexGlyphOutlines, withTexGlyphOutlines } from "../packages/core/src/text/tex/fonts/glyph-outlines.js";
import { tikzDocumentFonts } from "../packages/core/src/text/tikz-document-fonts.js";

// \frenchspacing in a TikZ document's node text. amsmath (amstext,
// amsthm, mathtools, amscd, the ams classes) loads amsgen.sty, whose
// \frenchspacing sets . ? ! : ; , to 1006 down to 1001 rather than the
// kernel's 1000 (latex: \the\sfcode`\. after \frenchspacing; amssymb and
// amsfonts do not), so in justified text a space after punctuation
// stretches a little more.
const document = (preamble: string) => String.raw`\documentclass{article}
${preamble}
\usepackage[T1]{fontenc}
\usepackage{tikz}
\begin{document}
\begin{tikzpicture}
\node[text width=5cm, align=justify] at (0,0) {\frenchspacing Alpha. Beta? Gamma! Delta: epsilon; zeta, eta. Theta. Iota? Kappa! Lambda: mu; nu, xi. Omicron. Pi? Rho! Sigma: tau; upsilon, phi. Chi? Psi! Omega.};
\end{tikzpicture}
\end{document}`;

// pdfLaTeX (latex + dvitype): each line's glyphs, x from the line's first (pt).
const AMSGEN = [[0, 7.498, 10.275, 15.83, 21.384, 26.382, 31.87, 38.951, 43.395, 47.283, 52.282, 59.712, 67.558, 72.556, 80.888, 89.219, 94.218, 99.704, 107.341, 111.784, 114.561, 118.449, 123.448, 128.934, 133.377, 138.931], [0, 3.944, 6.721, 9.498, 14.496, 20.051, 30.74, 35.183, 39.626, 43.514, 48.513, 59.198, 63.641, 67.529, 72.528, 83.235, 90.455, 96.01, 100.453, 104.341, 109.34, 120.047, 123.657, 128.656, 132.544, 137.543], [0, 7.776, 12.775, 18.329, 23.883, 28.882, 39.495, 45.744, 50.743, 58.796, 64.628, 70.182, 75.181, 85.79, 93.844, 99.398, 110.002, 115.279, 120.833, 131.433, 136.71, 139.487], [0, 7.776, 16.107, 18.884, 23.328, 27.243, 32.242, 37.796, 45.587, 52.391, 55.168, 64.901, 72.26, 77.814, 82.813, 90.6, 96.154, 98.931, 103.93, 112.262, 117.26, 125.046, 128.934, 133.933, 139.487], [0, 5.554, 11.108, 15.052, 17.829, 20.606, 25.605, 31.159, 37.269, 42.823, 48.377, 51.154, 57.264, 64.484, 70.038, 72.816, 80.869, 87.673, 91.617, 94.394, 100.503, 108.279, 116.61, 121.054, 126.053, 131.051]];
const KERNEL = [[0, 7.498, 10.275, 15.83, 21.384, 26.382, 31.869, 38.951, 43.394, 47.282, 52.281, 59.711, 67.556, 72.555, 80.886, 89.218, 94.217, 99.703, 107.34, 111.783, 114.561, 118.448, 123.447, 128.934, 133.377, 138.931], [0, 3.944, 6.721, 9.498, 14.496, 20.051, 30.748, 35.191, 39.634, 43.522, 48.521, 59.218, 63.662, 67.549, 72.548, 83.245, 90.466, 96.02, 100.463, 104.351, 109.35, 120.047, 123.657, 128.656, 132.544, 137.543], [0, 7.776, 12.775, 18.329, 23.883, 28.882, 39.489, 45.737, 50.736, 58.789, 64.621, 70.176, 75.174, 85.781, 93.835, 99.389, 109.996, 115.272, 120.826, 131.433, 136.71, 139.487], [0, 7.776, 16.107, 18.884, 23.328, 27.243, 32.242, 37.796, 45.584, 52.388, 55.165, 64.897, 72.257, 77.811, 82.81, 90.598, 96.152, 98.929, 103.928, 112.259, 117.258, 125.046, 128.934, 133.933, 139.487], [0, 5.554, 11.108, 15.052, 17.829, 20.606, 25.605, 31.159, 37.269, 42.823, 48.377, 51.154, 57.264, 64.484, 70.038, 72.816, 80.869, 87.673, 91.617, 94.394, 100.503, 108.279, 116.61, 121.054, 126.053, 131.051]];

/** The glyphs of a rendered picture's node text by line (pt), in page order. */
function svgLines(svg: string): number[][] {
  const glyphs: { x: number; y: number }[] = [];
  const stack: (readonly [number, number])[] = [];
  for (const match of svg.matchAll(/<(\/?)(svg|g|use)\b([^>]*?)(\/?)>/gu)) {
    const [, close, tag, attributes = "", selfClosing] = match;
    if (close) {
      stack.pop();
      continue;
    }
    const base = stack.at(-1) ?? [0, 0];
    const offset = tag === "svg"
      ? [Number(/\sx="([-\d.]+)"/u.exec(attributes)?.[1] ?? 0), Number(/\sy="([-\d.]+)"/u.exec(attributes)?.[1] ?? 0)]
      : (/transform="translate\(([-\d.]+)[ ,]+([-\d.]+)\)/u.exec(attributes)?.slice(1).map(Number) ?? [0, 0]);
    const here = [base[0] + (offset[0] ?? 0), base[1] + (offset[1] ?? 0)] as const;
    if (tag === "use") glyphs.push({ x: here[0], y: here[1] });
    else if (!selfClosing) stack.push(here);
  }
  const lines: { y: number; xs: number[] }[] = [];
  for (const glyph of glyphs) {
    const line = lines.find(each => Math.abs(each.y - glyph.y) < .5);
    if (line) line.xs.push(glyph.x);
    else lines.push({ y: glyph.y, xs: [glyph.x] });
  }
  return lines.sort((left, right) => left.y - right.y).map(line => line.xs.map(x => x - (line.xs[0] ?? 0)));
}

describe("\\frenchspacing in a TikZ document's node text", () => {
  beforeAll(async () => {
    await loadAllEncodedTexFonts();
    await loadAllTexGlyphOutlines();
  });

  it.each([
    { preamble: String.raw`\usepackage{amsmath}`, expected: AMSGEN },
    { preamble: "", expected: KERNEL },
  ])("stretches justified text as pdfLaTeX does ($preamble)", async ({ preamble, expected }) => {
    const result = await withTexGlyphOutlines(() => renderTikzToSvgAsync(document(preamble)));
    const lines = svgLines(result.svg.svg);
    expect(lines.map(line => line.length)).toEqual(expected.map(line => line.length));
    lines.forEach((line, index) => line.forEach((x, at) => expect(Math.abs(x - (expected[index]?.[at] ?? 0))).toBeLessThan(2e-3)));
  });

  it("knows which packages and classes bring amsgen.sty", () => {
    const fonts = (head: string) => tikzDocumentFonts(`${head}\n\\begin{document}\\end{document}`);
    expect(fonts(String.raw`\documentclass{article}\usepackage{amsmath}`)?.textFontProfile?.amsFrenchSpacing).toBe(true);
    expect(fonts(String.raw`\documentclass{article}\usepackage{amsthm}`)?.textFontProfile?.amsFrenchSpacing).toBe(true);
    expect(fonts(String.raw`\documentclass{amsart}`)?.textFontProfile?.amsFrenchSpacing).toBe(true);
    expect(fonts(String.raw`\documentclass{article}\usepackage{amssymb}`)).toBeNull();
    expect(fonts(String.raw`\documentclass{article}`)).toBeNull();
  });
});
