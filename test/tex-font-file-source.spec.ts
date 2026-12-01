import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { loadTexFontFromFiles } from "../packages/core/src/text/tex/fonts/tex-files/resolve.js";
import { setTexFontFileSource, texFontFileSource } from "../packages/core/src/text/tex/fonts/tex-files/source.js";
import { loadTexFileFont, texFileFontFailure, texFileFontId } from "../packages/core/src/text/tex/fonts/tex-file-fonts.js";
import { getActiveEditorPlatform, setActiveEditorPlatform } from "../packages/app/src/platform/current.js";
import { createTexFontFileSource } from "../packages/app/src/platform/tex-font-files.js";
import type { EditorPlatform, PlatformTexFontFiles } from "../packages/app/src/platform/types.js";
import { createBrowserPlatformAdapter } from "../apps/web/src/platform/browser-platform.js";
import { createDesktopPlatformAdapter } from "../apps/desktop/src/platform/desktop-platform.js";
import { decodeTexFontFileFrames } from "../apps/desktop/src/platform/tex-font-files.js";

const bytes = (text: string) => new TextEncoder().encode(text);

/** A platform reader over an in-memory TeX tree, noting each batch. */
function fakeTree(files: Record<string, string>, maxNamesPerRead = 256) {
  const batches: string[][] = [];
  const reader: PlatformTexFontFiles = {
    maxNamesPerRead,
    read: async (names) => {
      batches.push([...names]);
      return names.map((name) => (name in files ? bytes(files[name]!) : null));
    }
  };
  return { reader, batches };
}

/** The frames `desktop_read_tex_font_files` answers with. */
function frames(files: (string | null)[]): ArrayBuffer {
  const parts = files.map((file) => (file === null ? null : bytes(file)));
  const out = new Uint8Array(parts.reduce((sum, part) => sum + 4 + (part?.length ?? 0), 0));
  const view = new DataView(out.buffer);
  let offset = 0;
  for (const part of parts) {
    view.setUint32(offset, part ? part.length : 0xffffffff, true);
    offset += 4;
    if (part) {
      out.set(part, offset);
      offset += part.length;
    }
  }
  return out.buffer;
}

describe("TeX font file source", () => {
  const original = getActiveEditorPlatform();
  afterEach(() => {
    setActiveEditorPlatform(original);
  });

  it("sends the reads of one task together, with each metric file's virtual font", async () => {
    const { reader, batches } = fakeTree({ "ptmr8t.tfm": "tfm", "ptmr8t.vf": "vf", "pdftex.map": "map" });
    const source = createTexFontFileSource(reader);
    const [tfm, map, missing] = await Promise.all([source.read("ptmr8t.tfm"), source.read("pdftex.map"), source.read("nosuch.enc")]);
    expect(new TextDecoder().decode(tfm!)).toBe("tfm");
    expect(new TextDecoder().decode(map!)).toBe("map");
    expect(missing).toBeNull();
    expect(batches).toEqual([["ptmr8t.tfm", "ptmr8t.vf", "pdftex.map", "nosuch.enc"]]);

    // Every file, found or not, is asked for once per session.
    expect(new TextDecoder().decode((await source.read("ptmr8t.vf"))!)).toBe("vf");
    expect(await source.read("nosuch.enc")).toBeNull();
    await source.read("pdftex.map");
    expect(batches).toHaveLength(1);
  });

  it("splits large batches and asks again after a failed read", async () => {
    const { reader, batches } = fakeTree({ "a.enc": "a", "b.enc": "b", "c.enc": "c" }, 2);
    const source = createTexFontFileSource(reader);
    await Promise.all(["a.enc", "b.enc", "c.enc"].map((name) => source.read(name)));
    expect(batches).toEqual([["a.enc", "b.enc"], ["c.enc"]]);

    let fail = true;
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const flaky = createTexFontFileSource({
      maxNamesPerRead: 256,
      read: async (names) => {
        if (fail) throw new Error("bridge down");
        return names.map(() => bytes("ok"));
      }
    });
    await expect(flaky.read("8r.enc")).rejects.toThrow("bridge down");
    fail = false;
    expect(new TextDecoder().decode((await flaky.read("8r.enc"))!)).toBe("ok");
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it("is registered by the desktop platform, and by the web platform for the files it serves", async () => {
    setActiveEditorPlatform(createBrowserPlatformAdapter());
    // test/web-tex-font-files.spec.ts covers the web platform's files.
    expect(texFontFileSource()?.label).toBe("the font files of this web version");
    setActiveEditorPlatform(createBrowserPlatformAdapter({ texFontFiles: null }));
    expect(texFontFileSource()).toBeNull();

    const asked: string[][] = [];
    const readTexFontFiles = async (names: readonly string[]) => {
      asked.push([...names]);
      return names.map((name) => (name === "lass1440.tfm" ? bytes("lh") : null));
    };
    // Every other bridge call (event subscriptions) is a no-op here.
    const bridge = new Proxy({ readTexFontFiles }, {
      get: (target, key) => (key in target ? target[key as keyof typeof target] : async () => () => undefined)
    });
    const desktop: EditorPlatform = createDesktopPlatformAdapter({ bridge: bridge as never });
    setActiveEditorPlatform(desktop);
    const source = texFontFileSource();
    expect(source).not.toBeNull();
    // Diagnostics name the TeX installation for it.
    expect(source?.label).toBeUndefined();
    expect(new TextDecoder().decode((await source!.read("lass1440.tfm"))!)).toBe("lh");
    expect(asked).toEqual([["lass1440.tfm", "lass1440.vf"]]);

    setActiveEditorPlatform(createBrowserPlatformAdapter({ texFontFiles: null }));
    expect(texFontFileSource()).toBeNull();
  });

  it("decodes the desktop shell's framed files", () => {
    const files = decodeTexFontFileFrames(frames(["tfm", null, ""]), 3);
    expect(files.map((file) => (file ? new TextDecoder().decode(file) : null))).toEqual(["tfm", null, ""]);
    expect(() => decodeTexFontFileFrames(frames(["tfm"]), 2)).toThrow(/Truncated/u);
    expect(() => decodeTexFontFileFrames(frames(["tfm"]).slice(0, 6), 1)).toThrow(/Truncated/u);
    expect(() => decodeTexFontFileFrames(frames(["tfm", "x"]), 1)).toThrow(/Unexpected/u);
  });
});

describe("reading a TeX font through a batching source", () => {
  const kpsewhich = (file: string): Uint8Array | null => {
    try {
      const path = execFileSync("kpsewhich", [file], { encoding: "utf8" }).trim();
      return path ? readFileSync(path) : null;
    } catch {
      return null;
    }
  };
  const available = kpsewhich("ptmr8t.vf") !== null;

  it.skipIf(!available)("takes two round trips for a virtual font: its own files, then its raw font's", async () => {
    const batches: string[][] = [];
    const source = createTexFontFileSource({
      maxNamesPerRead: 256,
      read: async (names) => {
        batches.push([...names]);
        return names.map(kpsewhich);
      },
    });
    const font = await loadTexFontFromFiles("ptmr8t", source);
    expect(font.outline(65)).not.toBe("");
    expect(batches.map(batch => [...batch].sort())).toEqual([
      ["pdftex.map", "ptmr8t.tfm", "ptmr8t.vf"],
      ["8r.enc", "ptmr8r.tfm", "ptmr8r.vf", "utmr8a.pfb"],
    ]);
  });
});

describe("a font whose files could not be fetched", () => {
  const kpsewhich = (file: string): Uint8Array | null => {
    try {
      const path = execFileSync("kpsewhich", [file], { encoding: "utf8" }).trim();
      return path ? readFileSync(path) : null;
    } catch {
      return null;
    }
  };
  afterEach(() => {
    setTexFontFileSource(null);
    vi.restoreAllMocks();
  });

  it.skipIf(kpsewhich("ptmr8t.tfm") === null)("is not reported missing and loads again after a while", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    let online = false;
    setTexFontFileSource(createTexFontFileSource({
      maxNamesPerRead: 256,
      read: async (names) => {
        if (!online) throw new TypeError("network down");
        return names.map(kpsewhich);
      },
    }));
    const id = texFileFontId("ptmr8t", "T1", "lmroman10-regular");
    let now = 1_000_000;
    vi.spyOn(Date, "now").mockImplementation(() => now);
    expect(await loadTexFileFont(id)).toBeNull();
    expect(texFileFontFailure(id)).toBeUndefined();
    online = true;
    // Not asked again at once (a render after the failed load would ask again in a loop)…
    expect(await loadTexFileFont(id)).toBeNull();
    // …but after the delay.
    now += 31_000;
    expect(await loadTexFileFont(id)).not.toBeNull();
  });

  it.skipIf(kpsewhich("ptmr8t.tfm") === null)("is reported when the source has no such file", async () => {
    setTexFontFileSource(createTexFontFileSource({ maxNamesPerRead: 256, read: async (names) => names.map(() => null) }));
    const id = texFileFontId("ptmr8t", "T1", "lmroman10-regular");
    expect(await loadTexFileFont(id)).toBeNull();
    expect(texFileFontFailure(id)).toBe("ptmr8t.tfm not found");
  });
});
