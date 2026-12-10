import { beforeAll, describe, expect, it } from "vitest";
import { buildNativeBeamerPageTrace } from "../scripts/lib/beamer-frame-compare.mjs";
import { prepareBeamerDocument, scanBeamerDocument } from "../packages/core/src/beamer/index.js";
import { scanBeamerLanguageSetup } from "../packages/core/src/beamer/theme/fontenc.js";
import { loadAllEncodedTexFonts } from "../packages/core/src/text/tex/fonts/encoded-fonts.js";
import { loadAllTexGlyphOutlines, withTexGlyphOutlines } from "../packages/core/src/text/tex/fonts/glyph-outlines.js";
import { loadTexLanguageHyphenation, texLanguageHyphenator } from "../packages/core/src/text/knuth-plass/languages/registry.js";
import { computerModernTexMetricProvider } from "../packages/core/src/text/tex/index.js";

const deck = (preamble: string, body = "Привет") => String.raw`\documentclass{beamer}
${preamble}
\begin{document}
\begin{frame}{Заголовок слайда}
  ${body}
\end{frame}
\end{document}`;

const setup = (preamble: string) => scanBeamerLanguageSetup(scanBeamerDocument(deck(preamble)));

describe("a Beamer preamble's text encoding and language", () => {
  // Each case was checked with \fontname\font in TeX Live 2023's pdfLaTeX
  // and LuaLaTeX (issue #47).
  it("selects T2A for fontenc or for babel's Cyrillic languages under pdfLaTeX", () => {
    expect(setup(String.raw`\usepackage[T2A]{fontenc}\usepackage[utf8]{inputenc}\usepackage[russian]{babel}`)).toMatchObject({
      textEncoding: { encoding: "T2A", romanOnly: false }, frenchSpacing: true, hyphenation: "ru-t2a",
    });
    // babel loads T2A for Russian when fontenc did not.
    expect(setup(String.raw`\usepackage[russian]{babel}`).textEncoding?.encoding).toBe("T2A");
    expect(setup(String.raw`\usepackage[belarusian]{babel}`)).toMatchObject({ textEncoding: { encoding: "T2A" }, frenchSpacing: true, hyphenation: null });
    expect(setup(String.raw`\usepackage[T2A]{fontenc}`)).toMatchObject({ textEncoding: { encoding: "T2A" }, frenchSpacing: false });
  });

  it("takes fontenc's last option, unless babel's main language is Cyrillic", () => {
    expect(setup(String.raw`\usepackage[T2A,T1]{fontenc}`).textEncoding?.encoding).toBe("T1");
    expect(setup(String.raw`\usepackage[T2A,T1]{fontenc}\usepackage[russian]{babel}`).textEncoding?.encoding).toBe("T2A");
    expect(setup(String.raw`\usepackage[T2A,T1]{fontenc}\usepackage[russian,english]{babel}`)).toMatchObject({
      textEncoding: { encoding: "T1" }, frenchSpacing: false, hyphenation: null,
    });
  });

  it("leaves Latin Modern's T1 to the Latin Modern faces, and makes T2A all cmr with lmodern", () => {
    expect(setup(String.raw`\usepackage[T1]{fontenc}\usepackage{lmodern}`).textEncoding).toBeNull();
    expect(setup(String.raw`\usepackage{lmodern}\usepackage[T2A]{fontenc}\usepackage[russian]{babel}`).textEncoding)
      .toMatchObject({ encoding: "T2A", romanOnly: true });
  });

  it("selects LGR for Greek and T5 for Vietnamese under pdfLaTeX", () => {
    expect(setup(String.raw`\usepackage[greek]{babel}`)).toMatchObject({
      textEncoding: { encoding: "LGR", romanOnly: false }, frenchSpacing: false, hyphenation: null,
    });
    expect(setup(String.raw`\usepackage[LGR]{fontenc}`)).toMatchObject({
      textEncoding: { encoding: "LGR", romanOnly: false }, frenchSpacing: false,
    });
    expect(setup(String.raw`\usepackage[vietnamese]{babel}`)).toMatchObject({
      textEncoding: { encoding: "T5", romanOnly: false }, frenchSpacing: true, hyphenation: null,
    });
    expect(setup(String.raw`\usepackage[T5]{fontenc}`)).toMatchObject({
      textEncoding: { encoding: "T5", romanOnly: false }, frenchSpacing: false,
    });
  });

  it("uses no 8-bit encoding under LuaLaTeX or XeLaTeX, which look glyphs up by Unicode", () => {
    expect(setup(String.raw`% !TEX program = lualatex
\usepackage[T2A]{fontenc}\usepackage[russian]{babel}`)).toMatchObject({ textEncoding: null, frenchSpacing: true, hyphenation: "ru" });
    expect(setup(String.raw`\usepackage{fontspec}\usepackage[T1]{fontenc}`).textEncoding).toBeNull();
  });
});

describe("a T2A Beamer frame", () => {
  beforeAll(async () => {
    await Promise.all([loadAllEncodedTexFonts(), loadAllTexGlyphOutlines(), loadTexLanguageHyphenation("ru-t2a")]);
  });

  it("sets its text where pdfLaTeX does", async () => {
    const source = deck(String.raw`\usepackage[T2A]{fontenc}
\usepackage[utf8]{inputenc}
\usepackage[russian]{babel}`, String.raw`Привет, мир! Съешь же ещё этих мягких французских булок, да выпей чаю.
  \begin{itemize}
    \item \textbf{Жирный} и \emph{курсив}
    \item \texttt{моноширинный} text
  \end{itemize}`);
    const prepared = prepareBeamerDocument(source);
    const render = await withTexGlyphOutlines(() => prepared.renderFrame({ frameIndex: 0 }));
    expect(render.diagnostics).toEqual([]);
    const glyphs = buildNativeBeamerPageTrace(render, computerModernTexMetricProvider).lines.flatMap(line => line.glyphs)
      .sort((left, right) => Math.abs(left.y - right.y) > 0.5 ? left.y - right.y : left.x - right.x);
    // latex + dvitype on the same deck: font, and position in pt from the page's top left.
    const tex = [
      { index: 0, font: "lass1440", char: "З", x: 8.53591, y: 21.29531 },
      { index: 15, font: "lass1095", char: "П", x: 28.45275, y: 108.83042 },
      // babel's Russian \frenchspacing: no extra space after "," or "!".
      { index: 22, font: "lass1095", char: "м", x: 67.98979, y: 108.83042 },
      { index: 26, font: "lass1095", char: "С", x: 93.51524, y: 108.83042 },
      { index: 64, font: "lass1095", char: "а", x: 330.52932, y: 108.83042 },
      { index: 66, font: "lass1095", char: "ы", x: 33.66606, y: 122.43043 },
      { index: 73, font: "lass1095", char: ".", x: 79.88105, y: 122.43043 },
      { index: 79, font: "lasx1095", char: "ы", x: 82.53059, y: 139.03044 },
      { index: 91, font: "latt1095", char: "н", x: 61.66955, y: 155.63044 },
    ];
    expect(glyphs).toHaveLength(105);
    for (const expected of tex) {
      const glyph = glyphs[expected.index];
      expect({ font: glyph?.fontName, char: String.fromCodePoint(glyph?.code ?? 0) }).toEqual({ font: expected.font, char: expected.char });
      expect(Math.abs((glyph?.x ?? 0) - expected.x)).toBeLessThan(5e-4);
      expect(Math.abs((glyph?.y ?? 0) - expected.y)).toBeLessThan(5e-4);
    }
  });

  it("sets LGR Greek and T5 Vietnamese frames natively with zero missing characters", async () => {
    const greekSource = String.raw`\documentclass{beamer}
\usepackage[utf8]{inputenc}
\usepackage[greek]{babel}
\begin{document}
\begin{frame}{Ελληνικά}
  Γειά σου, κόσμε! \textbf{Έντονα} \textit{Πλάγια} \texttt{κώδικας}
\end{frame}
\end{document}`;
    const greekRender = await withTexGlyphOutlines(() => prepareBeamerDocument(greekSource).renderFrame({ frameIndex: 0 }));
    expect(greekRender.diagnostics).toEqual([]);
    expect(greekRender.svg.svg).toContain('data-tex-font="gsmn1095"');
    expect(greekRender.svg.svg).not.toContain('data-tex-fallback-glyph="true"');

    const vietnameseSource = String.raw`\documentclass{beamer}
\usepackage[T5]{fontenc}
\usepackage[utf8]{inputenc}
\usepackage[vietnamese]{babel}
\begin{document}
\begin{frame}{Tiếng Việt}
  Xin chào thế giới! \textbf{Đậm} \textit{Nghiêng} \texttt{mã}
\end{frame}
\end{document}`;
    const vietnameseRender = await withTexGlyphOutlines(() => prepareBeamerDocument(vietnameseSource).renderFrame({ frameIndex: 0 }));
    expect(vietnameseRender.diagnostics).toEqual([]);
    expect(vietnameseRender.svg.svg).toContain('data-tex-font="vnss10"');
    expect(vietnameseRender.svg.svg).not.toContain('data-tex-fallback-glyph="true"');
  });
});

describe("Russian hyphenation", () => {
  beforeAll(() => Promise.all([loadTexLanguageHyphenation("ru-t2a"), loadTexLanguageHyphenation("ru")]));

  it.each(["ru-t2a", "ru"] as const)("hyphenates as \\showhyphens does (%s)", (language) => {
    // pdfLaTeX (T2A, ruhyphen) and LuaLaTeX (hyph-ru) agree on these;
    // scripts/generate-hyphenation-patterns.mjs --check compares 3000 words.
    const hyphenator = texLanguageHyphenator(language);
    const shown = (word: string) => {
      const splits = hyphenator.hyphenate(word);
      return [...word].map((char, index) => (splits.includes(index) ? "-" : "") + char).join("");
    };
    expect(["французских", "электрификация", "переподготовка", "безусловно", "достопримечательность", "английский", "Wolfgang"].map(shown))
      .toEqual(["фран-цуз-ских", "элек-три-фи-ка-ция", "пе-ре-под-го-тов-ка", "без-услов-но", "до-сто-при-ме-ча-тель-ность", "ан-глий-ский", "Wolfgang"]);
    expect(hyphenator.wordPattern?.test("ещё")).toBe(true);
  });
});
