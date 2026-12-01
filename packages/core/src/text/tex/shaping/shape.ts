import { encodeOt1Text, type Ot1EncodedChar } from "../encoding/ot1.js";
import {
  texHBoxX,
  texLength,
  type TexHBoxX,
} from "../coordinates.js";
import { roundTexPt, tfmToPt } from "../fonts/units.js";
import type {
  GeneratedTexCharMetric,
  GeneratedTexLigKern,
  ResolvedTexFont,
  ShapeTexTextOptions,
  ShapedTexTextRun,
  TexCaretStop,
  TexGlyphBox,
  TexKern,
  TexMissingCharacter,
  TexShapedItem,
} from "../fonts/types.js";

interface WorkGlyph {
  readonly code: number;
  readonly sourceStart: number;
  readonly sourceEnd: number;
  readonly components?: readonly number[];
}

type LigKernRule =
  | { readonly kind: "lig"; readonly out: number }
  | { readonly kind: "kern"; readonly width: number };

export function shapeOt1Text(
  text: string,
  font: ResolvedTexFont,
  options: ShapeTexTextOptions = {}
): ShapedTexTextRun {
  const sourceStart = options.sourceStart ?? 0;
  const encoded = typewriterVisibleSpace(encodeOt1Text(text, sourceStart, options.sourceEnd), font);
  const missingCharacters: TexMissingCharacter[] = [];
  const items = applyLigKernProgram(encoded, font, missingCharacters);
  const width = roundTexPt(texLength(items.reduce((sum, item) => sum + item.width, 0)));
  const sourceEnd = options.sourceEnd ?? sourceStart + text.length;
  const caretStops = options.includeCaretStops === false
    ? []
    : buildCaretStops(sourceStart, sourceEnd, font, items, missingCharacters);

  return {
    text,
    font,
    sourceStart,
    sourceEnd,
    width,
    items,
    caretStops: caretStops.map((stop) => stop.x),
    sourceCaretStops: caretStops,
    ...(missingCharacters.length > 0 ? { missingCharacters } : {}),
  };
}

/**
 * The OT1 typewriter layout (cmtt) has the visible space ␣ in slot 32,
 * where LaTeX's \asciispace finds it for \verb* and verbatim*: the vendored
 * cmtt faces are keyed by slot (fonts read from the TeX installation by
 * Unicode, ␣ included: tex-files/resolve.ts).
 */
function typewriterVisibleSpace(encoded: Ot1EncodedChar[], font: ResolvedTexFont): Ot1EncodedChar[] {
  if (!/TYPEWRITER/iu.test(font.data.codingScheme) || Object.hasOwn(font.data.chars, "9251") || !Object.hasOwn(font.data.chars, "32")) return encoded;
  return encoded.map(char => char.code === 0x2423 ? { ...char, code: 32 } : char);
}

function applyLigKernProgram(
  encoded: readonly Ot1EncodedChar[],
  font: ResolvedTexFont,
  missing: TexMissingCharacter[]
): TexShapedItem[] {
  const rules = buildLigKernMap(font.data.ligKerns);
  const items: TexShapedItem[] = [];
  let current: WorkGlyph | null = null;

  const emitCurrent = () => {
    if (!current) {
      return;
    }
    items.push(createGlyphBox(current, font));
    current = null;
  };

  for (const char of encoded) {
    if (font.dropMissingCharacters === true && !Object.hasOwn(font.data.chars, String(char.code))) {
      // TeX drops a character its font lacks ("Missing character: There is
      // no П in font ..."), and the main loop starts afresh after it: no
      // ligature or kern joins the characters on either side.
      missing.push({ code: char.code, sourceStart: char.sourceStart, sourceEnd: char.sourceEnd });
      emitCurrent();
      continue;
    }
    if (!current) {
      current = char;
      continue;
    }

    const rule = ligKernRule(rules, current.code, char.code, font.data.ligKernEncoding !== "unicode");
    if (rule?.kind === "lig") {
      current = {
        code: rule.out,
        sourceStart: current.sourceStart,
        sourceEnd: char.sourceEnd,
        components: [...(current.components ?? [current.code]), char.code],
      };
      continue;
    }

    emitCurrent();
    if (rule?.kind === "kern") {
      items.push({
        kind: "kern",
        sourceStart: char.sourceStart,
        sourceEnd: char.sourceStart,
        width: roundTexPt(tfmToPt(font, rule.width)),
      } satisfies TexKern);
    }
    current = char;
  }

  emitCurrent();
  return items;
}

/**
 * The kern TeX's main loop appends after a word's last character `code`
 * when the font has a boundary character (tex.web main loop, `cur_r:=bchar`):
 * the word is followed by something other than a character of the font
 * (a space, a group, math or another font). Ligatures with the boundary
 * are not applied, as the shaper keeps only plain ligatures.
 */
export function texRightBoundaryKern(font: ResolvedTexFont, code: number): number {
  const boundaryChar = font.data.boundaryChar;
  if (boundaryChar === undefined) return 0;
  const rule = ligKernRule(buildLigKernMap(font.data.ligKerns), code, boundaryChar, font.data.ligKernEncoding !== "unicode");
  return rule?.kind === "kern" ? roundTexPt(tfmToPt(font, rule.width)) : 0;
}

function createGlyphBox(glyph: WorkGlyph, font: ResolvedTexFont): TexGlyphBox {
  const metric = getCharMetric(font, glyph.code);
  return {
    kind: "glyph",
    fontId: font.id,
    code: glyph.code,
    sourceStart: glyph.sourceStart,
    sourceEnd: glyph.sourceEnd,
    width: roundTexPt(tfmToPt(font, metric.width)),
    height: roundTexPt(tfmToPt(font, metric.height)),
    depth: roundTexPt(tfmToPt(font, metric.depth)),
    italicCorrection: roundTexPt(tfmToPt(font, metric.italicCorrection)),
    components: glyph.components ?? [glyph.code],
  };
}

function getCharMetric(font: ResolvedTexFont, code: number): GeneratedTexCharMetric {
  const metric = font.data.chars[String(code)];
  if (!metric) {
    throw new Error(`Font '${font.id}' has no TFM metric for OT1 code ${code}.`);
  }
  return metric;
}

const ligKernMapCache = new WeakMap<readonly GeneratedTexLigKern[], Map<number, LigKernRule>>();

function buildLigKernMap(rules: readonly GeneratedTexLigKern[]): Map<number, LigKernRule> {
  const cached = ligKernMapCache.get(rules);
  if (cached) {
    return cached;
  }
  const map = new Map<number, LigKernRule>();
  for (const rule of rules) {
    const [, left, right, value] = rule;
    const key = ruleKey(left, right);
    if (map.has(key)) {
      continue;
    }
    map.set(
      key,
      rule[0] === "lig"
        ? { kind: "lig", out: value }
        : { kind: "kern", width: value }
    );
  }
  // Custom providers may edit their rules in place. Only immutable programs
  // can safely reuse a compiled map; generated fonts are frozen by the cache.
  if (Object.isFrozen(rules) && rules.every(Object.isFrozen)) {
    ligKernMapCache.set(rules, map);
  }
  return map;
}

function ruleKey(left: number, right: number): number {
  // Cover Unicode and Luaotfload private glyph slots without pair collisions.
  return left * 0x110000 + right;
}

function ligKernRule(
  rules: ReadonlyMap<number, LigKernRule>,
  left: number,
  right: number,
  ot1Aliases: boolean
): LigKernRule | undefined {
  return rules.get(ruleKey(
    ot1Aliases ? ot1LigKernAlias(left) : left,
    ot1Aliases ? ot1LigKernAlias(right) : right
  ));
}

function ot1LigKernAlias(code: number): number {
  // The parser exposes TeX's paired quotes as Unicode glyphs, while the
  // TFM lig/kern program addresses their OT1 slots.
  if (code === 0x201c) {
    return 92;
  }
  if (code === 0x201d) {
    return 34;
  }
  return code;
}

function buildCaretStops(
  sourceStart: number,
  sourceEnd: number,
  font: ResolvedTexFont,
  items: readonly TexShapedItem[],
  missing: readonly TexMissingCharacter[] = []
): TexCaretStop[] {
  const stops = Array.from({ length: Math.max(0, sourceEnd - sourceStart) + 1 }, (_, index) => ({
    sourceOffset: sourceStart + index,
    x: texHBoxX(0),
  }));
  let x: TexHBoxX = texHBoxX(0);
  for (const item of items) {
    if (item.kind === "kern") {
      const local = item.sourceStart - sourceStart;
      x = roundTexPt(texHBoxX(x + item.width));
      if (local >= 0 && local < stops.length) {
        updateCaretStop(stops, local, item.sourceStart, x);
      }
      continue;
    }

    const localStart = item.sourceStart - sourceStart;
    const localEnd = item.sourceEnd - sourceStart;
    if (localStart >= 0 && localStart < stops.length) {
      updateCaretStop(stops, localStart, item.sourceStart, roundTexPt(x));
    }

    const internalStops = localEnd - localStart;
    if (internalStops === 1 && item.components.length === 1) {
      // An ordinary character has a single end stop. Its component-width
      // ratio is exactly one, so avoid another metric lookup and two arrays.
      if (localEnd >= 0 && localEnd < stops.length) {
        updateCaretStop(stops, localEnd, item.sourceEnd, roundTexPt(texHBoxX(x + item.width)));
      }
    } else if (internalStops > 0) {
      const componentWidths = item.components.map((code) => tfmToPt(font, getCharMetric(font, code).width));
      const componentTotal = componentWidths.reduce((sum, width) => sum + width, 0);
      let internalX: TexHBoxX = x;
      for (let index = 1; index <= internalStops; index++) {
        const componentWidth = componentWidths[index - 1] ?? (item.width / internalStops);
        internalX = texHBoxX(internalX + (componentTotal > 0
          ? item.width * (componentWidth / componentTotal)
          : item.width / internalStops));
        const local = localStart + index;
        if (local >= 0 && local < stops.length) {
          updateCaretStop(stops, local, sourceStart + local, roundTexPt(internalX));
        }
      }
    }
    x = roundTexPt(texHBoxX(x + item.width));
  }
  // A dropped character has no width: its stops sit where it would start.
  for (const char of missing) {
    const localStart = char.sourceStart - sourceStart;
    const at = stops[localStart]?.x ?? texHBoxX(0);
    for (let local = Math.max(0, localStart + 1); local <= char.sourceEnd - sourceStart && local < stops.length; local++) {
      updateCaretStop(stops, local, sourceStart + local, at);
    }
  }
  return stops;
}

function updateCaretStop(
  stops: { sourceOffset: number; x: TexHBoxX }[],
  index: number,
  sourceOffset: number,
  x: TexHBoxX
): void {
  // These objects are private until shaping returns; update rather than
  // allocating a replacement at both ends of every glyph and kern.
  const stop = stops[index];
  if (stop) {
    stop.sourceOffset = sourceOffset;
    stop.x = x;
  } else {
    stops[index] = { sourceOffset, x };
  }
}
