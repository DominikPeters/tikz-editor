import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { texEncodingSlotCodes } from "../packages/core/src/text/tex/fonts/tex-files/encodings.js";
import { loadTexFontFromFiles, parseEncodingVector, parsePdftexMap } from "../packages/core/src/text/tex/fonts/tex-files/resolve.js";
import { readTfm, tfmToGeneratedTexFont } from "../packages/core/src/text/tex/fonts/tex-files/tfm.js";
import { readType1, type1Glyph, type1PathToSvg } from "../packages/core/src/text/tex/fonts/tex-files/type1.js";
import { placeVirtualFontPacket, readVirtualFont } from "../packages/core/src/text/tex/fonts/tex-files/vf.js";

// The readers of a TeX installation's font files, checked here on values
// from TeX's own tools; scripts/check-tex-font-files.mjs compares whole
// fonts with tftopl, vftovp and dvisvgm. Without TeX Live's fonts these skip.
function texFile(file: string): Uint8Array | null {
  try {
    const path = execFileSync("kpsewhich", [file], { encoding: "utf8" }).trim();
    return path ? readFileSync(path) : null;
  } catch {
    return null;
  }
}

const files = { read: (file: string) => Promise.resolve(texFile(file)) };
const BP = 72.27 / 72;
const times = texFile("ptmr8t.tfm");
const timesVf = texFile("ptmr8t.vf");
const timesRaw = texFile("ptmr8r.tfm");
const charter = texFile("bchr8a.pfb");
const cmr = texFile("cmr10.pfb");

/** The absolute points of an SVG path (M, L, H, V, C, Z), in order. */
function points(path: string): [number, number][] {
  const tokens = path.match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+)/gu) ?? [];
  const result: [number, number][] = [];
  let x = 0, y = 0, command = "";
  for (let index = 0; index < tokens.length;) {
    if (/^[a-zA-Z]$/u.test(tokens[index] ?? "")) command = tokens[index++] ?? "";
    const read = () => Number(tokens[index++]);
    if (command === "Z") continue;
    if (command === "H") x = read();
    else if (command === "V") y = read();
    else if (command === "C") { read(); read(); read(); read(); x = read(); y = read(); }
    else { x = read(); y = read(); }
    result.push([x, y]);
  }
  return result;
}

describe("TeX font files", () => {
  it.skipIf(!times)("reads a TFM's dimensions, kerns and parameters as tftopl does", () => {
    const tfm = readTfm(times!);
    expect(tfm.designSize).toBe(10);
    expect(tfm.chars.get(65)).toMatchObject({ width: expect.closeTo(0.721997, 6), height: expect.closeTo(0.677991, 6) });
    expect(tfm.ligKerns.find(rule => rule.left === 65 && rule.right === 86)).toMatchObject({ kind: "kern", kern: expect.closeTo(-0.134998, 6) });
    expect(tfm.params.slice(0, 4)).toEqual([0, expect.closeTo(0.25, 6), expect.closeTo(0.15, 6), expect.closeTo(0.0599985, 6)]);
    expect(tfmToGeneratedTexFont(tfm, "ptmr8t").fontdimen.space).toBeCloseTo(0.25, 6);
  });

  it.skipIf(!timesVf || !timesRaw)("places a virtual character's glyphs as vftovp and pdfTeX do", () => {
    const vf = readVirtualFont(timesVf!);
    const raw = readTfm(timesRaw!);
    expect([...vf.fonts.values()].map(font => font.name)).toEqual(["ptmr8r"]);
    // T1's Ą: the ogonek, then the A; pdfTeX puts the ogonek's origin 4.812bp right of the A's.
    const placements = placeVirtualFontPacket(vf, vf.chars.get(0x81) ?? [], (_, code) => raw.chars.get(code)?.width ?? 0);
    expect(placements.map(placement => [placement.code, Math.round(placement.x * 10 / BP * 1000) / 1000])).toEqual([[8, 4.812], [65, 0]]);
  });

  it.skipIf(!cmr)("draws a Type 1 glyph as FreeType does, flex included", () => {
    const font = readType1(cmr!);
    const glyph = type1Glyph(font, "l");
    expect(glyph?.advance).toBe(277);
    // dvisvgm (FreeType) gives M1.763387-6.914072 … in big points.
    const [first] = points(type1PathToSvg(font, glyph?.path ?? []));
    expect(first?.[0]).toBeCloseTo(1.763387 * BP, 3);
    expect(first?.[1]).toBeCloseTo(-6.914072 * BP, 3);
  });

  it.skipIf(!charter)("composes seac accented glyphs as FreeType does", () => {
    const font = readType1(charter!);
    const ours = points(type1PathToSvg(font, type1Glyph(font, "Aacute")?.path ?? []));
    // dvisvgm's Aacute (bchr8r slot 193): the A, then the acute from M3.775841-9.295143.
    const accent = ours.find(([x, y]) => Math.abs(x - 3.775841 * BP) < 0.002 && Math.abs(y + 9.295143 * BP) < 0.002);
    expect(accent).toBeDefined();
    expect(ours[0]?.[0]).toBeCloseTo(2.82939 * BP, 2);
  });

  it("parses pdftex.map entries and encoding vectors", () => {
    const map = parsePdftexMap(`% comment
ptmro8r NimbusRomNo9L-Regu " .167 SlantFont TeXBase1Encoding ReEncodeFont " <8r.enc <utmr8a.pfb
pcrr8rn NimbusMonL-Regu " .85 ExtendFont TeXBase1Encoding ReEncodeFont " <8r.enc <ucrr8a.pfb
cmr10 CMR10 <cmr10.pfb`);
    expect(map.get("ptmro8r")).toEqual({ tfm: "ptmro8r", psName: "NimbusRomNo9L-Regu", fontFile: "utmr8a.pfb", encodingFile: "8r.enc", slant: 0.167, extend: 1 });
    expect(map.get("pcrr8rn")).toMatchObject({ extend: 0.85, slant: 0 });
    expect(map.get("cmr10")).toEqual({ tfm: "cmr10", psName: "CMR10", fontFile: "cmr10.pfb", slant: 0, extend: 1 });
    const names = parseEncodingVector(`/E [ ${Array.from({ length: 256 }, (_, slot) => slot === 65 ? "/A" : "/.notdef").join(" ")} ] def`);
    expect(names[65]).toBe("A");
  });

  it.skipIf(!times || !timesVf)("builds a T1 Times font keyed by Unicode, its accents composed", async () => {
    const font = await loadTexFontFromFiles("ptmr8t", files, await texEncodingSlotCodes("T1"));
    expect(font.font.ligKernEncoding).toBe("unicode");
    expect(font.font.chars[String(0x104)]?.width).toBeCloseTo(0.721997, 6);
    expect(font.font.chars[String(0xfb01)]).toBeDefined();
    // Ą is the A and the ogonek, drawn from the raw 8r font.
    const a = font.outline(0x41);
    const ogonek = font.outline(0x104);
    expect(a).not.toBe("");
    expect(ogonek.endsWith(a)).toBe(true);
    expect(ogonek.length).toBeGreaterThan(a.length);
  });
});
