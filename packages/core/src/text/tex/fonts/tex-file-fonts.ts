import { registerTexFontDataProvider, trackTexFontDataLoad, invalidateTexFontData } from "./glyph-outlines.js";
import { texEncodingSlotCodes, type TexTextEncoding } from "./tex-files/encodings.js";
import { withTexAccents } from "./tex-files/accents.js";
import { loadTexFontFromFiles, type TexFileFont, type TexFontFileSource } from "./tex-files/resolve.js";
import { TexFontFileError } from "./tex-files/tfm.js";
import { onTexFontFileSourceChange, texFontFileSource } from "./tex-files/source.js";
import type { GeneratedTexFont } from "./types.js";

/**
 * Fonts read from the TeX installation the platform's file source reads
 * (tex-files/source.ts), by TFM name: the faces of pdfLaTeX font packages
 * such as times, whose fonts are not vendored. A font is keyed by Unicode
 * through its encoding's slot table, as the vendored faces are, and loads
 * the first time a document asks for it; until it has loaded, or when there
 * is no source or the font cannot be read, its stand-in (a Latin Modern
 * face the caller names) sets the text, and `withTexGlyphOutlines` renders
 * again once it has loaded. Fonts are cached per source: a new source drops
 * them and makes every render stale.
 */
export type TexFileFontId = `tex:${string}`;

/** A text encoding with a Unicode table, or U: a symbol font keyed by slot. */
export type TexFileFontEncoding = TexTextEncoding | "U";

interface Declared {
  readonly tfm: string;
  readonly encoding: TexFileFontEncoding;
  readonly standIn: string;
  readonly hyphenates: boolean;
  /** \fontdimen values its family's load code sets, as factors of its quad. */
  readonly fontdimens?: Readonly<Record<string, number>>;
}

const declared = new Map<string, Declared>();
const fonts = new Map<string, TexFileFont>();
const loads = new Map<string, Promise<TexFileFont | null>>();
/** Fonts that could not be read from this source, and why (a missing file). */
const failed = new Map<string, string>();
/**
 * Fonts whose files could not be fetched (the network or the shell failed,
 * not a missing file): not reported, and loaded again by a render after
 * this time (ms).
 */
const retryAfter = new Map<string, number>();
const RETRY_DELAY_MS = 30_000;
const waitingToRetry = (id: string) => (retryAfter.get(id) ?? 0) > Date.now();
/** Fonts a render asked for before they had loaded: it used the stand-in. */
const missed = new Set<string>();
/** Each source's files, read once (tex-files/resolve.ts parses each once). */
let cachedSource: { readonly source: TexFontFileSource; readonly files: TexFontFileSource } | null = null;
let epoch = 0;

export function isTexFileFontId(id: string): id is TexFileFontId {
  return id.startsWith("tex:");
}

/**
 * The id under which the font `tfm` (a TFM name, as `phvr8t`) in
 * `encoding` is resolved and drawn; `standIn` is the vendored face that sets
 * its text until it has loaded. `fontdimens` are the \fontdimen values the
 * family's .fd file sets on loading it (factors of the face's quad, by the
 * font's parameter name), which replace the TFM's. `loadKey` names what
 * sets this load apart from others of the same TFM (its \fontdimen values,
 * its \hyphenchar): the id is `tex:<tfm>@<loadKey>` then, so that each is a
 * font of its own.
 */
export function texFileFontId(tfm: string, encoding: TexFileFontEncoding, standIn: string, hyphenates = true, fontdimens?: Readonly<Record<string, number>>, loadKey?: string): TexFileFontId {
  const id: TexFileFontId = `tex:${tfm}${loadKey ? `@${loadKey}` : ""}`;
  if (!declared.has(id)) declared.set(id, { tfm, encoding, standIn, hyphenates, ...(fontdimens ? { fontdimens } : {}) });
  return id;
}

function withFontdimens(loaded: TexFileFont, fontdimens: Readonly<Record<string, number>> | undefined): TexFileFont {
  if (!fontdimens) return loaded;
  const quad = loaded.font.fontdimen.quad;
  const fontdimen = { ...loaded.font.fontdimen };
  for (const [name, factor] of Object.entries(fontdimens)) fontdimen[name] = factor * quad;
  return { ...loaded, font: { ...loaded.font, fontdimen } };
}

/** False for a font whose \hyphenchar is -1 (typewriter families): TeX never hyphenates its words. */
export function texFileFontHyphenates(id: string): boolean {
  return declared.get(id)?.hyphenates ?? true;
}

/** Whether the platform can read fonts from a TeX installation. */
export function texFileFontsAvailable(): boolean {
  return texFontFileSource() !== null;
}

/** Where the current source reads files from, as "not found in …" names it. */
export function texFileFontSourceLabel(): string {
  return texFontFileSource()?.label ?? "the TeX installation";
}

/** The font's metrics, once it has loaded from the current source. */
export function texFileFont(id: string): GeneratedTexFont | undefined {
  return fonts.get(id)?.font;
}

/** Why the font could not be read from the current source (as "ptmr8t.tfm not found"), once a load has failed. */
export function texFileFontFailure(id: string): string | undefined {
  return failed.get(id);
}

/** The face that sets a font's text while it loads, or when it cannot be read. */
export function texFileFontStandIn(id: string): string {
  return declared.get(id)?.standIn ?? "lmroman10-regular";
}

function sourceFiles(): TexFontFileSource | null {
  const source = texFontFileSource();
  if (!source) return null;
  if (cachedSource?.source !== source) {
    const read = new Map<string, Promise<Uint8Array | null>>();
    cachedSource = {
      source,
      files: {
        read(file) {
          let bytes = read.get(file);
          if (!bytes) {
            bytes = source.read(file);
            read.set(file, bytes);
            // A failed read is retried by a later load.
            bytes.catch(() => { read.delete(file); });
          }
          return bytes;
        },
      },
    };
  }
  return cachedSource.files;
}

/** Loads the font from the current source; resolves to null if it cannot be read. */
export function loadTexFileFont(id: string): Promise<TexFileFont | null> {
  const known = fonts.get(id);
  if (known) return Promise.resolve(known);
  const font = declared.get(id);
  const files = sourceFiles();
  if (!font || !files || failed.has(id) || waitingToRetry(id)) return Promise.resolve(null);
  let load = loads.get(id);
  if (!load) {
    const loadEpoch = epoch;
    load = (async () => {
      // U fonts (dingbats, double-struck alphabets) are keyed by slot.
      const codes = font.encoding === "U" ? undefined : await texEncodingSlotCodes(font.encoding);
      const loaded = await loadTexFontFromFiles(font.tfm, files, codes);
      // OT1's accented letters are TeX's \accent constructions (accents.ts).
      return withFontdimens((font.encoding === "OT1" || font.encoding === "T1") && codes ? withTexAccents(loaded, codes, font.encoding) : loaded, font.fontdimens);
    })().then(
      (loaded) => {
        if (loadEpoch !== epoch) return null;
        fonts.set(id, loaded);
        return loaded;
      },
      (error: unknown) => {
        if (loadEpoch !== epoch) return null;
        // A file the source does not have, or cannot be parsed: final.
        if (error instanceof TexFontFileError) failed.set(id, error.message);
        else retryAfter.set(id, Date.now() + RETRY_DELAY_MS);
        return null;
      }
    ).finally(() => { if (loadEpoch === epoch) loads.delete(id); });
    loads.set(id, load);
    void trackTexFontDataLoad(`tex-file:${id}:${loadEpoch}`, load, () => missed.has(id));
  }
  return load;
}

/** Loads several fonts (a deck's faces, before a frame is laid out). */
export function loadTexFileFonts(ids: Iterable<string>): Promise<void> {
  return Promise.all([...ids].map(loadTexFileFont)).then(() => {});
}

/**
 * A render needs the font now and sets its text in the stand-in meanwhile;
 * once it has loaded, renders are stale and `withTexGlyphOutlines` renders
 * again.
 */
export function requestTexFileFont(id: string): void {
  if (fonts.has(id) || failed.has(id) || waitingToRetry(id) || !declared.has(id) || !texFontFileSource()) return;
  missed.add(id);
  void loadTexFileFont(id);
}

function outlineLoader(id: string): (() => Promise<(code: number) => string>) | undefined {
  if (!isTexFileFontId(id)) return undefined;
  return async () => {
    await loadTexFileFont(id);
    // Read at paint time, so that a later source's font is drawn once it has loaded.
    return (code: number) => fonts.get(id)?.outline(code) ?? "";
  };
}

registerTexFontDataProvider({ outlineLoader, preloadAll: () => Promise.resolve() });

onTexFontFileSourceChange(() => {
  epoch += 1;
  cachedSource = null;
  fonts.clear();
  loads.clear();
  failed.clear();
  retryAfter.clear();
  missed.clear();
  // Decks chose their faces knowing whether there was a source; with a new
  // one every render is stale, and outlines are read from the new fonts.
  invalidateTexFontData(isTexFileFontId);
});
