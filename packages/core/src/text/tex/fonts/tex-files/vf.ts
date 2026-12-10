import { TexFontFileError } from "./tfm.js";

/**
 * A virtual font (VF): for each character, the DVI commands that typeset it
 * from other fonts (vftovp.web). Font packages such as times and helvet
 * map T1 and OT1 onto raw 8r fonts this way. Dimensions are fix_words in
 * units of the virtual font's size, as in its TFM.
 */
export interface TexVirtualFont {
  readonly designSize: number;
  readonly checksum: number;
  readonly fonts: ReadonlyMap<number, TexVirtualFontReference>;
  readonly chars: ReadonlyMap<number, readonly TexVirtualFontCommand[]>;
}

export interface TexVirtualFontReference {
  readonly name: string;
  readonly checksum: number;
  /** The font's size as a multiple of the virtual font's. */
  readonly scale: number;
  readonly designSize: number;
}

export type TexVirtualFontCommand =
  | { readonly op: "set" | "put"; readonly code: number }
  | { readonly op: "setrule" | "putrule"; readonly height: number; readonly width: number }
  | { readonly op: "push" | "pop" }
  | { readonly op: "right" | "down"; readonly amount: number }
  /** w, x, y, z: move by the register, or (with `amount`) set it and move. */
  | { readonly op: "w" | "x" | "y" | "z"; readonly amount?: number }
  | { readonly op: "font"; readonly font: number }
  | { readonly op: "special"; readonly text: string };

const FIX_WORD = 2 ** 20;

export function readVirtualFont(bytes: Uint8Array): TexVirtualFont {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = 0;
  const need = (count: number) => {
    if (offset + count > bytes.byteLength) throw new TexFontFileError("VF file ends early");
  };
  const unsigned = (count: number): number => {
    need(count);
    let value = 0;
    for (let index = 0; index < count; index++) value = value * 256 + (bytes[offset + index] ?? 0);
    offset += count;
    return value;
  };
  const signed = (count: number): number => {
    const value = unsigned(count);
    const limit = 2 ** (8 * count - 1);
    return value >= limit ? value - 2 * limit : value;
  };
  const text = (count: number) => {
    need(count);
    const value = String.fromCharCode(...bytes.subarray(offset, offset + count));
    offset += count;
    return value;
  };
  if (unsigned(1) !== 247 || unsigned(1) !== 202) throw new TexFontFileError("Not a VF file");
  text(unsigned(1));
  const checksum = unsigned(4);
  const designSize = view.getInt32(offset) / FIX_WORD;
  offset += 4;

  const fonts = new Map<number, TexVirtualFontReference>();
  const chars = new Map<number, readonly TexVirtualFontCommand[]>();
  for (;;) {
    const op = unsigned(1);
    if (op >= 243 && op <= 246) {
      const font = signed(op - 242);
      const fontChecksum = unsigned(4);
      const scale = signed(4) / FIX_WORD;
      const fontDesignSize = signed(4) / FIX_WORD;
      const area = unsigned(1);
      const name = unsigned(1);
      fonts.set(font, { name: text(area + name), checksum: fontChecksum, scale, designSize: fontDesignSize });
    } else if (op === 242) {
      const length = unsigned(4);
      const code = unsigned(4);
      unsigned(4);
      chars.set(code, decodePacket(bytes.subarray(offset, offset + length)));
      offset += length;
    } else if (op < 242) {
      const code = unsigned(1);
      unsigned(3);
      chars.set(code, decodePacket(bytes.subarray(offset, offset + op)));
      offset += op;
    } else if (op === 248) {
      break;
    } else {
      throw new TexFontFileError(`Unexpected VF command ${op}`);
    }
  }
  return { designSize, checksum, fonts, chars };
}

/** The DVI commands of one character's packet (dvitype.web §104). */
function decodePacket(bytes: Uint8Array): TexVirtualFontCommand[] {
  const commands: TexVirtualFontCommand[] = [];
  let offset = 0;
  const unsigned = (count: number): number => {
    if (offset + count > bytes.byteLength) throw new TexFontFileError("VF packet ends early");
    let value = 0;
    for (let index = 0; index < count; index++) value = value * 256 + (bytes[offset + index] ?? 0);
    offset += count;
    return value;
  };
  const signed = (count: number): number => {
    const value = unsigned(count);
    const limit = 2 ** (8 * count - 1);
    return value >= limit ? value - 2 * limit : value;
  };
  const fix = (count: number) => signed(count) / FIX_WORD;
  while (offset < bytes.byteLength) {
    const op = unsigned(1);
    if (op <= 127) commands.push({ op: "set", code: op });
    else if (op <= 131) commands.push({ op: "set", code: unsigned(op - 127) });
    else if (op === 132 || op === 137) commands.push({ op: op === 132 ? "setrule" : "putrule", height: fix(4), width: fix(4) });
    else if (op <= 136) commands.push({ op: "put", code: unsigned(op - 132) });
    else if (op === 138) continue;
    else if (op === 141) commands.push({ op: "push" });
    else if (op === 142) commands.push({ op: "pop" });
    else if (op >= 143 && op <= 146) commands.push({ op: "right", amount: fix(op - 142) });
    else if (op >= 157 && op <= 160) commands.push({ op: "down", amount: fix(op - 156) });
    else if (op >= 147 && op <= 170) {
      // w0-w4 147-151, x0-x4 152-156 (horizontal); y0-y4 161-165, z0-z4 166-170 (vertical).
      const first = op <= 151 ? 147 : op <= 156 ? 152 : op <= 165 ? 161 : 166;
      const register = op <= 151 ? "w" : op <= 156 ? "x" : op <= 165 ? "y" : "z";
      const size = op - first;
      commands.push(size === 0 ? { op: register } : { op: register, amount: fix(size) });
    }
    else if (op >= 171 && op <= 234) commands.push({ op: "font", font: op - 171 });
    else if (op >= 235 && op <= 238) commands.push({ op: "font", font: signed(op - 234) });
    else if (op >= 239 && op <= 242) {
      const length = unsigned(op - 238);
      commands.push({ op: "special", text: String.fromCharCode(...bytes.subarray(offset, offset + length)) });
      offset += length;
    } else throw new TexFontFileError(`Unexpected DVI command ${op} in a VF packet`);
  }
  return commands;
}

export interface TexVirtualFontPlacement {
  readonly kind: "char" | "rule";
  readonly font: number;
  readonly code: number;
  /** Position of the glyph's reference point, in units of the virtual font's size (y down). */
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/**
 * Runs a packet: where each character and rule of the virtual character
 * goes. `widthOf` gives a font's character width in units of the virtual
 * font's size (its TFM width times the font's scale).
 */
export function placeVirtualFontPacket(
  vf: TexVirtualFont,
  commands: readonly TexVirtualFontCommand[],
  widthOf: (font: number, code: number) => number
): TexVirtualFontPlacement[] {
  const placements: TexVirtualFontPlacement[] = [];
  let font = vf.fonts.keys().next().value ?? 0;
  let state = { h: 0, v: 0, w: 0, x: 0, y: 0, z: 0 };
  const stack: (typeof state)[] = [];
  for (const command of commands) {
    switch (command.op) {
      case "set":
      case "put":
        placements.push({ kind: "char", font, code: command.code, x: state.h, y: state.v, width: 0, height: 0 });
        if (command.op === "set") state.h += widthOf(font, command.code);
        break;
      case "setrule":
      case "putrule":
        if (command.height > 0 && command.width > 0) {
          placements.push({ kind: "rule", font, code: 0, x: state.h, y: state.v, width: command.width, height: command.height });
        }
        if (command.op === "setrule") state.h += command.width;
        break;
      case "push": stack.push({ ...state }); break;
      case "pop": state = stack.pop() ?? state; break;
      case "right": state.h += command.amount; break;
      case "down": state.v += command.amount; break;
      case "w": case "x":
        if (command.amount !== undefined) state[command.op] = command.amount;
        state.h += state[command.op];
        break;
      case "y": case "z":
        if (command.amount !== undefined) state[command.op] = command.amount;
        state.v += state[command.op];
        break;
      case "font": font = command.font; break;
      case "special": break;
    }
  }
  return placements;
}
