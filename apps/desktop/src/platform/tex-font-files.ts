import type { PlatformTexFontFiles } from "@tikz-editor/app/platform/types";

/** The most names `desktop_read_tex_font_files` takes per call (MAX_NAMES_PER_CALL in Rust). */
export const MAX_TEX_FONT_FILES_PER_READ = 256;

const MISSING = 0xffffffff;

/**
 * Splits `desktop_read_tex_font_files`' answer: per name, a little-endian
 * u32 length (0xffffffff when not found) and then that many bytes. The files
 * are views into `buffer`.
 */
export function decodeTexFontFileFrames(buffer: ArrayBuffer, count: number): (Uint8Array | null)[] {
  const view = new DataView(buffer);
  const files: (Uint8Array | null)[] = [];
  let offset = 0;
  for (let index = 0; index < count; index++) {
    if (offset + 4 > buffer.byteLength) throw new Error("Truncated TeX font file response.");
    const length = view.getUint32(offset, true);
    offset += 4;
    if (length === MISSING) {
      files.push(null);
      continue;
    }
    if (offset + length > buffer.byteLength) throw new Error("Truncated TeX font file response.");
    files.push(new Uint8Array(buffer, offset, length));
    offset += length;
  }
  if (offset !== buffer.byteLength) throw new Error("Unexpected data after the TeX font files.");
  return files;
}

export function createDesktopTexFontFiles(
  read: (names: readonly string[]) => Promise<(Uint8Array | null)[]>
): PlatformTexFontFiles {
  return { read, maxNamesPerRead: MAX_TEX_FONT_FILES_PER_READ };
}

/** Reads files through kpsewhich in the desktop shell. */
export async function readTexFontFilesFromShell(names: readonly string[]): Promise<(Uint8Array | null)[]> {
  if (names.length === 0) return [];
  const { invoke } = await import("@tauri-apps/api/core");
  const response = await invoke<ArrayBuffer | Uint8Array | number[]>("desktop_read_tex_font_files", { names });
  // Raw IPC answers arrive as an ArrayBuffer; the postMessage fallback
  // delivers the same bytes as an array.
  const buffer = response instanceof ArrayBuffer
    ? response
    : (response instanceof Uint8Array ? response : Uint8Array.from(response)).slice().buffer;
  return decodeTexFontFileFrames(buffer, names.length);
}
