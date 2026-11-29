import { describe, expect, it } from "vitest";

import { createBeamerTexMathFontProfile } from "../packages/core/src/beamer/theme/font.js";
import type { BeamerThemeFont } from "../packages/core/src/beamer/theme/types.js";
import { luaLatexAmsMathFontProfile, type TexMathFontFamily, type TexMathFontProfile } from "../packages/core/src/text/tex/math/font-profile.js";
import { texLength } from "../packages/core/src/text/tex/coordinates.js";

// LuaLaTeX probes without type1cm (artifacts/poster-fixes/offsets/cmsizes/bprobe.tex,
// probe.tex): \fontname\textfont<fam> after \fontsize{X}{X}\selectfont. LaTeX's
// .fd files declare discrete sizes and NFSS loads the nearest one (a tie the
// smaller), so the font is scaled to that size, not the requested one; amsfonts
// declares cmex with ranges <-7.5> <7.5-8.5> <8.5-9.5> <9.5->, scaled.
const resolve = (profile: TexMathFontProfile, family: TexMathFontFamily, size: number, symbolText?: string) =>
  profile.resolveMathFont({ family, style: "text", baseAtPt: texLength(size), ...(symbolText !== undefined ? { symbolText } : {}) });

const role: BeamerThemeFont = { family: "sans", series: "medium", shape: "upright", sizePt: 10, lineHeightPt: 12 };

describe("stock Computer Modern math sizes", () => {
  it("loads the nearest declared size", () => {
    const cases: [TexMathFontFamily, number, string, number][] = [
      ["symbols", 11.8, "cmsy10", 12], ["letters", 11.8, "cmmi12", 12],
      ["symbols", 16, "cmsy10", 17.28], ["letters", 16, "cmmi12", 17.28],
      ["letters", 11.4, "cmmi10", 10.95], ["letters", 11.475, "cmmi12", 12],
      ["symbols", 15.84, "cmsy10", 14.4], ["symbols", 7.6, "cmsy8", 8], ["letters", 10.95, "cmmi10", 10.95],
    ];
    for (const [family, size, fontId, atPt] of cases) {
      const font = resolve(luaLatexAmsMathFontProfile, family, size);
      expect([family, size, font.id, Number(font.atPt.toFixed(4))]).toEqual([family, size, fontId, atPt]);
    }
  });

  it("loads Beamer's sans operators at the nearest of beamerbasefont's cmss sizes", () => {
    const profile = createBeamerTexMathFontProfile(role);
    for (const [size, fontId, atPt] of [[11.8, "cmss12", 12], [16, "cmss17", 17.28], [11.4, "cmss10", 10.95], [7.6, "cmss8", 8], [19, "cmss17", 17.28]] as const) {
      const font = resolve(profile, "operators", size, "+");
      expect([size, font.id, Number(font.atPt.toFixed(4))]).toEqual([size, fontId, atPt]);
    }
  });

  it("takes amsfonts' cmex ranges, scaled to the size", () => {
    for (const [size, fontId] of [[7.4, "cmex7"], [7.6, "cmex8"], [7.8, "cmex8"], [8.6, "cmex9"], [9.4, "cmex9"], [9.6, "cmex10"]] as const) {
      const font = resolve(luaLatexAmsMathFontProfile, "extension", size);
      expect([size, font.id, Number(font.atPt.toFixed(4))]).toEqual([size, fontId, size]);
    }
  });
});
