import { ENCODED_TEX_FONT_SLOT_CODES_LOADER } from "../data/encoded/index.generated.js";

/** The encodings whose slot-to-Unicode tables are vendored (probed from pdfLaTeX's utf8 input). */
export type TexTextEncoding = "OT1" | "T1" | "T2A";

let tables: Promise<Readonly<Record<string, readonly (readonly number[])[]>>> | undefined;

function isTables(value: unknown): value is Readonly<Record<string, readonly (readonly number[])[]>> {
  return value !== null && typeof value === "object" && !Array.isArray(value) &&
    Object.values(value).every(slots => Array.isArray(slots) && slots.length === 256 &&
      slots.every(codes => Array.isArray(codes) && codes.length > 0 && codes.every(Number.isInteger)));
}

/**
 * The code points each slot of `encoding` stands for, the first being the
 * slot's own (a private-use code for slots no character selects), so that a
 * TFM read from a TeX installation is keyed as the vendored fonts are.
 */
export async function texEncodingSlotCodes(encoding: TexTextEncoding): Promise<(slot: number) => readonly number[]> {
  tables ??= ENCODED_TEX_FONT_SLOT_CODES_LOADER().then(module => {
    const value: unknown = JSON.parse(module.default);
    if (!isTables(value)) throw new Error("Invalid encoding slot tables.");
    return value;
  });
  const table = (await tables)[encoding];
  if (!table) throw new Error(`No slot table for ${encoding}.`);
  // OT1's ¡ and ¿ are the ligatures !` and ?` (slots 60 and 62 of roman
  // faces), which utf8 input makes of U+00A1 and U+00BF.
  if (encoding === "OT1") return (slot: number) => slot === 60 ? [...table[60] ?? [], 0xa1] : slot === 62 ? [...table[62] ?? [], 0xbf] : table[slot] ?? [];
  return (slot: number) => table[slot] ?? [];
}
