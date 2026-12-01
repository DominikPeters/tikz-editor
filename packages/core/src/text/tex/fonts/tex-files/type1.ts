import { TexFontFileError } from "./tfm.js";

/**
 * A PostScript Type 1 font (.pfb or .pfa), the outlines pdfTeX embeds for
 * TFM fonts (Adobe Type 1 Font Format, 1990): its glyph programs by name,
 * decrypted, and the subroutines they call.
 */
export interface TexType1Font {
  readonly fontName: string;
  /** Glyph space to text space, usually [0.001, 0, 0, 0.001, 0, 0]. */
  readonly fontMatrix: readonly number[];
  /** The font's own encoding by code, when it has one other than StandardEncoding. */
  readonly encoding: ReadonlyMap<number, string> | "standard";
  readonly charStrings: ReadonlyMap<string, Uint8Array>;
  readonly subrs: readonly Uint8Array[];
}

/** A glyph outline in glyph space (y up): moveto, lineto, curveto (3 points), closepath. */
export type TexType1PathCommand =
  | { readonly op: "M" | "L"; readonly x: number; readonly y: number }
  | { readonly op: "C"; readonly x1: number; readonly y1: number; readonly x2: number; readonly y2: number; readonly x: number; readonly y: number }
  | { readonly op: "Z" };

export interface TexType1Glyph {
  readonly path: readonly TexType1PathCommand[];
  readonly advance: number;
}

const EEXEC_KEY = 55665;
const CHARSTRING_KEY = 4330;

function decrypt(bytes: Uint8Array, key: number, skip: number): Uint8Array {
  const out = new Uint8Array(Math.max(0, bytes.length - skip));
  let r = key;
  for (let index = 0; index < bytes.length; index++) {
    const cipher = bytes[index] ?? 0;
    const plain = cipher ^ (r >> 8);
    r = ((cipher + r) * 52845 + 22719) & 0xffff;
    if (index >= skip) out[index - skip] = plain;
  }
  return out;
}

/** The cleartext and the eexec-encrypted part, from PFB segments or a PFA. */
function splitFontProgram(bytes: Uint8Array): { clear: string; encrypted: Uint8Array } {
  if (bytes[0] === 0x80) {
    let clear = "";
    const binary: Uint8Array[] = [];
    let offset = 0;
    while (offset + 2 <= bytes.length && bytes[offset] === 0x80) {
      const type = bytes[offset + 1];
      if (type === 3) break;
      const length = new DataView(bytes.buffer, bytes.byteOffset + offset + 2, 4).getUint32(0, true);
      const segment = bytes.subarray(offset + 6, offset + 6 + length);
      if (type === 1) {
        if (binary.length > 0) break;
        clear += latin1(segment);
      } else if (type === 2) binary.push(segment);
      else throw new TexFontFileError(`Unknown PFB segment type ${type}`);
      offset += 6 + length;
    }
    const total = binary.reduce((sum, part) => sum + part.length, 0);
    const encrypted = new Uint8Array(total);
    let at = 0;
    for (const part of binary) { encrypted.set(part, at); at += part.length; }
    return { clear, encrypted };
  }
  // PFA: the encrypted part is hexadecimal after `eexec`.
  const text = latin1(bytes);
  const start = text.indexOf("eexec");
  if (start < 0) throw new TexFontFileError("Type 1 font without eexec section");
  const hex = text.slice(start + 5).replace(/cleartomark[\s\S]*$/u, "").replace(/[^0-9A-Fa-f]/gu, "").replace(/0+$/u, "");
  const encrypted = new Uint8Array(Math.floor(hex.length / 2));
  for (let index = 0; index < encrypted.length; index++) encrypted[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16);
  return { clear: text.slice(0, start + 5), encrypted };
}

function latin1(bytes: Uint8Array): string {
  let text = "";
  for (let index = 0; index < bytes.length; index += 8192) text += String.fromCharCode(...bytes.subarray(index, index + 8192));
  return text;
}

export function readType1(bytes: Uint8Array): TexType1Font {
  const { clear, encrypted } = splitFontProgram(bytes);
  const fontName = /\/FontName\s*\/(\S+)/u.exec(clear)?.[1] ?? "";
  const matrix = /\/FontMatrix\s*[[{]([^\]}]*)[\]}]/u.exec(clear)?.[1]?.trim().split(/\s+/u).map(Number);
  const fontMatrix = matrix?.length === 6 && matrix.every(Number.isFinite) ? matrix : [0.001, 0, 0, 0.001, 0, 0];
  let encoding: Map<number, string> | "standard" = "standard";
  if (!/\/Encoding\s+StandardEncoding/u.test(clear)) {
    encoding = new Map();
    for (const match of clear.matchAll(/dup\s+(\d+)\s*\/(\S+)\s+put/gu)) encoding.set(Number(match[1]), match[2] ?? ".notdef");
  }

  const privateBytes = decrypt(encrypted, EEXEC_KEY, 4);
  const text = latin1(privateBytes);
  const lenIV = Number(/\/lenIV\s+(-?\d+)/u.exec(text)?.[1] ?? 4);
  const charstring = (offset: number, length: number) => {
    const raw = privateBytes.subarray(offset, offset + length);
    return lenIV < 0 ? raw.slice() : decrypt(raw, CHARSTRING_KEY, lenIV);
  };
  // Binary data is preceded by its length and an RD token (`RD` or `-|`) and one space.
  const readBinary = (from: number): { data: Uint8Array; end: number } | null => {
    const match = /^\s*(\d+)\s+(\S+) /u.exec(text.slice(from, from + 40));
    if (!match) return null;
    const length = Number(match[1]);
    const start = from + match[0].length;
    return { data: charstring(start, length), end: start + length };
  };

  const subrs: Uint8Array[] = [];
  const subrsAt = text.indexOf("/Subrs");
  if (subrsAt >= 0) {
    const pattern = /dup\s+(\d+)/uy;
    let cursor = text.indexOf("array", subrsAt) + 5;
    for (;;) {
      const whitespace = /\s*/uy;
      whitespace.lastIndex = cursor;
      whitespace.exec(text);
      pattern.lastIndex = whitespace.lastIndex;
      const match = pattern.exec(text);
      if (!match) break;
      const binary = readBinary(pattern.lastIndex);
      if (!binary) break;
      subrs[Number(match[1])] = binary.data;
      // NP, `|` or `noaccess put`.
      const after = /\s*(?:NP|\||noaccess\s+put)/uy;
      after.lastIndex = binary.end;
      cursor = after.exec(text) ? after.lastIndex : binary.end;
    }
  }

  const charStrings = new Map<string, Uint8Array>();
  const charStringsAt = text.indexOf("/CharStrings");
  if (charStringsAt < 0) throw new TexFontFileError("Type 1 font without CharStrings");
  let cursor = text.indexOf("begin", charStringsAt) + 5;
  const name = /\s*\/([^\s/[\]{}()<>%]+)/uy;
  for (;;) {
    name.lastIndex = cursor;
    const match = name.exec(text);
    if (!match) break;
    const binary = readBinary(name.lastIndex);
    if (!binary) break;
    charStrings.set(match[1] ?? "", binary.data);
    const after = /\s*(?:ND|\|-|noaccess\s+def)/uy;
    after.lastIndex = binary.end;
    cursor = after.exec(text) ? after.lastIndex : binary.end;
  }
  return { fontName, fontMatrix, encoding, charStrings, subrs };
}

/**
 * Runs a glyph's charstring (Type 1 spec, chapter 6): its outline in glyph
 * space and its advance. Flex is drawn as its two curves and hints are
 * ignored, as FreeType (and so dvisvgm) draws them; seac places the accent
 * as FreeType does.
 */
export function type1Glyph(font: TexType1Font, glyphName: string): TexType1Glyph | null {
  const program = font.charStrings.get(glyphName);
  if (!program) return null;
  const path: TexType1PathCommand[] = [];
  let advance = 0;
  const run = (start: Uint8Array, originX: number, originY: number, depth: number): void => {
    if (depth > 2) return;
    const stack: number[] = [];
    const psStack: number[] = [];
    let x = originX;
    let y = originY;
    let open = false;
    let flex: { x: number; y: number }[] | null = null;
    let leftSideBearing = 0;
    const moveTo = (nx: number, ny: number) => {
      x = nx;
      y = ny;
      if (flex) return;
      path.push({ op: "M", x, y });
      open = true;
    };
    const lineTo = (nx: number, ny: number) => {
      x = nx;
      y = ny;
      path.push({ op: "L", x, y });
    };
    const curveTo = (x1: number, y1: number, x2: number, y2: number, x3: number, y3: number) => {
      x = x3;
      y = y3;
      path.push({ op: "C", x1, y1, x2, y2, x, y });
    };
    const execute = (code: Uint8Array, callDepth: number): boolean => {
      if (callDepth > 10) return true;
      for (let index = 0; index < code.length;) {
        const v = code[index++] ?? 0;
        if (v >= 32) {
          if (v <= 246) stack.push(v - 139);
          else if (v <= 250) stack.push((v - 247) * 256 + (code[index++] ?? 0) + 108);
          else if (v <= 254) stack.push(-(v - 251) * 256 - (code[index++] ?? 0) - 108);
          else {
            stack.push(new DataView(code.buffer, code.byteOffset + index, 4).getInt32(0));
            index += 4;
          }
          continue;
        }
        const op = v === 12 ? 1200 + (code[index++] ?? 0) : v;
        switch (op) {
          case 13: { // hsbw: sbx wx
            const [sbx = 0, wx = 0] = stack;
            leftSideBearing = sbx;
            if (depth === 0) advance = wx;
            x = originX + sbx;
            y = originY;
            break;
          }
          case 1207: { // sbw: sbx sby wx wy
            const [sbx = 0, sby = 0, wx = 0] = stack;
            leftSideBearing = sbx;
            if (depth === 0) advance = wx;
            x = originX + sbx;
            y = originY + sby;
            break;
          }
          case 21: moveTo(x + (stack[0] ?? 0), y + (stack[1] ?? 0)); if (flex) flex.push({ x, y }); break;
          case 22: moveTo(x + (stack[0] ?? 0), y); if (flex) flex.push({ x, y }); break;
          case 4: moveTo(x, y + (stack[0] ?? 0)); if (flex) flex.push({ x, y }); break;
          case 5: lineTo(x + (stack[0] ?? 0), y + (stack[1] ?? 0)); break;
          case 6: lineTo(x + (stack[0] ?? 0), y); break;
          case 7: lineTo(x, y + (stack[0] ?? 0)); break;
          case 8: { // rrcurveto
            const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0] = stack;
            curveTo(x + a, y + b, x + a + c, y + b + d, x + a + c + e, y + b + d + f);
            break;
          }
          case 30: { // vhcurveto: dy1 dx2 dy2 dx3
            const [a = 0, b = 0, c = 0, d = 0] = stack;
            curveTo(x, y + a, x + b, y + a + c, x + b + d, y + a + c);
            break;
          }
          case 31: { // hvcurveto: dx1 dx2 dy2 dy3
            const [a = 0, b = 0, c = 0, d = 0] = stack;
            curveTo(x + a, y, x + a + b, y + c, x + a + b, y + c + d);
            break;
          }
          case 9: // closepath (the current point stays where it is)
            if (open) path.push({ op: "Z" });
            open = false;
            break;
          case 10: { // callsubr
            const number = stack.pop() ?? -1;
            const subr = font.subrs[number];
            if (subr && execute(subr, callDepth + 1)) return true;
            continue;
          }
          case 11: return false; // return
          case 14: // endchar
            if (open) path.push({ op: "Z" });
            open = false;
            return true;
          case 1206: { // seac: asb adx ady bchar achar
            const [asb = 0, adx = 0, ady = 0, bchar = 0, achar = 0] = stack;
            const base = STANDARD_ENCODING[bchar];
            const accent = STANDARD_ENCODING[achar];
            const baseProgram = base ? font.charStrings.get(base) : undefined;
            const accentProgram = accent ? font.charStrings.get(accent) : undefined;
            if (baseProgram) run(baseProgram, originX, originY, depth + 1);
            if (accentProgram) run(accentProgram, originX + adx + leftSideBearing - asb, originY + ady, depth + 1);
            return true;
          }
          case 1212: { // div
            const b = stack.pop() ?? 1;
            const a = stack.pop() ?? 0;
            stack.push(a / b);
            continue;
          }
          case 1216: { // callothersubr: args… n othersubr#
            const number = stack.pop() ?? -1;
            const count = stack.pop() ?? 0;
            const args = stack.splice(Math.max(0, stack.length - count), count);
            if (number === 1) {
              flex = [];
            } else if (number === 0 && flex) {
              // Seven points: a reference point, then the two curves' control and end points.
              const points = flex;
              flex = null;
              const p = (index: number) => points[index] ?? { x, y };
              if (points.length >= 7) {
                curveTo(p(1).x, p(1).y, p(2).x, p(2).y, p(3).x, p(3).y);
                curveTo(p(4).x, p(4).y, p(5).x, p(5).y, p(6).x, p(6).y);
              }
              // `pop pop setcurrentpoint` then moves to the end point (relative to the glyph's origin).
              const end = p(6);
              psStack.push(end.y - originY, end.x - originX);
            } else if (number !== 2) {
              psStack.push(...args.reverse());
            }
            continue;
          }
          case 1217: stack.push(psStack.pop() ?? 0); continue; // pop
          case 1233: x = originX + (stack[0] ?? 0); y = originY + (stack[1] ?? 0); break; // setcurrentpoint
          default: break; // hstem, vstem, hstem3, vstem3, dotsection: hints only.
        }
        stack.length = 0;
      }
      return false;
    };
    execute(start, 0);
  };
  run(program, 0, 0, 0);
  return { path, advance };
}

function formatNumber(value: number): string {
  const rounded = Math.round(value * 1000) / 1000;
  return Object.is(rounded, -0) ? "0" : String(rounded);
}

/**
 * An outline as the glyph renderer draws it: an SVG path at `sizePt` (10pt
 * for the generated fonts), y down, in absolute coordinates to 0.001pt.
 * `transform` maps glyph space (after the font matrix, in points) first:
 * [a, b, c, d, e, f] as x' = a x + c y + e, y' = b x + d y + f.
 */
export function type1PathToSvg(
  font: TexType1Font,
  path: readonly TexType1PathCommand[],
  sizePt = 10,
  transform: readonly number[] = [1, 0, 0, 1, 0, 0]
): string {
  const [ma = 0.001, mb = 0, mc = 0, md = 0.001] = font.fontMatrix;
  const [ta = 1, tb = 0, tc = 0, td = 1, te = 0, tf = 0] = transform;
  const point = (gx: number, gy: number) => {
    const px = (ma * gx + mc * gy) * sizePt;
    const py = (mb * gx + md * gy) * sizePt;
    const x = ta * px + tc * py + te;
    const y = tb * px + td * py + tf;
    return `${formatNumber(x)} ${formatNumber(-y)}`;
  };
  return path.map(command => command.op === "Z" ? "Z"
    : command.op === "C" ? `C${point(command.x1, command.y1)} ${point(command.x2, command.y2)} ${point(command.x, command.y)}`
    : `${command.op}${point(command.x, command.y)}`).join("");
}

/** Adobe StandardEncoding by code, which seac's character codes refer to. */
const STANDARD_ENCODING: readonly (string | undefined)[] = (() => {
  const names: (string | undefined)[] = [];
  const ranges: readonly (readonly [number, string])[] = [
    [32, "space exclam quotedbl numbersign dollar percent ampersand quoteright parenleft parenright asterisk plus comma hyphen period slash zero one two three four five six seven eight nine colon semicolon less equal greater question at A B C D E F G H I J K L M N O P Q R S T U V W X Y Z bracketleft backslash bracketright asciicircum underscore quoteleft a b c d e f g h i j k l m n o p q r s t u v w x y z braceleft bar braceright asciitilde"],
    [161, "exclamdown cent sterling fraction yen florin section currency quotesingle quotedblleft guillemotleft guilsinglleft guilsinglright fi fl"],
    [177, "endash dagger daggerdbl periodcentered"],
    [182, "paragraph bullet quotesinglbase quotedblbase quotedblright guillemotright ellipsis perthousand"],
    [191, "questiondown"],
    [193, "grave acute circumflex tilde macron breve dotaccent dieresis"],
    [202, "ring cedilla"],
    [205, "hungarumlaut ogonek caron emdash"],
    [225, "AE"],
    [227, "ordfeminine"],
    [232, "Lslash Oslash OE ordmasculine"],
    [241, "ae"],
    [245, "dotlessi"],
    [248, "lslash oslash oe germandbls"],
  ];
  for (const [start, list] of ranges) list.split(" ").forEach((name, index) => { names[start + index] = name; });
  return names;
})();
