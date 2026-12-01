import { TEX_FONT_METRIC_LOADERS } from "./data/lazy-metrics/index.generated.js";
import { parseGeneratedTexFontTable } from "./generated-data.js";
import { loadTexGlyphOutlines, registerTexFontDataProvider, trackTexFontDataLoad } from "./glyph-outlines.js";
import type { GeneratedTexFont } from "./types.js";

/**
 * Fonts of the generated table whose metrics are a module each
 * (scripts/lib/tex-font-data.mjs's LAZY_TEX_FONT_IDS: gen*cmmib and gen*cmbsy
 * at 6, 8 and 9pt, lmromandemi10-oblique), loaded the first time a layout
 * asks for one. Until then the nearest design the startup table has stands
 * in, and `withTexGlyphOutlines` renders again once the font has loaded.
 * Their outlines are ordinary generated outline modules.
 */
const fonts = new Map<string, GeneratedTexFont>();
const loads = new Map<string, Promise<GeneratedTexFont | null>>();
/** Fonts a layout asked for before they had loaded: it used the stand-in. */
const missed = new Set<string>();

export function isLazyMetricTexFontId(id: string): boolean {
  return Object.hasOwn(TEX_FONT_METRIC_LOADERS, id);
}

/** The font's metrics, once they have loaded. */
export function lazyMetricTexFont(id: string): GeneratedTexFont | undefined {
  return fonts.get(id);
}

const STAND_INS: Readonly<Record<string, string>> = {
  cmmib6: "cmmib5",
  cmmib8: "cmmib7",
  cmmib9: "cmmib10",
  cmbsy6: "cmbsy5",
  cmbsy8: "cmbsy7",
  cmbsy9: "cmbsy10",
  "lmromandemi10-oblique": "lmromandemi10-regular",
};

/** The startup table's font that sets a lazily loaded font's characters while it loads. */
export function lazyMetricTexFontStandIn(id: string): string {
  return STAND_INS[id] ?? "cmr10";
}

/** Loads a font's metrics; resolves to null if its module cannot be loaded (offline, a stale deployment). */
export function loadLazyMetricTexFont(id: string): Promise<GeneratedTexFont | null> {
  const known = fonts.get(id);
  if (known) return Promise.resolve(known);
  const loader = Object.hasOwn(TEX_FONT_METRIC_LOADERS, id) ? TEX_FONT_METRIC_LOADERS[id] : undefined;
  if (!loader) return Promise.resolve(null);
  let load = loads.get(id);
  if (!load) {
    load = loader().then(
      (module) => {
        const font = parseGeneratedTexFontTable(`{"font":${module.default}}`).font;
        if (!font) throw new Error(`Invalid generated TeX font metrics for ${id}.`);
        Object.freeze(font);
        fonts.set(id, font);
        return font;
      },
      () => null
    ).finally(() => { loads.delete(id); });
    loads.set(id, load);
    void trackTexFontDataLoad(`lazy-metrics:${id}`, load, () => missed.has(id));
  }
  return load;
}

/**
 * A layout needs the font now and sets its characters in the stand-in
 * meanwhile; once the font has loaded, renders are stale and
 * `withTexGlyphOutlines` renders again. Its outlines load alongside, since
 * that render paints the font.
 */
export function requestLazyMetricTexFont(id: string): void {
  if (fonts.has(id) || !isLazyMetricTexFontId(id)) return;
  missed.add(id);
  void loadLazyMetricTexFont(id);
  void loadTexGlyphOutlines([id]);
}

/** Every font, for Node (scripts and tests), where modules are local files. */
export function loadAllLazyMetricTexFonts(): Promise<void> {
  return Promise.all(Object.keys(TEX_FONT_METRIC_LOADERS).map(loadLazyMetricTexFont)).then(() => {});
}

registerTexFontDataProvider({ preloadAll: loadAllLazyMetricTexFonts });
