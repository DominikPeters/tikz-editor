import { setTexFontFileSource } from "@tikz-editor/core/text/tex/fonts/tex-files/source";
import { createTexFontFileSource } from "./tex-font-files.js";
import type { EditorPlatform } from "./types.js";

type MemoryStorage = Map<string, string>;

function createFallbackPlatform(): EditorPlatform {
  const storage: MemoryStorage = new Map();
  return {
    id: "fallback-memory",
    persistence: {
      load: (key) => storage.get(key) ?? null,
      save: (key, value) => {
        storage.set(key, value);
      }
    }
  };
}

let activePlatform: EditorPlatform = createFallbackPlatform();
let platformGeneration = 0;

export function setActiveEditorPlatform(platform: EditorPlatform): void {
  if (activePlatform !== platform) {
    platformGeneration++;
    // The renderer reads fonts beyond the vendored ones through a platform
    // that reaches a TeX installation; any other leaves it without a source.
    setTexFontFileSource(platform.texFontFiles ? createTexFontFileSource(platform.texFontFiles) : null);
  }
  activePlatform = platform;
}

export function getActiveEditorPlatformGeneration(): number { return platformGeneration; }

export function getActiveEditorPlatform(): EditorPlatform {
  return activePlatform;
}
