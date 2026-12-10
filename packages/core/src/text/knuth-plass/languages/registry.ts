import { createPatternHyphenator, NoopHyphenator, type HyphenationPatternData, type Hyphenator } from "../paragraph/hyphenate.js";
import { registerTexFontDataProvider, trackTexFontDataLoad } from "../../tex/fonts/glyph-outlines.js";

/**
 * Hyphenation patterns for languages other than English, by the engine
 * that loads them: pdfTeX's Russian (ruhyphen, read through T2A) and
 * LuaTeX's and XeTeX's (hyph-ru). Each loads on first use; until it has,
 * text in the language is not hyphenated, and the render after the load
 * (withTexGlyphOutlines waits for it) breaks lines as TeX does.
 */
const LANGUAGES = ["ru-t2a", "ru"] as const;
export type TexHyphenationLanguage = typeof LANGUAGES[number];

const LOADERS: Readonly<Record<TexHyphenationLanguage, () => Promise<HyphenationPatternData>>> = {
  "ru-t2a": () => import("./data/hyph-ru-t2a.generated.js").then(module => module.HYPHENATION_RU_T2A),
  ru: () => import("./data/hyph-ru.generated.js").then(module => module.HYPHENATION_RU),
};

const hyphenators = new Map<TexHyphenationLanguage, Hyphenator>();
const noop = new NoopHyphenator();
/** Languages a paragraph was broken in without their patterns. */
const missed = new Set<TexHyphenationLanguage>();

export function loadTexLanguageHyphenation(language: TexHyphenationLanguage): Promise<void> {
  if (hyphenators.has(language)) return Promise.resolve();
  return trackTexFontDataLoad(`hyphenation:${language}`, LOADERS[language]().then(data => {
    hyphenators.set(language, createPatternHyphenator(data));
  }), () => missed.has(language));
}

/** The language's hyphenator, or none while its patterns load (the render after the load hyphenates). */
export function texLanguageHyphenator(language: TexHyphenationLanguage): Hyphenator {
  const known = hyphenators.get(language);
  if (known) return known;
  missed.add(language);
  void loadTexLanguageHyphenation(language);
  return noop;
}

registerTexFontDataProvider({
  preloadAll: () => Promise.all(LANGUAGES.map(loadTexLanguageHyphenation)).then(() => {}),
});
