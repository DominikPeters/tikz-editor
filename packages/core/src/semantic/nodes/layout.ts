import { requireDefined } from "../../utils/invariants.js";
import type { PathOptionItem } from "../../ast/types.js";
import type { DocumentGraphicsResolver } from "../../graphics/types.js";
import type {
  NodeTextEngine,
  NodeTextColorResolver,
  NodeTextDocumentFonts,
  NodeTextLayoutKind,
  NodeTextParagraphAlignment,
  NodeTextRenderInfo
} from "../../text/types.js";
import {
  projectSimpleTexSourceByPolicy,
  simpleTexSourceHasLineBreak,
  splitSimpleTexSourceAtLineBreaks,
} from "../../text/tex/ir.js";
import {
  concatMappedText,
  createGeneratedMappedText,
  mapTransformedTextWithFallback,
  projectInputOffset,
  type TextSourceMap,
  type TextSourceRange
} from "../../text/source-map.js";
import { parseLength } from "../coords/parse-length.js";
import { DEFAULT_TEXT_FONT_SIZE } from "../style/constants.js";
import type { ResolvedStyle } from "../types.js";
import type { NodeLayout, NodeShape } from "./types.js";
import { normalizeOptionValue } from "./utils.js";
import { defaultTexTextFontProfile } from "../../text/tex/fonts/text-profile.js";
import { texLength } from "../../text/tex/coordinates.js";

const PLAIN_TEXT_SERIF_FONT_STACK = "Latin Modern Roman, CMU Serif, Times New Roman, serif";
const PLAIN_TEXT_SANS_FONT_STACK = "Latin Modern Sans, CMU Sans Serif, Helvetica, Arial, sans-serif";
const PLAIN_TEXT_MONO_FONT_STACK = "Latin Modern Mono, CMU Typewriter Text, Courier New, monospace";

let plainTextMeasureContext: CanvasRenderingContext2D | null | undefined;

type PlainTextBlockMetrics = {
  width: number;
  height: number;
  baselineY: number;
  midLineY: number;
};

export function resolveNodeLayout(
  text: string,
  options: PathOptionItem["options"] | undefined,
  style: ResolvedStyle,
  _transformScale = 1,
  textEngine: NodeTextEngine | null = null,
  textMode: "text" | "math" = "text",
  textSourceMap?: TextSourceMap,
  graphicsResolver?: DocumentGraphicsResolver,
  colorResolver?: NodeTextColorResolver,
  documentFonts?: NodeTextDocumentFonts
): NodeLayout {
  void _transformScale;
  const fontSize = style.fontSize;
  const charWidth = fontSize * 0.7;
  const lineHeight = fontSize * 1.05;
  // `node font` runs before the shape is measured; `font` runs only inside
  // its text box. Keep their units separate even when both keys are present.
  const ambientSize = style.fontContext?.fontSize ?? DEFAULT_TEXT_FONT_SIZE;
  let em = ambientSize;
  let ex = 0.430554 * ambientSize;
  const shapeFont = { fontSize: ambientSize, fontFamily: style.fontContext?.fontFamily ?? "serif",
    fontWeight: style.fontContext?.fontWeight ?? "normal", fontStyle: style.fontContext?.fontStyle ?? "normal", ...style.nodeFont };
  // The document's own fonts (EC's quad is a little less than its size).
  const documentDimensions = textEngine?.fontDimensions?.({ fontStyle: shapeFont.fontStyle, fontWeight: shapeFont.fontWeight,
    fontFamily: shapeFont.fontFamily, fontSizePt: shapeFont.fontSize, ...(documentFonts ? { documentFonts } : {}) }) ?? null;
  if (documentDimensions) {
    em = documentDimensions.quadPt;
    ex = documentDimensions.xHeightPt;
  } else if (style.nodeFont) {
    const font = { fontSize: ambientSize, fontFamily: style.fontContext?.fontFamily ?? "serif",
      fontWeight: style.fontContext?.fontWeight ?? "normal", fontStyle: style.fontContext?.fontStyle ?? "normal", ...style.nodeFont };
    const resolved = defaultTexTextFontProfile.resolveTextFont({
      family: font.fontFamily === "sans" ? "sans" : font.fontFamily === "monospace" ? "typewriter" : "roman",
      series: font.fontWeight === "bold" ? "bold" : "medium", shape: font.fontStyle === "italic" ? "italic" : "upright"
    }, texLength(font.fontSize));
    const scale = resolved.atPt;
    em = resolved.data.fontdimen.quad * scale;
    ex = resolved.data.fontdimen.xheight * scale;
  }
  const parseNodeLength = (raw: string): number | null =>
    parseLength(raw, "pt", { unitFactors: { em, ex } });

  const defaultInner = requireDefined(parseNodeLength(".3333em"), "Expected an internal layout value");
  let innerXSep = defaultInner;
  let innerYSep = defaultInner;
  let textWidth: number | null = null;
  let minWidth = requireDefined(parseNodeLength("1pt"), "Expected an internal layout value");
  let minHeight = requireDefined(parseNodeLength("1pt"), "Expected an internal layout value");
  let minSize: number | null = null;
  let textHeightOverride: number | null = null;
  let textDepthOverride: number | null = null;

  let outerSep = style.lineWidth / 2;
  let outerXSep: number | null = null;
  let outerYSep: number | null = null;
  let explicitAlign: ResolvedStyle["textAlign"] | null = null;
  let hasNoWidthHalignHeader = false;

  if (options) {
    for (const entry of options.entries) {
      if (entry.kind !== "kv") {
        continue;
      }

      if (entry.key === "inner sep") {
        const parsed = parseNodeLength(entry.valueRaw);
        if (parsed != null) {
          innerXSep = parsed;
          innerYSep = parsed;
        }
      } else if (entry.key === "inner xsep") {
        const parsed = parseNodeLength(entry.valueRaw);
        if (parsed != null) {
          innerXSep = parsed;
        }
      } else if (entry.key === "inner ysep") {
        const parsed = parseNodeLength(entry.valueRaw);
        if (parsed != null) {
          innerYSep = parsed;
        }
      } else if (entry.key === "text width") {
        const parsed = parseNodeLength(entry.valueRaw);
        if (parsed != null) {
          textWidth = Math.max(0, parsed);
        }
      } else if (entry.key === "align") {
        const parsed = parseAlignOption(entry.valueRaw);
        if (parsed != null) {
          explicitAlign = parsed;
        }
      } else if (entry.key === "node halign header") {
        hasNoWidthHalignHeader = normalizeOptionValue(entry.valueRaw).trim().length > 0;
      } else if (entry.key === "minimum width") {
        const parsed = parseNodeLength(entry.valueRaw);
        if (parsed != null) {
          minWidth = Math.max(0, parsed);
        }
      } else if (entry.key === "minimum height") {
        const parsed = parseNodeLength(entry.valueRaw);
        if (parsed != null) {
          minHeight = Math.max(0, parsed);
        }
      } else if (entry.key === "minimum size") {
        const parsed = parseNodeLength(entry.valueRaw);
        if (parsed != null) {
          minSize = Math.max(0, parsed);
        }
      } else if (entry.key === "text height") {
        const parsed = parseNodeLength(entry.valueRaw);
        if (parsed != null) {
          textHeightOverride = Math.max(0, parsed);
        }
      } else if (entry.key === "text depth") {
        const parsed = parseNodeLength(entry.valueRaw);
        if (parsed != null) {
          textDepthOverride = Math.max(0, parsed);
        }
      } else if (entry.key === "outer sep") {
        const normalized = normalizeOptionValue(entry.valueRaw).toLowerCase();
        if (normalized === "auto") {
          outerSep = style.stroke && style.stroke !== "none" ? style.lineWidth / 2 : 0;
        } else {
          const parsed = parseNodeLength(entry.valueRaw);
          if (parsed != null) {
            outerSep = parsed;
          }
        }
      } else if (entry.key === "outer xsep") {
        const parsed = parseNodeLength(entry.valueRaw);
        if (parsed != null) {
          outerXSep = parsed;
        }
      } else if (entry.key === "outer ysep") {
        const parsed = parseNodeLength(entry.valueRaw);
        if (parsed != null) {
          outerYSep = parsed;
        }
      }
    }
  }

  const noWidthHalignEnabled = (explicitAlign != null && explicitAlign !== "none") || hasNoWidthHalignHeader;
  const explicitLineBreaksActive = textWidth != null || noWidthHalignEnabled;
  const normalizedText = normalizeTextForLineBreakPolicy(text, explicitLineBreaksActive);
  const normalizedTextSourceMap = textSourceMap
    ? mapTransformedTextWithFallback(
        { text, sourceMap: textSourceMap },
        normalizedText,
        "node line-break policy normalization"
      ).sourceMap
    : undefined;

  // TikZ's `matrix of math nodes` implements math-mode cells as
  // `execute at begin node=$` / `execute at end node=$` (tikzlibrarymatrix.code.tex),
  // i.e. plain `$` toggles around the node text — so a cell that contains its own
  // `$...$` escapes back to text. Mirror that desugaring here and measure the
  // wrapped text through the native TeX engine.
  const mathModeWrap = textMode === "math" && normalizedText.trim().length > 0;
  const measureText = mathModeWrap ? `$${normalizedText}$` : normalizedText;
  const measureSourceMap = mathModeWrap
    ? wrapMathModeSourceMap(normalizedText, normalizedTextSourceMap)
    : normalizedTextSourceMap;

  let textRenderInfo: NodeTextRenderInfo = { mode: "plain" };
  let textLines = computeNodeTextLines(normalizedText, textWidth, charWidth);
  let textNaturalWidth: number;
  let textNaturalHeight: number;
  let baseLineY = -fontSize * 0.28;
  let midLineY = -fontSize * 0.065;
  const paragraphAlignment = resolveParagraphAlignment(textWidth, explicitAlign);
  const layoutKind = resolveTextLayoutKind(text, textWidth, explicitLineBreaksActive);

  const measuredText = (() => {
    try {
      return normalizedText.trim().length > 0 ? textEngine?.measure({
        text: measureText,
        textWidthPt: textWidth,
        ...(paragraphAlignment === undefined ? {} : { alignment: paragraphAlignment }),
        fontStyle: style.fontStyle,
        fontWeight: style.fontWeight,
        fontFamily: style.fontFamily,
        fontSizePt: style.fontSize,
        ...(style.fontBaselineSkip !== undefined ? { baselineSkipPt: style.fontBaselineSkip } : {}),
        ...(measureSourceMap ? { sourceMap: measureSourceMap } : {}),
        ...(graphicsResolver ? { graphicsResolver } : {}),
        ...(colorResolver ? { colorResolver } : {}),
        ...(documentFonts ? { documentFonts } : {})
      }) ?? null : null;
    } catch {
      return null;
    }
  })();

  if (measuredText) {
    // The native TeX engine owns block metrics and wrapping.
    textLines = splitNodeLines(normalizedText);
    textNaturalWidth = measuredText.width;
    textNaturalHeight = measuredText.height;
    baseLineY = measuredText.baselineY;
    // PGF's `mid` anchor is the baseline raised by .5ex, evaluated outside the
    // text box (pgfmoduleshapes.code.tex), i.e. in the ambient font (cmr10: ex = 0.430554 em).
    midLineY = measuredText.baselineY + 0.5 * ex;
    textRenderInfo = {
      mode: "tex",
      cacheKey: measuredText.cacheKey,
      ...(measuredText.renderKey && { renderKey: measuredText.renderKey }),
      paragraphId: measuredText.paragraphId,
      renderSourceText: measuredText.renderSourceText,
      layoutKind,
      ...(paragraphAlignment === undefined ? {} : { paragraphAlignment }),
      ...(measuredText.graphicsPlacements?.length
        ? { graphicsPlacements: measuredText.graphicsPlacements }
        : {})
    };
  } else {
    const plainMetrics = measurePlainTextBlock(textLines, style, charWidth, lineHeight, baseLineY, midLineY);
    textNaturalWidth = plainMetrics.width;
    textNaturalHeight = plainMetrics.height;
    baseLineY = plainMetrics.baselineY;
    midLineY = plainMetrics.midLineY;
  }

  // Empty node text (or only spaces, which TeX skips at the start of the
  // box) has no line box: height and depth 0; a `text depth` then replaces
  // the zero depth (pgfplots' empty legend entries, behaviour Z8). With
  // `text height` the natural metrics are kept (as before this rule).
  if (normalizedText.trim().length === 0 && textHeightOverride == null) {
    if (normalizedText.length === 0) textLines = [""];
    textNaturalWidth = 0;
    textNaturalHeight = 0;
    baseLineY = 0;
    // `mid` is the baseline raised by .5ex of the ambient font (pgfmoduleshapes.code.tex,
    // rectangle `\anchor{mid}`), also for an empty box (pgfplots' empty tick labels, E28 `v-glued`).
    midLineY = 0.5 * ex;
  } else if (normalizedText.length === 0) {
    // An empty text box whose \ht/\dp are set (`text height`/`text depth`,
    // e.g. the pgfplots legend matrix): `mid` is the baseline raised by .5ex
    // of the ambient font, as above, not the node font's plain metrics.
    midLineY = baseLineY + 0.5 * ex;
  }

  const resolvedMinWidth = Math.max(minWidth, minSize ?? minWidth);
  const resolvedMinHeight = Math.max(minHeight, minSize ?? minHeight);
  const measuredTextWidth = textWidth != null ? Math.max(textNaturalWidth, textWidth) : textNaturalWidth;
  // `text height` and `text depth` replace the text box's height and depth
  // independently (tikz.code.tex sets \ht and \dp of the node's text box);
  // the box stays centred on the node, so the baseline (and the glyphs) move.
  let textOffsetY = 0;
  let effectiveTextHeight = textNaturalHeight;
  if (textHeightOverride != null || textDepthOverride != null) {
    const naturalAbove = textNaturalHeight / 2 - baseLineY;
    const naturalBelow = textNaturalHeight / 2 + baseLineY;
    const above = textHeightOverride ?? naturalAbove;
    const below = textDepthOverride ?? naturalBelow;
    effectiveTextHeight = Math.max(0, above + below);
    const newBaseLineY = (below - above) / 2;
    textOffsetY = newBaseLineY + (naturalAbove - naturalBelow) / 2;
    midLineY += newBaseLineY - baseLineY;
    baseLineY = newBaseLineY;
  }
  const naturalWidth = measuredTextWidth + innerXSep * 2;
  const naturalHeight = effectiveTextHeight + innerYSep * 2;
  const visualWidth = Math.max(naturalWidth, resolvedMinWidth);
  const visualHeight = Math.max(naturalHeight, resolvedMinHeight);
  const resolvedOuterX = outerXSep ?? outerSep;
  const resolvedOuterY = outerYSep ?? outerSep;

  return {
    textLines,
    textBlockWidth: measuredTextWidth,
    textBlockHeight: textNaturalHeight,
    textRenderInfo,
    naturalWidth,
    naturalHeight,
    minimumWidth: resolvedMinWidth,
    minimumHeight: resolvedMinHeight,
    lineWidth: style.lineWidth,
    outerXSep: resolvedOuterX,
    outerYSep: resolvedOuterY,
    visualWidth,
    visualHeight,
    visualRadius: Math.max(visualWidth, visualHeight) / 2,
    anchorHalfWidth: visualWidth / 2 + resolvedOuterX,
    anchorHalfHeight: visualHeight / 2 + resolvedOuterY,
    anchorRadius: Math.max(visualWidth / 2 + resolvedOuterX, visualHeight / 2 + resolvedOuterY),
    baseLineY,
    midLineY,
    ...(textOffsetY !== 0 ? { textOffsetY } : {}),
    ...(textHeightOverride != null || textDepthOverride != null ? { textBoxHeight: effectiveTextHeight } : {})
  };
}

const MATH_MODE_DELIMITER_REASON = "math-mode node delimiter";

/**
 * Extends the node's source map across the synthetic `$` delimiters so caret
 * and hit mapping keep pointing at the user's cell text rather than shifting
 * by one for the generated dollars.
 */
function wrapMathModeSourceMap(
  text: string,
  sourceMap: TextSourceMap | undefined
): TextSourceMap | undefined {
  if (!sourceMap) {
    return undefined;
  }
  const openOwner = zeroLengthOwnerAt(sourceMap, 0);
  const closeOwner = zeroLengthOwnerAt(sourceMap, text.length);
  return concatMappedText([
    createGeneratedMappedText("$", MATH_MODE_DELIMITER_REASON, openOwner),
    { text, sourceMap },
    createGeneratedMappedText("$", MATH_MODE_DELIMITER_REASON, closeOwner)
  ]).sourceMap;
}

function zeroLengthOwnerAt(sourceMap: TextSourceMap, inputOffset: number): TextSourceRange | undefined {
  const hit = projectInputOffset(sourceMap, inputOffset);
  if (hit.kind === "source-offset") {
    return { from: hit.offset, to: hit.offset };
  }
  if (hit.kind === "source-range") {
    return { from: hit.from, to: hit.to };
  }
  return undefined;
}

function resolveTextLayoutKind(text: string, textWidth: number | null, explicitLineBreaksActive: boolean): NodeTextLayoutKind {
  if (explicitLineBreaksActive && hasExplicitLineBreakTokens(text)) {
    return "explicit-multiline";
  }
  if (textWidth != null) {
    return "wrapped";
  }
  return "single-line";
}

export function adjustNodeLayoutForShape(layout: NodeLayout, shape: NodeShape): NodeLayout {
  if (shape === "ellipse" || shape === "ellipse callout") {
    const naturalHalfWidth = layout.naturalWidth / 2;
    const naturalHalfHeight = layout.naturalHeight / 2;
    const minimumHalfWidth = layout.minimumWidth / 2;
    const minimumHalfHeight = layout.minimumHeight / 2;

    const drawHalfWidth = Math.max(naturalHalfWidth * Math.SQRT2, minimumHalfWidth);
    const drawHalfHeight = Math.max(naturalHalfHeight * Math.SQRT2, minimumHalfHeight);
    const anchorHalfWidth = drawHalfWidth + layout.outerXSep;
    const anchorHalfHeight = drawHalfHeight + layout.outerYSep;

    return {
      ...layout,
      visualWidth: drawHalfWidth * 2,
      visualHeight: drawHalfHeight * 2,
      visualRadius: Math.max(drawHalfWidth, drawHalfHeight),
      anchorHalfWidth,
      anchorHalfHeight,
      anchorRadius: Math.max(anchorHalfWidth, anchorHalfHeight)
    };
  }

  if (shape === "circle" || shape === "magnifying glass") {
    const naturalHalfWidth = layout.naturalWidth / 2;
    const naturalHalfHeight = layout.naturalHeight / 2;
    const minimumHalfWidth = layout.minimumWidth / 2;
    const minimumHalfHeight = layout.minimumHeight / 2;

    const drawRadius = Math.max(Math.hypot(naturalHalfWidth, naturalHalfHeight), minimumHalfWidth, minimumHalfHeight);
    const outerSep = Math.max(layout.outerXSep, layout.outerYSep);
    const anchorRadius = drawRadius + outerSep;

    return {
      ...layout,
      visualWidth: drawRadius * 2,
      visualHeight: drawRadius * 2,
      visualRadius: drawRadius,
      anchorHalfWidth: anchorRadius,
      anchorHalfHeight: anchorRadius,
      anchorRadius
    };
  }

  return layout;
}

function splitNodeLines(text: string): string[] {
  const parts = splitSimpleTexSourceAtLineBreaks(text);
  if (parts.length === 0) {
    return [""];
  }
  return parts;
}

function computeNodeTextLines(text: string, textWidth: number | null, charWidth: number): string[] {
  const explicitLines = splitNodeLines(text);
  if (textWidth == null || textWidth <= 0 || charWidth <= 0) {
    return explicitLines;
  }

  const maxChars = Math.max(1, Math.floor(textWidth / charWidth));
  const wrapped: string[] = [];
  for (const line of explicitLines) {
    wrapped.push(...wrapLine(line, maxChars));
  }
  return wrapped.length > 0 ? wrapped : [""];
}

function measurePlainTextBlock(
  lines: string[],
  style: ResolvedStyle,
  fallbackCharWidth: number,
  fallbackLineHeight: number,
  fallbackBaselineY: number,
  fallbackMidLineY: number
): PlainTextBlockMetrics {
  const context = getPlainTextMeasureContext();
  if (context) {
    applyPlainTextMeasureFont(context, style);
    let measuredWidth = 0;
    let measuredAscent = 0;
    let measuredDescent = 0;
    for (const line of lines) {
      const metrics = context.measureText(line);
      if (Number.isFinite(metrics.width) && metrics.width > measuredWidth) {
        measuredWidth = metrics.width;
      }
      const ascent = resolvePlainTextMetric(metrics, "fontBoundingBoxAscent", "actualBoundingBoxAscent");
      const descent = resolvePlainTextMetric(metrics, "fontBoundingBoxDescent", "actualBoundingBoxDescent");
      if (ascent != null) {
        measuredAscent = Math.max(measuredAscent, ascent);
      }
      if (descent != null) {
        measuredDescent = Math.max(measuredDescent, descent);
      }
    }
    if (measuredWidth > 0) {
      const measuredLineHeight = measuredAscent + measuredDescent;
      const lineHeight = measuredLineHeight > 0 ? measuredLineHeight : fallbackLineHeight;
      const lineGap = Math.max(style.fontSize * 1.15, lineHeight);
      const height = lineHeight + Math.max(0, lines.length - 1) * lineGap;
      const baselineY = measuredLineHeight > 0 ? (measuredDescent - measuredAscent) / 2 : fallbackBaselineY;
      const midLineY = measuredLineHeight > 0 ? 0 : fallbackMidLineY;
      return {
        width: measuredWidth,
        height,
        baselineY,
        midLineY
      };
    }
  }

  const maxLineLength = lines.reduce((max, line) => Math.max(max, line.length), 0);
  return {
    width: maxLineLength * fallbackCharWidth,
    height: lines.length * fallbackLineHeight,
    baselineY: fallbackBaselineY,
    midLineY: fallbackMidLineY
  };
}

function resolvePlainTextMetric(
  metrics: TextMetrics,
  preferredKey: "fontBoundingBoxAscent" | "fontBoundingBoxDescent",
  fallbackKey: "actualBoundingBoxAscent" | "actualBoundingBoxDescent"
): number | null {
  const preferred = metrics[preferredKey];
  if (Number.isFinite(preferred) && preferred > 0) {
    return preferred;
  }
  const fallback = metrics[fallbackKey];
  return Number.isFinite(fallback) && fallback > 0 ? fallback : null;
}

function getPlainTextMeasureContext(): CanvasRenderingContext2D | null {
  if (plainTextMeasureContext !== undefined) {
    return plainTextMeasureContext;
  }

  const userAgent = (globalThis as { navigator?: { userAgent?: string } }).navigator?.userAgent;
  if (typeof userAgent === "string" && userAgent.includes("jsdom")) {
    plainTextMeasureContext = null;
    return plainTextMeasureContext;
  }

  if (typeof document === "undefined" || typeof document.createElement !== "function") {
    return null;
  }

  const canvas = document.createElement("canvas");
  try {
    plainTextMeasureContext = typeof canvas.getContext === "function" ? canvas.getContext("2d") : null;
  } catch {
    plainTextMeasureContext = null;
  }
  return plainTextMeasureContext;
}

function applyPlainTextMeasureFont(context: CanvasRenderingContext2D, style: ResolvedStyle): void {
  const fontStyle = style.fontStyle === "italic" ? "italic " : "";
  const fontWeight = style.fontWeight === "bold" ? "bold " : "";
  const fontFamily =
    style.fontFamily === "sans"
      ? PLAIN_TEXT_SANS_FONT_STACK
      : style.fontFamily === "monospace"
        ? PLAIN_TEXT_MONO_FONT_STACK
        : PLAIN_TEXT_SERIF_FONT_STACK;
  context.font = `${fontStyle}${fontWeight}${Math.max(1, style.fontSize)}px ${fontFamily}`;
}

function resolveParagraphAlignment(
  textWidth: number | null,
  explicitAlign: ResolvedStyle["textAlign"] | null
): NodeTextParagraphAlignment | undefined {
  if (textWidth == null || textWidth <= 0) {
    if (explicitAlign == null || explicitAlign === "none") {
      return undefined;
    }
    if (explicitAlign === "right" || explicitAlign === "flush right") {
      return "ragged-left";
    }
    if (explicitAlign === "center" || explicitAlign === "flush center") {
      return "center";
    }
    return "ragged-right";
  }

  if (explicitAlign == null) {
    return "ragged-right";
  }

  if (explicitAlign === "right" || explicitAlign === "flush right") {
    return "ragged-left";
  }
  if (explicitAlign === "justify" || explicitAlign === "none") {
    return "justified";
  }
  if (explicitAlign === "left" || explicitAlign === "flush left") {
    return "ragged-right";
  }
  return "center";
}

function parseAlignOption(valueRaw: string): ResolvedStyle["textAlign"] | null {
  const normalized = normalizeOptionValue(valueRaw).toLowerCase();
  if (
    normalized === "left" ||
    normalized === "flush left" ||
    normalized === "right" ||
    normalized === "flush right" ||
    normalized === "center" ||
    normalized === "flush center" ||
    normalized === "justify" ||
    normalized === "none"
  ) {
    return normalized;
  }
  return null;
}

function hasExplicitLineBreakTokens(text: string): boolean {
  return simpleTexSourceHasLineBreak(text);
}

function normalizeTextForLineBreakPolicy(text: string, explicitLineBreaksActive: boolean): string {
  if (explicitLineBreaksActive) {
    return text;
  }
  return projectSimpleTexSourceByPolicy(text, { removeLineBreaks: true });
}

function wrapLine(line: string, maxChars: number): string[] {
  if (line.length <= maxChars) {
    return [line];
  }

  const words = line.split(/\s+/).filter((word) => word.length > 0);
  if (words.length === 0) {
    return [line];
  }

  const result: string[] = [];
  let current = "";
  for (const word of words) {
    if (current.length === 0) {
      if (word.length <= maxChars) {
        current = word;
      } else {
        result.push(...splitLongWord(word, maxChars));
      }
      continue;
    }

    const candidate = `${current} ${word}`;
    if (candidate.length <= maxChars) {
      current = candidate;
      continue;
    }

    result.push(current);
    if (word.length <= maxChars) {
      current = word;
    } else {
      const chunks = splitLongWord(word, maxChars);
      result.push(...chunks.slice(0, -1));
      current = chunks[chunks.length - 1] ?? "";
    }
  }

  if (current.length > 0) {
    result.push(current);
  }

  return result.length > 0 ? result : [line];
}

function splitLongWord(word: string, maxChars: number): string[] {
  const chunks: string[] = [];
  for (let index = 0; index < word.length; index += maxChars) {
    chunks.push(word.slice(index, index + maxChars));
  }
  return chunks.length > 0 ? chunks : [word];
}
