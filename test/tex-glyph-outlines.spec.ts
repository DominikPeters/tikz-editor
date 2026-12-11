import { describe, expect, it, vi } from "vitest";
import { renderTikzToSvgAsync } from "../packages/core/src/render/index.js";
import {
  installTexGlyphOutlines,
  loadTexGlyphOutlines,
  texGlyphOutline,
} from "../packages/core/src/text/tex/fonts/glyph-outlines.js";
import type { TexGlyphOutlines } from "../packages/core/src/text/tex/fonts/types.js";
import { parseGeneratedTexGlyphOutlines } from "../packages/core/src/text/tex/fonts/generated-data.js";
import { installBundledGlyphOutlines } from "./tex-glyph-outline-fixtures.js";

// Glyphs are placed by reference to one outline definition each.
const glyphPaths = (svg: string, font: string) =>
  [...svg.matchAll(new RegExp(`data-tex-font="${font}"[^>]* href="#([^"]*)"`, "gu"))]
    .map((match) => new RegExp(`<path id="${match[1]}" d="([^"]*)"`, "u").exec(svg)?.[1]);

describe("lazily loaded glyph outlines", () => {
  // Original OpenType exclamation outlines, unitsPerEm=1000, at 10 TeX pt.
  // PDF-extracted 9.96bp reference glyphs previously shrank these values.
  it.each([["lmsans8-regular", -6.94], ["lmroman10-regular", -7.16]] as const)("keeps %s outlines in TeX points", async (font, top) => {
    await loadTexGlyphOutlines([font]);
    const values = [...texGlyphOutline(font, 33).matchAll(/[-+]?(?:\d*\.)?\d+/gu)].map(match => Number(match[0]));
    expect(Math.min(...values)).toBeCloseTo(top, 6);
  });
  it("renders blank glyphs until a font's outlines load, then renders again", async () => {
    vi.resetModules();
    const fresh = await import("../packages/core/src/text/tex/fonts/glyph-outlines.js");
    let renders = 0;
    const path = await fresh.withTexGlyphOutlines(() => {
      renders += 1;
      return fresh.texGlyphOutline("cmr10", 65);
    });
    expect(renders).toBe(2);
    expect(path).toBe(texGlyphOutline("cmr10", 65));
    expect(path).not.toBe("");
  });

  it("does not render again when every outline was already there", async () => {
    vi.resetModules();
    const fresh = await import("../packages/core/src/text/tex/fonts/glyph-outlines.js");
    await fresh.loadTexGlyphOutlines(["cmr10"]);
    let renders = 0;
    await fresh.withTexGlyphOutlines(() => {
      renders += 1;
      return fresh.texGlyphOutline("cmr10", 65);
    });
    expect(renders).toBe(1);
  });

  it("shares bundled test outlines without carrying providers into a fresh module graph", async () => {
    const fontId = "test-runtime-glyphs";
    vi.resetModules();
    await installBundledGlyphOutlines();
    const first = await import("../packages/core/src/text/tex/fonts/glyph-outlines.js");
    first.registerTexFontDataProvider({
      outlineLoader: (id) => id === fontId ? async () => ({ 65: "M0 0L1 1" }) : undefined,
      preloadAll: async () => {}
    });
    await first.loadTexGlyphOutlines([fontId]);
    expect(first.texGlyphOutline(fontId, 65)).toBe("M0 0L1 1");

    vi.resetModules();
    await installBundledGlyphOutlines();
    const second = await import("../packages/core/src/text/tex/fonts/glyph-outlines.js");
    await second.loadTexGlyphOutlines([fontId]);
    expect(second.texGlyphOutline(fontId, 65)).toBe("");
    expect(second.texGlyphOutline("cmr10", 65)).toBe(first.texGlyphOutline("cmr10", 65));
    expect(second.texGlyphOutlinesLoading()).toBe(false);
  });

  it("drops cached text and math rendered under older outlines", async () => {
    const source = String.raw`\begin{tikzpicture}\node {A $x$};\end{tikzpicture}`;
    await loadTexGlyphOutlines(["lmroman10-regular", "cmmi10"]);
    const text: TexGlyphOutlines = parseGeneratedTexGlyphOutlines((await import("../packages/core/src/text/tex/fonts/data/outlines/lmroman10-regular.generated.js")).default);
    const math: TexGlyphOutlines = parseGeneratedTexGlyphOutlines((await import("../packages/core/src/text/tex/fonts/data/outlines/cmmi10.generated.js")).default);
    const before = (await renderTikzToSvgAsync(source)).svg.svg;
    expect(glyphPaths(before, "lmroman10-regular")).toContain(text["65"]);
    expect(glyphPaths(before, "cmmi10")).toContain(math["120"]);
    try {
      installTexGlyphOutlines("lmroman10-regular", { ...text, 65: "M0 0Z" });
      installTexGlyphOutlines("cmmi10", { ...math, 120: "M1 1Z" });
      const after = (await renderTikzToSvgAsync(source)).svg.svg;
      expect(glyphPaths(after, "lmroman10-regular")).toContain("M0 0Z");
      expect(glyphPaths(after, "cmmi10")).toContain("M1 1Z");
    } finally {
      installTexGlyphOutlines("lmroman10-regular", text);
      installTexGlyphOutlines("cmmi10", math);
    }
  });
});
