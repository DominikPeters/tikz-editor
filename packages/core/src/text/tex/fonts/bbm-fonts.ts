import { BBM_TEX_FONT_LOADERS, BBM_TEX_FONT_MASTERS } from "./data/bbm/index.generated.js";
import { transformTexGlyphPath } from "./encoded-fonts.js";
import { registerTexFontDataProvider, trackTexFontDataLoad, type TexGlyphOutlineSource } from "./glyph-outlines.js";
import { readTfm, tfmToGeneratedTexFont } from "./tex-files/tfm.js";
import type { GeneratedTexFont, TexGlyphOutlines } from "./types.js";

/**
 * The bbm package's fonts (\mathbbm, \mathbbmss, \mathbbmtt), which exist
 * only as METAFONT source: their TFMs and traced outlines are vendored
 * (scripts/generate-bbm-font-data.mjs), one module per font, loaded the first
 * time a document asks for it. Until then a Computer Modern face with the
 * same characters stands in, and `withTexGlyphOutlines` renders again once
 * the font has loaded.
 */
interface BbmFontData {
  readonly font: GeneratedTexFont;
  readonly glyphs?: TexGlyphOutlines;
}

const fonts = new Map<string, BbmFontData>();
const loads = new Map<string, Promise<BbmFontData | null>>();
/** Fonts a render asked for before they had loaded: it used the stand-in. */
const missed = new Set<string>();

export function isBbmTexFontId(id: string): boolean {
  return Object.hasOwn(BBM_TEX_FONT_MASTERS, id);
}

/** The font's metrics, once it has loaded. */
export function bbmTexFont(id: string): GeneratedTexFont | undefined {
  return fonts.get(id)?.font;
}

/** The Computer Modern face that sets a bbm font's characters while it loads. */
export function bbmTexFontStandIn(id: string): string {
  if (id.startsWith("bbmssbx")) return "cmssbx10";
  if (id.startsWith("bbmss")) return "cmss10";
  if (id.startsWith("bbmtt")) return "cmtt10";
  if (id.startsWith("bbmbx")) return "cmbx10";
  return "cmr10";
}

function decodeBase64(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index);
  return bytes;
}

function parseBbmFontData(id: string, serialized: string): BbmFontData {
  const value: unknown = JSON.parse(serialized);
  if (value === null || typeof value !== "object" || typeof Reflect.get(value, "tfm") !== "string") throw new Error(`Invalid bbm font data for ${id}.`);
  const tfm = readTfm(decodeBase64(String(Reflect.get(value, "tfm"))));
  const glyphs: unknown = Reflect.get(value, "glyphs");
  if (glyphs !== undefined && (glyphs === null || typeof glyphs !== "object" || !Object.values(glyphs).every(path => typeof path === "string"))) {
    throw new Error(`Invalid bbm outlines for ${id}.`);
  }
  return {
    font: tfmToGeneratedTexFont(tfm, id),
    // Checked above: an object whose values are all strings.
    // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion
    ...(glyphs !== undefined ? { glyphs: glyphs as TexGlyphOutlines } : {}),
  };
}

/** Loads a bbm font; resolves to null if its module cannot be loaded (offline, a stale deployment). */
export function loadBbmTexFont(id: string): Promise<BbmFontData | null> {
  const known = fonts.get(id);
  if (known) return Promise.resolve(known);
  const loader = Object.hasOwn(BBM_TEX_FONT_LOADERS, id) ? BBM_TEX_FONT_LOADERS[id] : undefined;
  if (!loader) return Promise.resolve(null);
  let load = loads.get(id);
  if (!load) {
    load = loader().then(
      (module) => {
        const data = parseBbmFontData(id, module.default);
        fonts.set(id, data);
        return data;
      },
      () => null
    ).finally(() => { loads.delete(id); });
    loads.set(id, load);
    void trackTexFontDataLoad(`bbm:${id}`, load, () => missed.has(id));
  }
  return load;
}

/**
 * A render needs the font now and sets its characters in the stand-in
 * meanwhile; once the font has loaded, renders are stale and
 * `withTexGlyphOutlines` renders again.
 */
export function requestBbmTexFont(id: string): void {
  if (fonts.has(id) || !isBbmTexFontId(id)) return;
  missed.add(id);
  void loadBbmTexFont(id);
}

/** Every font, for Node (scripts and tests), where modules are local files. */
export function loadAllBbmTexFonts(): Promise<void> {
  return Promise.all(Object.keys(BBM_TEX_FONT_LOADERS).map(loadBbmTexFont)).then(() => {});
}

/**
 * A font's outlines: its own traced glyphs, or its master's (the 10pt
 * design of \mathbbmss and \mathbbmtt), each scaled to the font's width and
 * height of the character.
 */
function outlineLoader(id: string): (() => Promise<TexGlyphOutlineSource>) | undefined {
  if (!isBbmTexFontId(id)) return undefined;
  const masterId = BBM_TEX_FONT_MASTERS[id] ?? id;
  return async () => {
    const [own, master] = await Promise.all([loadBbmTexFont(id), loadBbmTexFont(masterId)]);
    const glyphs = master?.glyphs;
    if (!own || !master || !glyphs) return {};
    if (masterId === id) return glyphs;
    const drawn = new Map<number, string>();
    return (code: number): string => {
      const known = drawn.get(code);
      if (known !== undefined) return known;
      const source = glyphs[String(code)] ?? "";
      const metric = own.font.chars[String(code)];
      const reference = master.font.chars[String(code)];
      const ratio = (value: number | undefined, referenceValue: number | undefined, fallback: number) =>
        value !== undefined && referenceValue !== undefined && value > 0 && referenceValue > 0 ? value / referenceValue : fallback;
      const scaleY = ratio(metric?.height, reference?.height, ratio(metric?.depth, reference?.depth, 1));
      const scaleX = ratio(metric?.width, reference?.width, scaleY);
      const path = source && (scaleX !== 1 || scaleY !== 1) ? transformTexGlyphPath(source, scaleX, scaleY, 0) : source;
      drawn.set(code, path);
      return path;
    };
  };
}

registerTexFontDataProvider({
  fontIds: () => Object.keys(BBM_TEX_FONT_MASTERS),
  outlineLoader,
  preloadAll: loadAllBbmTexFonts,
});
