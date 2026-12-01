import type { TexListLayoutProfile } from "./layout-options.js";
import { isTexFileFontId } from "./fonts/tex-file-fonts.js";
import { layoutTexTabularBox } from "./tabular/layout.js";
import { layoutTexTransformBox } from "./text-box-transform.js";
import { composeGraphicxMatrices, graphicxFactorProduct, graphicxScaled, graphicxScaleRatio, graphicxSvgMatrix, graphicxTransformGeometry, IDENTITY_GRAPHICX_MATRIX, type GraphicxBoxExtent, type GraphicxTransformSpec } from "./graphicx-geometry.js";
import { parseOptionListRaw } from "../../options/parse.js";
import { renderTexMathHListSvgBody } from "./math/render-svg.js";
import type { TexTabularLayoutProfile } from "./tabular/types.js";
import {
  defaultTexTextFontProfile,
  type TexTextFontProfile,
} from "./fonts/text-profile.js";
import type {
  DocumentGraphicsAsset,
  DocumentGraphicsResolution,
  DocumentGraphicsResolver,
} from "../../graphics/types.js";
import type { ResolvedTexFont, TexMetricProvider } from "./fonts/types.js";
import {
  defaultTexMathFontProfile,
  luaLatexDefaultMathFontProfile,
  texTextScriptMetrics,
  type TexMathFontFamily,
  type TexMathFontProfile,
} from "./math/font-profile.js";
import type {
  TexMathStyle,
  TexMathTextPart,
} from "./math/ir.js";
import type {
  TexMathChildHListLayoutItem,
  TexMathGlueLayoutItem,
  TexMathGlyphLayoutItem,
  TexMathHList,
  TexMathHListItem,
  TexMathKernLayoutItem,
  TexMathRuleLayoutItem,
} from "./math/layout.js";
import type { TexListMarkerProfile } from "./layout-options.js";
import {
  simpleTexInlineNodesToTokens,
  type SimpleTexDimensionBoxCommandName,
  type SimpleTexDisplayMathDelimiter,
  type SimpleTexFontState,
  type SimpleTexGraphicsOptions,
  type SimpleTexGraphicsSizeKey,
  type SimpleTexGraphicsViewport,
  type SimpleTexInlineNode,
  type SimpleTexParagraphSegment,
  type SimpleTexTextBoxAlignment,
  type SimpleTexTextBoxCommandName,
  type SimpleTexTokenLiteralInfo,
  type TexSpaceGlueProfile,
} from "./ir.js";
import { roundTexPt } from "./fonts/units.js";
import { texRightBoundaryKern } from "./shaping/shape.js";
/** Plain TeX and LaTeX set `\\scriptspace` to 0.5pt. */
const TEX_SCRIPT_SPACE_PT = 0.5;
import {
  offsetTexHBoxLocalX,
  texHBoxLocalX,
  texHBoxLocalY,
  texHBoxOffsetX,
  texHBoxOffsetY,
  texHBoxX,
  texHBoxY,
  texLength,
  texMuLength,
  type TexHBoxLocalX,
  type TexHBoxLocalY,
  type TexHBoxOffsetX,
  type TexHBoxOffsetY,
  type TexHBoxX,
  type TexHBoxY,
  type TexLength,
  type TexVListLocalX,
  type TexVListX,
} from "./coordinates.js";
import { texInterwordGlueForSpaceFactor } from "./space-glue.js";
import {
  resolveTexDimensionExpression,
  texDimensionContextForFont,
  type TexDimensionContext,
  type TexDimensionExpression,
} from "./dimensions.js";

const TEX_LATEX_FBOX_RULE_PT = texLength(0.4);
const TEX_LATEX_FBOX_SEP_PT = texLength(3);
// pdftex.def: a file it cannot read is drawn in draft mode with a 0 0 72 72 bounding box.
const TEX_INCLUDEGRAPHICS_MISSING_SIZE_PT = texLength(4736286 / 65536); // 72bp
const TEX_SVG_UNIT_SCALE = 100;

export interface TexLayoutTextItem {
  readonly kind: "text";
  readonly role?: "list-label";
  readonly text: string;
  readonly sourceStart: number;
  readonly sourceEnd: number;
  readonly font: ResolvedTexFont;
  readonly italicCorrectionAfter: boolean;
  readonly spaceFactorBefore: number;
  readonly spaceFactorAfter: number;
  readonly literal?: SimpleTexTokenLiteralInfo;
  /** TeX hyphenates only a word that glue precedes: not one straight after a box. */
  readonly noAutomaticHyphenation?: true;
}

export interface TexLayoutSpaceItem {
  readonly kind: "space";
  readonly role?: "list-label";
  readonly text: " ";
  readonly sourceStart: number;
  readonly sourceEnd: number;
  readonly font: ResolvedTexFont;
  readonly spaceFactor: number;
  readonly spaceGlueProfile: TexSpaceGlueProfile;
  /** Preserve interword stretch/shrink while prohibiting a break at TeX `~`. */
  readonly nonBreaking?: boolean;
  /** The glue follows a non-discardable horizontal-mode node. */
  readonly preserveAtLineStart?: boolean;
  /** A following non-discardable horizontal-mode node keeps this glue. */
  readonly preserveAtLineEnd?: boolean;
  /**
   * Kerns of the neighbouring characters against the font's space glyph,
   * which luaotfload adds to the interword glue's width (spacekern).
   */
  readonly spaceKern?: TexLength;
}

export interface TexLayoutForcedBreakItem {
  readonly kind: "forced-break";
  readonly role?: "list-label";
  readonly text: " ";
  readonly sourceStart: number;
  readonly sourceEnd: number;
  readonly font: ResolvedTexFont;
  readonly lineLeading?: string;
  readonly spaceFactor: number;
  readonly spaceGlueProfile: TexSpaceGlueProfile;
}

/**
 * Source and sizing facts for an atomic graphic inside a TeX box.
 *
 * Coordinates are local to the box baseline: `x` grows right and `y` grows
 * down. Containers may later translate these facts into paragraph, node, or
 * page coordinates without inspecting the SVG payload.
 */
export interface TexGraphicsBox {
  readonly asset: DocumentGraphicsAsset;
  readonly sourceSpan: {
    readonly start: number;
    readonly end: number;
  };
  readonly filenameSpan: {
    readonly start: number;
    readonly end: number;
  };
  readonly options: SimpleTexGraphicsOptions;
  /**
   * Command syntax maps to the box edges; offsets inside the filename map
   * monotonically across the box for source caret placement.
   */
  readonly caretPolicy: "filename-linear";
  readonly x: TexHBoxX;
  readonly y: TexHBoxY;
  readonly width: TexLength;
  readonly height: TexLength;
  readonly crop?: {
    readonly x: TexHBoxX;
    readonly y: TexHBoxY;
    readonly width: TexLength;
    readonly height: TexLength;
    readonly clip: boolean;
  };
}

export interface TexMathBox {
  readonly source: string;
  readonly content: string;
  readonly sourceKind?: "text" | "math";
  readonly sourceStart: number;
  readonly sourceEnd: number;
  readonly contentStart: number;
  readonly contentEnd: number;
  readonly width: TexLength;
  /** AMS split wraps a full-width display despite its occupied glyph width. */
  readonly fullDisplayWidth?: boolean;
  /** Occupied formula width before a separately positioned equation label. */
  readonly displayContentWidth?: TexLength;
  readonly height: TexLength;
  readonly depth: TexLength;
  readonly stretch?: TexLength;
  readonly shrink?: TexLength;
  readonly caretMap?: TexMathCaretMap;
  readonly caretStops?: readonly TexHBoxX[];
  readonly constructRanges?: readonly TexMathConstructRange[];
  readonly breakpoints?: readonly TexMathBreakpoint[];
  readonly svgBody?: string;
  readonly hlist?: TexMathHList;
  readonly fontProfile?: TexMathFontProfile;
  readonly color?: string;
  readonly rootBox?: TexMathBox;
  /** Atomic graphics retained independently of the box's SVG paint. */
  readonly graphics?: readonly TexGraphicsBox[];
}

export type TexMathCaretEntryKind =
  | "math-boundary"
  | "construct-boundary"
  | "command"
  | "group-boundary"
  | "glyph-boundary"
  | "synthetic-boundary";

export interface TexMathCaretBounds {
  readonly xStart: TexHBoxX;
  readonly xEnd: TexHBoxX;
  readonly yStart: TexHBoxY;
  readonly yEnd: TexHBoxY;
}

export interface TexMathCaretEntry {
  readonly sourceOffset: number;
  readonly x: TexHBoxX;
  readonly y: TexHBoxY;
  readonly height: TexLength;
  readonly depth: TexLength;
  readonly hitBounds: TexMathCaretBounds;
  readonly kind: TexMathCaretEntryKind;
  readonly sourceSpan?: {
    readonly start: number;
    readonly end: number;
  };
  readonly priority?: number;
  /**
   * The caret's extent at the item's font size (glyphs): 0.75 em above the
   * baseline and 0.25 em below, so a caret after a star is as tall as one
   * after a letter of the same level. y/height/depth stay ink-based for
   * hit-testing.
   */
  readonly caretExtent?: { readonly top: TexHBoxY; readonly bottom: TexHBoxY };
}

export type TexMathCaretDiagnosticCode =
  | "unsupported-math-caret-geometry"
  | "incomplete-math-caret-geometry";

export interface TexMathCaretDiagnostic {
  readonly code: TexMathCaretDiagnosticCode;
  readonly message: string;
  readonly sourceSpan: {
    readonly start: number;
    readonly end: number;
  };
}

export interface TexMathCaretMap {
  readonly sourceStart: number;
  readonly sourceEnd: number;
  readonly contentStart: number;
  readonly contentEnd: number;
  readonly entries: readonly TexMathCaretEntry[];
  readonly diagnostics?: readonly TexMathCaretDiagnostic[];
}

export interface TexMathDisplayLabel {
  readonly text: string;
  readonly sourceSpan: {
    readonly start: number;
    readonly end: number;
  };
  readonly textSourceSpan: {
    readonly start: number;
    readonly end: number;
  };
  readonly explicit?: boolean;
}

export interface TexMathConstructRange {
  readonly sourceStart: number;
  readonly sourceEnd: number;
  readonly xStart: TexHBoxX;
  readonly xEnd: TexHBoxX;
}

export interface TexMathBreakpoint {
  readonly kind: "binary" | "relation" | "penalty";
  readonly sourceOffset: number;
  readonly x: TexHBoxX;
  readonly penalty: number;
  readonly stretchBefore?: TexLength;
  readonly shrinkBefore?: TexLength;
  readonly postBreakGlue?: {
    readonly width: TexLength;
    readonly stretch: TexLength;
    readonly shrink: TexLength;
  };
}

export interface TexMathDisplayAlignmentRowBox extends TexMathBox {
  readonly rowIndex: number;
  readonly x: TexVListLocalX;
}

export interface TexMathDisplayAlignmentIntertext {
  readonly beforeRowIndex: number;
  readonly text: string;
  readonly parts: readonly TexMathTextPart[];
  readonly sourceStart: number;
  readonly sourceEnd: number;
  readonly contentStart: number;
  readonly contentEnd: number;
}

export interface TexMathDisplayAlignmentOpenedInterline {
  readonly baselineSkip: TexLength;
  readonly lineSkip: TexLength;
  readonly lineSkipLimit: TexLength;
}

export interface TexMathDisplayAlignment {
  readonly source: string;
  readonly content: string;
  readonly sourceStart: number;
  readonly sourceEnd: number;
  readonly contentStart: number;
  readonly contentEnd: number;
  readonly delimiter: SimpleTexDisplayMathDelimiter;
  readonly width: TexLength;
  readonly rows: readonly TexMathDisplayAlignmentRowBox[];
  /** Interline registers after amsmath's `\openup\jot`. */
  readonly openedInterline: TexMathDisplayAlignmentOpenedInterline;
  readonly intertexts?: readonly TexMathDisplayAlignmentIntertext[];
}

export interface TexMathBoxProvider {
  /** The math fonts the boxes use; text super/subscripts read their shifts from it. */
  readonly fontProfile?: TexMathFontProfile;
  readonly getInlineMathBox: (params: {
    readonly atPt?: TexLength;
    /** `\boldmath` in force: the bold math version. */
    readonly mathVersion?: "bold";
    readonly source: string;
    readonly content: string;
    readonly delimiter: "dollar" | "paren";
    readonly sourceStart: number;
    readonly sourceEnd: number;
    readonly contentStart: number;
    readonly contentEnd: number;
  }) => TexMathBox | null;
  readonly getDisplayMathBox?: (params: {
    readonly atPt?: TexLength;
    readonly baselineSkip?: TexLength;
    readonly source: string;
    readonly content: string;
    readonly delimiter: SimpleTexDisplayMathDelimiter;
    readonly sourceStart: number;
    readonly sourceEnd: number;
    readonly contentStart: number;
    readonly contentEnd: number;
    readonly targetWidth?: TexLength;
    readonly displayLabel?: TexMathDisplayLabel;
  }) => TexMathBox | null;
  readonly getDisplayMathAlignment?: (params: {
    readonly atPt?: TexLength;
    readonly baselineSkip?: TexLength;
    readonly source: string;
    readonly content: string;
    readonly delimiter: SimpleTexDisplayMathDelimiter;
    readonly sourceStart: number;
    readonly sourceEnd: number;
    readonly contentStart: number;
    readonly contentEnd: number;
    readonly targetWidth: TexLength;
    readonly displayLabels?: readonly (TexMathDisplayLabel | null)[];
  }) => TexMathDisplayAlignment | null;
}

export interface TexLayoutMathItem {
  readonly kind: "math";
  readonly role?: "list-label";
  readonly text: string;
  readonly content: string;
  readonly delimiter: "dollar" | "paren";
  readonly sourceStart: number;
  readonly sourceEnd: number;
  readonly contentStart: number;
  readonly contentEnd: number;
  readonly box: TexMathBox;
}

export type TexLayoutTextBoxCommandName =
  | SimpleTexTextBoxCommandName
  | SimpleTexDimensionBoxCommandName
  | "rule"
  | "includegraphics"
  | "raisebox"
  | "tabular"
  | "rotatebox" | "scalebox" | "resizebox" | "reflectbox";

export interface TexLayoutTextBoxItem {
  readonly kind: "text-box";
  readonly role?: "list-label";
  readonly command: TexLayoutTextBoxCommandName;
  readonly text: string;
  readonly content: string;
  readonly sourceStart: number;
  readonly sourceEnd: number;
  readonly contentStart: number;
  readonly contentEnd: number;
  readonly box: TexMathBox;
}

export interface TexLayoutPenaltyItem {
  readonly kind: "penalty";
  readonly role?: "list-label";
  readonly sourceStart: number;
  readonly sourceEnd: number;
  readonly penalty: number;
}

export interface TexLayoutKernItem {
  readonly kind: "kern";
  readonly role?: "list-label";
  /**
   * Glue from `\hspace` or `\quad`: the item is a line break opportunity
   * when `breakPenalty` is below 10000, and disappears at a line break.
   */
  readonly skip?: {
    readonly breakPenalty: number;
    readonly preserveAtLineStart?: boolean;
    /** Glue after a `\hspace*` rule box is kept at the end of a line. */
    readonly preserveAtLineEnd?: boolean;
    /** Removed at the end of a paragraph, like all trailing glue. */
    readonly glue: boolean;
    /** Infinite stretch of `\hfil`/`\hfill`: coefficient and order (1 fil, 2 fill, 3 filll). */
    readonly infiniteStretch?: { readonly coefficient: number; readonly order: 1 | 2 | 3 };
  };
  readonly sourceStart: number;
  readonly sourceEnd: number;
  readonly font: ResolvedTexFont;
  readonly width: TexLength;
}

export type TexLayoutInlineItem =
  | TexLayoutTextItem
  | TexLayoutSpaceItem
  | TexLayoutForcedBreakItem
  | TexLayoutMathItem
  | TexLayoutTextBoxItem
  | TexLayoutPenaltyItem
  | TexLayoutKernItem;

export interface TexLayoutGlyphItem {
  readonly kind: "glyph";
  readonly text: string;
  readonly code: number;
  readonly font: ResolvedTexFont;
}

export type TexLayoutLabelItem = TexLayoutInlineItem | TexLayoutGlyphItem;

export interface TexLayoutLabel {
  readonly items: readonly TexLayoutLabelItem[];
  readonly sourceStart: number;
  readonly sourceEnd: number;
  readonly rightEdge: TexVListX;
  readonly marker?: Readonly<{
    profile: TexListMarkerProfile;
    atPt: TexLength;
  }>;
}

const TEX_LITERAL_FONT_STATE: SimpleTexFontState = {
  family: "typewriter",
  series: "medium",
  shape: "upright",
};

// Lowers raw source text to literal typewriter items: the total-rendering
// degradation for spans the engine cannot interpret (see
// design/tex-total-rendering.md). Breaks are allowed only at spaces.
function texLiteralItemsForSource(params: {
  readonly source: string;
  readonly sourceStart: number;
  readonly literal: SimpleTexTokenLiteralInfo;
  readonly atPt: TexLength;
  readonly metricProvider: TexMetricProvider;
  readonly spaceGlueProfile: TexSpaceGlueProfile;
  readonly textFontProfile: TexTextFontProfile;
}): TexLayoutInlineItem[] {
  const font = params.textFontProfile.resolveTextFont(
    TEX_LITERAL_FONT_STATE,
    params.atPt,
    params.metricProvider
  );
  const items: TexLayoutInlineItem[] = [];
  const pattern = /([ \n]+)|([^ \n]+)/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(params.source)) !== null) {
    const segmentStart = params.sourceStart + match.index;
    const segmentEnd = segmentStart + match[0].length;
    if (match[1] !== undefined) {
      items.push({
        kind: "space",
        text: " ",
        sourceStart: segmentStart,
        sourceEnd: segmentEnd,
        font,
        spaceFactor: 1000,
        spaceGlueProfile: params.spaceGlueProfile,
      });
    } else {
      items.push({
        kind: "text",
        text: match[0],
        sourceStart: segmentStart,
        sourceEnd: segmentEnd,
        font,
        italicCorrectionAfter: false,
        spaceFactorBefore: 1000,
        spaceFactorAfter: 1000,
        literal: params.literal,
      });
    }
  }
  return items;
}

export function simpleTexInlineNodesToLayoutItems(
  nodes: readonly SimpleTexInlineNode[],
  sourceStart: number,
  sourceEnd: number,
  atPt: TexLength,
  metricProvider: TexMetricProvider,
  spaceGlueProfile: TexSpaceGlueProfile,
  mathBoxProvider?: TexMathBoxProvider,
  initialFontState?: SimpleTexFontState,
  textFontProfile: TexTextFontProfile = defaultTexTextFontProfile,
  graphicsResolver?: DocumentGraphicsResolver
): TexLayoutInlineItem[] {
  return simpleTexSegmentToLayoutItems(
    {
      text: "",
      sourceStart,
      sourceEnd,
      nodes,
      noIndent: true,
    },
    atPt,
    metricProvider,
    spaceGlueProfile,
    mathBoxProvider,
    initialFontState,
    textFontProfile,
    graphicsResolver
  );
}

function pushTexHorizontalSkip(
  items: TexLayoutInlineItem[],
  token: ReturnType<typeof simpleTexInlineNodesToTokens>[number],
  context: {
    readonly atPt: TexLength;
    readonly metricProvider: TexMetricProvider;
    readonly textFontProfile: TexTextFontProfile;
    readonly dimensionContext?: TexDimensionContext;
  }
): void {
  const font = context.textFontProfile.resolveTextFont(token.fontState, context.atPt, context.metricProvider);
  const zero = texLength(0);
  const base: TexDimensionContext = context.dimensionContext ?? { linewidth: zero, textwidth: zero, columnwidth: zero, paperwidth: zero, em: zero, ex: zero };
  const width = texLength(roundTexPt(token.skipWidth
    ? resolveTexDimensionExpression(token.skipWidth, texDimensionContextForFont(base, font))
    : 0));
  if (token.skipStar) {
    // \hspace*: \vrule width 0pt, \nobreak, glue: a box as far as breaking goes.
    const infinite = token.skipInfiniteStretch;
    const box = texRuleBox({
      source: token.text,
      sourceStart: token.sourceStart,
      sourceEnd: token.sourceEnd,
      raise: texHBoxOffsetY(0),
      width: infinite ? texLength(0) : width,
      height: texLength(0),
      invisible: true,
      metricProvider: context.metricProvider,
      textFontProfile: context.textFontProfile,
    });
    items.push({ kind: "text-box", command: "rule", text: token.text, content: "", sourceStart: token.sourceStart, sourceEnd: token.sourceEnd, contentStart: token.sourceStart, contentEnd: token.sourceEnd, box });
    if (infinite) {
      // The glue after the rule is not discardable and cannot be broken at.
      items.push({
        kind: "kern", sourceStart: token.sourceStart, sourceEnd: token.sourceEnd, font, width,
        skip: { breakPenalty: 10_000, glue: false, preserveAtLineEnd: true, infiniteStretch: infinite },
      });
    }
    return;
  }
  const previous = items.at(-1);
  const breakable = !token.skipKern && previous !== undefined &&
    previous.kind !== "space" && previous.kind !== "forced-break" && previous.kind !== "penalty" &&
    !(previous.kind === "kern" && previous.skip !== undefined);
  items.push({
    kind: "kern",
    sourceStart: token.sourceStart,
    sourceEnd: token.sourceEnd,
    font,
    width,
    skip: {
      breakPenalty: breakable ? 0 : 10_000,
      glue: !token.skipKern,
      ...(token.skipInfiniteStretch ? { infiniteStretch: token.skipInfiniteStretch } : {}),
      ...(previous === undefined ? { preserveAtLineStart: true } : {}),
    },
  });
}

function texSpaceFollowsSkipGlue(items: readonly TexLayoutInlineItem[]): boolean {
  const previous = items.at(-1);
  return previous?.kind === "kern" && previous.skip?.glue === true;
}

function texItemIsTrailingDiscardable(item: TexLayoutInlineItem | undefined, forcedBreakKept: boolean): boolean {
  return item?.kind === "space" || (item?.kind === "kern" && item.skip?.glue === true) ||
    (item?.kind === "forced-break" && !forcedBreakKept);
}

export function simpleTexSegmentToLayoutItems(
  segment: SimpleTexParagraphSegment,
  atPt: TexLength,
  metricProvider: TexMetricProvider,
  spaceGlueProfile: TexSpaceGlueProfile,
  mathBoxProvider?: TexMathBoxProvider,
  initialFontState?: SimpleTexFontState,
  textFontProfile: TexTextFontProfile = defaultTexTextFontProfile,
  graphicsResolver?: DocumentGraphicsResolver,
  dimensionContext?: TexDimensionContext,
  tabularProfile?: TexTabularLayoutProfile,
  listProfile?: TexListLayoutProfile
): TexLayoutInlineItem[] {
  const tokens = simpleTexInlineNodesToTokens(segment.nodes, initialFontState);
  const items: TexLayoutInlineItem[] = [];
  let spaceFactor = 1000;
  let hasSeenText = false;

  for (const [tokenIndex, token] of tokens.entries()) {
    if (token.kind === "space" && !hasSeenText) {
      continue;
    }

    if (token.kind === "hskip") {
      pushTexHorizontalSkip(items, token, { atPt, metricProvider, textFontProfile, ...(dimensionContext !== undefined ? { dimensionContext } : {}) });
      hasSeenText = true;
      continue;
    }

    if (token.kind === "text") {
      const font = textFontProfile.resolveTextFont(token.fontState, atPt, metricProvider);
      const italicCorrectionAfter =
        token.italicCorrectionAfter === true &&
        (token.italicCorrectionUnconditional === true || !texItalicCorrectionSuppressedByNextToken(tokens[tokenIndex + 1]));
      const spaceFactorBefore = spaceFactor;
      spaceFactor = updateSpaceFactorForText(spaceFactor, token.text, texFrenchSpacing(token.fontState, textFontProfile));
      items.push({
        kind: "text",
        text: texTokenTextForFont(token, font),
        sourceStart: token.sourceStart,
        sourceEnd: token.sourceEnd,
        font,
        italicCorrectionAfter,
        spaceFactorBefore,
        spaceFactorAfter: spaceFactor,
        ...(token.literal ? { literal: token.literal } : {}),
      });
      hasSeenText = true;
      continue;
    }

    if (token.kind === "math") {
      const box = mathBoxProvider?.getInlineMathBox({
        atPt: token.fontState.sizePt ?? atPt,
        ...(token.fontState.mathVersion !== undefined ? { mathVersion: token.fontState.mathVersion } : {}),
        source: token.text,
        content: token.content ?? "",
        delimiter: token.delimiter ?? "dollar",
        sourceStart: token.sourceStart,
        sourceEnd: token.sourceEnd,
        contentStart: token.contentStart ?? token.sourceStart,
        contentEnd: token.contentEnd ?? token.sourceEnd,
      }) ?? null;
      if (!box) {
        // Total rendering: a math span the math subsystem cannot handle is
        // contained as a literal run instead of escalating to node fallback.
        items.push(...texLiteralItemsForSource({
          source: token.text,
          sourceStart: token.sourceStart,
          literal: { reason: "math-error" },
          atPt,
          metricProvider,
          spaceGlueProfile,
          textFontProfile,
        }));
        hasSeenText = true;
        spaceFactor = 1000;
        continue;
      }
      items.push({
        kind: "math",
        text: token.text,
        content: token.content ?? "",
        delimiter: token.delimiter ?? "dollar",
        sourceStart: token.sourceStart,
        sourceEnd: token.sourceEnd,
        contentStart: token.contentStart ?? token.sourceStart,
        contentEnd: token.contentEnd ?? token.sourceEnd,
        box: token.fontState.color
          ? {
              ...box,
              color: token.fontState.color,
              ...(box.rootBox ? { rootBox: { ...box.rootBox, color: token.fontState.color } } : {}),
            }
          : box,
      });
      hasSeenText = true;
      spaceFactor = 1000;
      continue;
    }

    if (token.kind === "transform-box" && token.transformBox) {
      const box = layoutTexTransformBox({ ...(listProfile !== undefined ? { listProfile } : {}), node: token.transformBox, fontState: token.fontState, atPt, metricProvider, spaceGlueProfile, ...(mathBoxProvider !== undefined ? { mathBoxProvider: mathBoxProvider } : {}), textFontProfile, ...(graphicsResolver !== undefined ? { graphicsResolver: graphicsResolver } : {}), ...(dimensionContext !== undefined ? { dimensionContext: dimensionContext } : {}), ...(tabularProfile !== undefined ? { tabularProfile: tabularProfile } : {}) });
      items.push({ kind: "text-box", command: token.transformBox.command, text: token.text, content: token.transformBox.content, sourceStart: token.sourceStart, sourceEnd: token.sourceEnd, contentStart: token.transformBox.contentStart, contentEnd: token.transformBox.contentEnd, box });
      hasSeenText = true; spaceFactor = 1000; continue;
    }
    if (token.kind === "tabular" && token.table) {
      const box = layoutTexTabularBox({ table: token.table, source: token.text, sourceStart: token.sourceStart, sourceEnd: token.sourceEnd, fontState: token.fontState, atPt, metricProvider, spaceGlueProfile, ...(mathBoxProvider !== undefined ? { mathBoxProvider: mathBoxProvider } : {}), textFontProfile, ...(graphicsResolver !== undefined ? { graphicsResolver: graphicsResolver } : {}), ...(dimensionContext !== undefined ? { dimensionContext: dimensionContext } : {}), ...(tabularProfile !== undefined ? { tabularProfile: tabularProfile } : {}) });
      items.push({ kind: "text-box", command: "tabular", text: token.text, content: token.text, sourceStart: token.sourceStart, sourceEnd: token.sourceEnd, contentStart: token.table.contentStart, contentEnd: token.table.contentEnd, box });
      hasSeenText = true; spaceFactor = 1000; continue;
    }

    if (token.kind === "mbox") {
      const box = texMBoxFromInlineNodes({
        command: token.command ?? "mbox",
        source: token.text,
        content: token.content ?? "",
        sourceStart: token.sourceStart,
        sourceEnd: token.sourceEnd,
        contentStart: token.contentStart ?? token.sourceStart,
        contentEnd: token.contentEnd ?? token.sourceEnd,
        children: token.children ?? [],
        ...(token.boxWidth !== undefined ? { boxWidth: token.boxWidth } : {}),
        ...(token.boxAlign !== undefined ? { boxAlign: token.boxAlign } : {}),
        ...(token.backgroundColor !== undefined ? { backgroundColor: token.backgroundColor } : {}),
        ...(token.frameColor !== undefined ? { frameColor: token.frameColor } : {}),
        fontState: token.fontState,
        atPt,
        metricProvider,
        spaceGlueProfile,
        ...(mathBoxProvider !== undefined ? { mathBoxProvider: mathBoxProvider } : {}),
        textFontProfile,
        ...(graphicsResolver !== undefined ? { graphicsResolver: graphicsResolver } : {}),
        ...(dimensionContext !== undefined ? { dimensionContext: dimensionContext } : {}),
      });
      if (!box) {
        throw new Error(`Failed to lay out TeX \\${token.command ?? "mbox"} for source range ${token.sourceStart}:${token.sourceEnd}.`);
      }
      items.push({
        kind: "text-box",
        command: token.command ?? "mbox",
        text: token.text,
        content: token.content ?? "",
        sourceStart: token.sourceStart,
        sourceEnd: token.sourceEnd,
        contentStart: token.contentStart ?? token.sourceStart,
        contentEnd: token.contentEnd ?? token.sourceEnd,
        box,
      });
      hasSeenText = true;
      spaceFactor = 1000;
      continue;
    }

    if (token.kind === "rule") {
      const box = texRuleBox({
        source: token.text,
        sourceStart: token.sourceStart,
        sourceEnd: token.sourceEnd,
        raise: token.ruleRaise ?? texHBoxOffsetY(0),
        width: token.ruleWidth ?? texLength(0),
        height: token.ruleHeight ?? texLength(0),
        ...(token.ruleIsStrut ? { strutBaselineSkipPt: token.ruleStrutBaselineSkipPt ?? texLength(Number(token.fontState.sizePt ?? atPt) * 1.2) } : {}),
        metricProvider,
        textFontProfile,
      });
      items.push({
        kind: "text-box",
        command: "rule",
        text: token.text,
        content: "",
        sourceStart: token.sourceStart,
        sourceEnd: token.sourceEnd,
        contentStart: token.sourceStart,
        contentEnd: token.sourceEnd,
        box,
      });
      hasSeenText = true;
      spaceFactor = 1000;
      continue;
    }

    if (token.kind === "includegraphics") {
      const activeFont = textFontProfile.resolveTextFont(
        token.fontState,
        atPt,
        metricProvider
      );
      const box = texIncludeGraphicsBox({
        source: token.text,
        filename: token.graphicsFilename ?? "",
        sourceStart: token.sourceStart,
        sourceEnd: token.sourceEnd,
        filenameStart: token.graphicsFilenameStart ?? token.sourceStart,
        filenameEnd: token.graphicsFilenameEnd ?? token.sourceEnd,
        options: token.graphicsOptions ?? { raw: "" },
        ...(graphicsResolver !== undefined ? { graphicsResolver: graphicsResolver } : {}),
        ...(dimensionContext ? { dimensionContext: texDimensionContextForFont(dimensionContext, activeFont) } : {}),
        draftLabel: (label) => texIncludeGraphicsDraftLabel({ label, fontState: token.fontState, at: token.sourceStart, atPt, metricProvider, spaceGlueProfile, textFontProfile }),
      });
      items.push({
        kind: "text-box",
        command: "includegraphics",
        text: token.text,
        content: token.graphicsFilename ?? "",
        sourceStart: token.sourceStart,
        sourceEnd: token.sourceEnd,
        contentStart: token.graphicsFilenameStart ?? token.sourceStart,
        contentEnd: token.graphicsFilenameEnd ?? token.sourceEnd,
        box,
      });
      hasSeenText = true;
      spaceFactor = 1000;
      continue;
    }

    if (token.kind === "raisebox") {
      const surroundingSizePt = token.fontState.sizePt ?? atPt;
      const box = texRaiseBoxFromInlineNodes({
        ...(listProfile !== undefined ? { listProfile } : {}),
        ...(tabularProfile !== undefined ? { tabularProfile } : {}),
        source: token.text,
        content: token.content ?? "",
        sourceStart: token.sourceStart,
        sourceEnd: token.sourceEnd,
        contentStart: token.contentStart ?? token.sourceStart,
        contentEnd: token.contentEnd ?? token.sourceEnd,
        children: token.children ?? [],
        lift: texHBoxOffsetY(roundTexPt(
          (token.lift ?? texHBoxOffsetY(0)) +
          (token.relativeLiftEm ?? 0) * surroundingSizePt
        )),
        ...(token.boxHeight !== undefined ? { boxHeight: token.boxHeight } : {}),
        ...(token.boxDepth !== undefined ? { boxDepth: token.boxDepth } : {}),
        fontState: token.fontState,
        ...(token.childFontScale !== undefined ? { childFontScale: token.childFontScale } : {}),
        ...(token.script !== undefined ? { script: token.script } : {}),
        atPt,
        metricProvider,
        spaceGlueProfile,
        ...(mathBoxProvider !== undefined ? { mathBoxProvider: mathBoxProvider } : {}),
        textFontProfile,
        ...(graphicsResolver !== undefined ? { graphicsResolver: graphicsResolver } : {}),
        ...(dimensionContext !== undefined ? { dimensionContext: dimensionContext } : {}),
      });
      if (!box) {
        throw new Error(`Failed to lay out TeX \\raisebox for source range ${token.sourceStart}:${token.sourceEnd}.`);
      }
      items.push({
        kind: "text-box",
        command: "raisebox",
        text: token.text,
        content: token.content ?? "",
        sourceStart: token.sourceStart,
        sourceEnd: token.sourceEnd,
        contentStart: token.contentStart ?? token.sourceStart,
        contentEnd: token.contentEnd ?? token.sourceEnd,
        box,
      });
      hasSeenText = true;
      spaceFactor = 1000;
      continue;
    }

    if (token.kind === "dimension-box") {
      const command = token.dimensionCommand ?? "phantom";
      const box = texDimensionBoxFromInlineNodes({
        command,
        source: token.text,
        content: token.content ?? "",
        sourceStart: token.sourceStart,
        sourceEnd: token.sourceEnd,
        contentStart: token.contentStart ?? token.sourceStart,
        contentEnd: token.contentEnd ?? token.sourceEnd,
        children: token.children ?? [],
        fontState: token.fontState,
        atPt,
        metricProvider,
        spaceGlueProfile,
        ...(mathBoxProvider !== undefined ? { mathBoxProvider: mathBoxProvider } : {}),
        textFontProfile,
        ...(graphicsResolver !== undefined ? { graphicsResolver: graphicsResolver } : {}),
        ...(dimensionContext !== undefined ? { dimensionContext: dimensionContext } : {}),
      });
      if (!box) {
        throw new Error(`Failed to lay out TeX \\${command} for source range ${token.sourceStart}:${token.sourceEnd}.`);
      }
      items.push({
        kind: "text-box",
        command,
        text: token.text,
        content: token.content ?? "",
        sourceStart: token.sourceStart,
        sourceEnd: token.sourceEnd,
        contentStart: token.contentStart ?? token.sourceStart,
        contentEnd: token.contentEnd ?? token.sourceEnd,
        box,
      });
      hasSeenText = true;
      spaceFactor = 1000;
      continue;
    }

    if (token.kind === "penalty") {
      items.push({
        kind: "penalty",
        sourceStart: token.sourceStart,
        sourceEnd: token.sourceEnd,
        penalty: token.penalty ?? 0,
      });
      continue;
    }

    if (token.kind === "forced-break") {
      const font = textFontProfile.resolveTextFont(token.fontState, atPt, metricProvider);
      items.push({
        kind: "forced-break",
        text: " ",
        sourceStart: token.sourceStart,
        sourceEnd: token.sourceEnd,
        font,
        ...(token.lineLeading !== undefined ? { lineLeading: texLineLeadingInFont(token.lineLeading, font) } : {}),
        spaceFactor,
        spaceGlueProfile,
      });
      continue;
    }

    const font = textFontProfile.resolveTextFont(token.fontState, atPt, metricProvider);
    if (token.nonBreaking || texSpaceFollowsSkipGlue(items)) {
      items.push({
        kind: "space",
        text: " ",
        sourceStart: token.sourceStart,
        sourceEnd: token.sourceEnd,
        font,
        spaceFactor: token.controlSpace ? 1000 : spaceFactor,
        spaceGlueProfile,
        nonBreaking: true,
      });
      continue;
    }
    items.push({
      kind: "space",
      text: " ",
      sourceStart: token.sourceStart,
      sourceEnd: token.sourceEnd,
      font,
      spaceFactor: token.controlSpace ? 1000 : spaceFactor,
      spaceGlueProfile,
    });
  }

  while (texItemIsTrailingDiscardable(items.at(-1), segment.forcedBreakAfter !== undefined)) {
    items.pop();
  }
  return insertTextBoundaryKerns(items, metricProvider);
}

function texMBoxFromInlineNodes(params: {
  readonly command: SimpleTexTextBoxCommandName;
  readonly source: string;
  readonly content: string;
  readonly sourceStart: number;
  readonly sourceEnd: number;
  readonly contentStart: number;
  readonly contentEnd: number;
  readonly children: readonly SimpleTexInlineNode[];
  readonly boxWidth?: TexLength;
  readonly boxAlign?: SimpleTexTextBoxAlignment;
  readonly backgroundColor?: string;
  readonly frameColor?: string;
  readonly fontState: SimpleTexFontState;
  readonly atPt: TexLength;
  readonly metricProvider: TexMetricProvider;
  readonly spaceGlueProfile: TexSpaceGlueProfile;
  readonly mathBoxProvider?: TexMathBoxProvider;
  readonly textFontProfile: TexTextFontProfile;
  readonly graphicsResolver?: DocumentGraphicsResolver;
  readonly dimensionContext?: TexDimensionContext;
}): TexMathBox | null {
  const innerItems = simpleTexInlineTokensToLayoutItems({
    tokens: simpleTexInlineNodesToTokens(params.children, params.fontState),
    atPt: params.atPt,
    metricProvider: params.metricProvider,
    spaceGlueProfile: params.spaceGlueProfile,
    ...(params.mathBoxProvider !== undefined ? { mathBoxProvider: params.mathBoxProvider } : {}),
    textFontProfile: params.textFontProfile,
    ...(params.graphicsResolver !== undefined ? { graphicsResolver: params.graphicsResolver } : {}),
    ...(params.dimensionContext !== undefined ? { dimensionContext: params.dimensionContext } : {}),
    trimEdges: false,
  });
  const hlist = texMBoxHListFromLayoutItems({
    items: innerItems,
    sourceSpan: {
      start: params.sourceStart,
      end: params.sourceEnd,
    },
    metricProvider: params.metricProvider,
  });
  if (!hlist) {
    return null;
  }
  const boxedHList = params.command === "fbox" || params.command === "framebox" ||
      params.command === "colorbox" || params.command === "fcolorbox"
    ? texFrameMBoxHList(hlist, {
        sourceSpan: {
          start: params.sourceStart,
          end: params.sourceEnd,
        },
        contentSourceSpan: {
          start: params.contentStart,
          end: params.contentEnd,
        },
        ...(params.command === "framebox" ? { boxWidth: params.boxWidth } : {}),
        ...(params.boxAlign !== undefined ? { boxAlign: params.boxAlign } : {}),
        frame: params.command !== "colorbox",
        ...(params.backgroundColor !== undefined ? { backgroundColor: params.backgroundColor } : {}),
        ...(params.frameColor !== undefined ? { frameColor: params.frameColor } : {}),
      })
    : params.command === "underline"
      ? texUnderlineMBoxHList(hlist, {
          start: params.sourceStart,
          end: params.sourceEnd,
        })
      : texReboxMBoxHList(hlist, {
        ...(params.boxWidth !== undefined ? { boxWidth: params.boxWidth } : {}),
        ...(params.boxAlign !== undefined ? { boxAlign: params.boxAlign } : {}),
      });
  return {
    source: params.source,
    content: params.content,
    sourceKind: "text",
    sourceStart: params.sourceStart,
    sourceEnd: params.sourceEnd,
    contentStart: params.contentStart,
    contentEnd: params.contentEnd,
    width: boxedHList.width,
    height: boxedHList.height,
    depth: boxedHList.depth,
    caretStops: texMBoxCaretStops(
      params.sourceStart,
      params.sourceEnd,
      params.contentStart,
      params.contentEnd,
      boxedHList.width
    ),
    constructRanges: [{
      sourceStart: params.sourceStart,
      sourceEnd: params.sourceEnd,
      xStart: texHBoxX(0),
      xEnd: texHBoxX(boxedHList.width),
    }],
    hlist: boxedHList,
    fontProfile: texMBoxFontProfile(params.metricProvider, params.textFontProfile),
  };
}

function texUnderlineMBoxHList(
  body: TexMathHList,
  sourceSpan: { readonly start: number; readonly end: number }
): TexMathHList {
  const thickness = TEX_LATEX_FBOX_RULE_PT;
  const gap = texLength(roundTexPt(thickness * 1.5));
  const depth = texLength(roundTexPt(body.depth + gap + thickness));
  return {
    ...body,
    depth,
    sourceSpan,
    items: [
      ...body.items,
      {
        kind: "rule",
        role: "underline-rule",
        x: texHBoxLocalX(0),
        y: texHBoxLocalY(roundTexPt(body.depth + gap)),
        width: body.width,
        height: thickness,
        sourceSpan,
      },
    ],
  };
}

export function texFrameMBoxHList(
  body: TexMathHList,
  params: {
    readonly sourceSpan: { readonly start: number; readonly end: number };
    readonly contentSourceSpan: { readonly start: number; readonly end: number };
    readonly boxWidth?: TexLength;
    readonly boxAlign?: SimpleTexTextBoxAlignment;
    readonly frame?: boolean;
    readonly backgroundColor?: string;
    readonly frameColor?: string;
  }
): TexMathHList {
  const rule = params.frame === false ? texLength(0) : TEX_LATEX_FBOX_RULE_PT;
  const sep = TEX_LATEX_FBOX_SEP_PT;
  const hasExplicitWidth = params.boxWidth !== undefined && Number.isFinite(params.boxWidth);
  const framedBody = hasExplicitWidth
    ? texReboxMBoxHList(body, {
        boxWidth: texLength(roundTexPt((params.boxWidth ?? texLength(0)) - 2 * sep)),
        boxAlign: params.boxAlign ?? "center",
      })
    : body;
  const width = hasExplicitWidth
    ? texLength(roundTexPt(params.boxWidth ?? texLength(0)))
    : texLength(roundTexPt(framedBody.width + 2 * (rule + sep)));
  const bodyX = texHBoxLocalX(hasExplicitWidth ? sep : roundTexPt(rule + sep));
  const height = texLength(roundTexPt(framedBody.height + sep + rule));
  const depth = texLength(roundTexPt(framedBody.depth + sep + rule));
  const sideHeight = texLength(roundTexPt(height + depth));
  const kernItem = (x: TexHBoxLocalX, width: TexLength): TexMathKernLayoutItem => ({
    kind: "kern",
    x: roundTexPt(x),
    width: roundTexPt(width),
    reason: "text-kern",
    sourceSpan: params.sourceSpan,
  });
  const liftedKernItem = (
    x: TexHBoxLocalX,
    y: TexHBoxLocalY,
    width: TexLength
  ): TexMathChildHListLayoutItem => ({
    kind: "hlist",
    role: "boxed-kern",
    x: roundTexPt(x),
    y: roundTexPt(y),
    width: roundTexPt(width),
    height: texLength(0),
    depth: texLength(0),
    sourceSpan: params.sourceSpan,
    items: [kernItem(texHBoxLocalX(0), width)],
  });
  const frameRules: TexMathRuleLayoutItem[] = rule > 0 ? [
    {
      kind: "rule",
      role: "boxed-rule",
      x: texHBoxLocalX(0),
      y: texHBoxLocalY(0 - height),
      width,
      height: rule,
      ...(params.frameColor !== undefined ? { color: params.frameColor } : {}),
      sourceSpan: params.sourceSpan,
    },
    {
      kind: "rule",
      role: "boxed-rule",
      x: texHBoxLocalX(0),
      y: texHBoxLocalY(0 - height),
      width: rule,
      height: sideHeight,
      ...(params.frameColor !== undefined ? { color: params.frameColor } : {}),
      sourceSpan: params.sourceSpan,
    },
    {
      kind: "rule",
      role: "boxed-rule",
      x: texHBoxLocalX(roundTexPt(width - rule)),
      y: texHBoxLocalY(0 - height),
      width: rule,
      height: sideHeight,
      ...(params.frameColor !== undefined ? { color: params.frameColor } : {}),
      sourceSpan: params.sourceSpan,
    },
    {
      kind: "rule",
      role: "boxed-rule",
      x: texHBoxLocalX(0),
      y: texHBoxLocalY(roundTexPt(framedBody.depth + sep)),
      width,
      height: rule,
      ...(params.frameColor !== undefined ? { color: params.frameColor } : {}),
      sourceSpan: params.sourceSpan,
    },
  ] : [];
  const backgroundRule: TexMathRuleLayoutItem | null = params.backgroundColor
    ? {
        kind: "rule",
        role: "colorbox-background",
        x: texHBoxLocalX(0),
        y: texHBoxLocalY(0 - height),
        width,
        height: sideHeight,
        color: params.backgroundColor,
        sourceSpan: params.sourceSpan,
      }
    : null;
  const bodyChild: TexMathChildHListLayoutItem = {
    kind: "hlist",
    role: "boxed-body",
    x: bodyX,
    y: texHBoxLocalY(0),
    width: framedBody.width,
    height: framedBody.height,
    depth: framedBody.depth,
    sourceSpan: params.contentSourceSpan,
    items: framedBody.items,
  };
  const contentItems: TexMathHListItem[] = hasExplicitWidth
    ? [
        liftedKernItem(texHBoxLocalX(rule), texHBoxLocalY(sep), texLength(0 - rule)),
        kernItem(texHBoxLocalX(0), sep),
        bodyChild,
        kernItem(texHBoxLocalX(roundTexPt(sep + framedBody.width)), sep),
        liftedKernItem(texHBoxLocalX(width), texHBoxLocalY(sep), texLength(0 - rule)),
      ]
    : [
        kernItem(texHBoxLocalX(rule), sep),
        bodyChild,
        kernItem(texHBoxLocalX(roundTexPt(rule + sep + framedBody.width)), sep),
      ];
  return {
    kind: "math-hlist",
    style: "text",
    width,
    height,
    depth,
    sourceSpan: params.sourceSpan,
    items: [
      ...(backgroundRule ? [backgroundRule] : []),
      ...frameRules.slice(0, 2),
      ...contentItems,
      ...frameRules.slice(2),
    ],
  };
}

function texRuleBox(params: {
  readonly source: string;
  readonly sourceStart: number;
  readonly sourceEnd: number;
  readonly raise: TexHBoxOffsetY;
  readonly width: TexLength;
  readonly height: TexLength;
  readonly strutBaselineSkipPt?: TexLength;
  /** An empty box: `\hspace*` is a zero-height rule that paints nothing. */
  readonly invisible?: true;
  readonly metricProvider: TexMetricProvider;
  readonly textFontProfile: TexTextFontProfile;
}): TexMathBox {
  const sourceSpan = { start: params.sourceStart, end: params.sourceEnd };
  const width = roundTexPt(params.width);
  // TeX scans the decimal .7/.3 factors as 16-bit fractions and truncates
  // their product when rebuilding \strutbox after selecting a font size.
  const strutPart = (factor: number) => Math.trunc(Math.round(Number(params.strutBaselineSkipPt) * 65536) * Math.round(factor * 65536) / 65536) / 65536;
  const strutHeight = params.strutBaselineSkipPt === undefined ? undefined : strutPart(.7);
  const strutDepth = params.strutBaselineSkipPt === undefined ? undefined : strutPart(.3);
  const ruleHeight = strutHeight === undefined ? roundTexPt(params.height) : strutHeight + (strutDepth ?? 0);
  const raise = strutDepth === undefined ? params.raise : 0 - strutDepth;
  const raisedHeight = ruleHeight + raise;
  const height = texLength(roundTexPt(Math.max(0, raisedHeight)));
  const depth = texLength(roundTexPt(Math.max(0, 0 - raise)));
  const rule = {
    kind: "rule",
    role: "literal-rule",
    x: texHBoxLocalX(0),
    y: texHBoxLocalY(roundTexPt(0 - raisedHeight)),
    width,
    height: texLength(ruleHeight),
    sourceSpan,
  } satisfies TexMathRuleLayoutItem;
  const hlist: TexMathHList = {
    kind: "math-hlist",
    style: "text",
    width,
    height,
    depth,
    sourceSpan,
    items: params.strutBaselineSkipPt === undefined && !params.invisible ? [rule] : [],
  };
  return {
    source: params.source,
    content: "",
    sourceKind: "text",
    sourceStart: params.sourceStart,
    sourceEnd: params.sourceEnd,
    contentStart: params.sourceStart,
    contentEnd: params.sourceEnd,
    width,
    height,
    depth,
    caretStops: texMBoxCaretStops(
      params.sourceStart,
      params.sourceEnd,
      params.sourceStart,
      params.sourceEnd,
      width
    ),
    constructRanges: [{
      sourceStart: params.sourceStart,
      sourceEnd: params.sourceEnd,
      xStart: texHBoxX(0),
      xEnd: texHBoxX(width),
    }],
    hlist,
    fontProfile: texMBoxFontProfile(params.metricProvider, params.textFontProfile),
  };
}

function texIncludeGraphicsBox(params: {
  readonly source: string;
  readonly filename: string;
  readonly sourceStart: number;
  readonly sourceEnd: number;
  readonly filenameStart: number;
  readonly filenameEnd: number;
  readonly options: SimpleTexGraphicsOptions;
  readonly graphicsResolver?: DocumentGraphicsResolver;
  readonly dimensionContext?: TexDimensionContext;
  /** Typesets a draft box's ` \ttfamily <file>` label in the surrounding font. */
  readonly draftLabel?: (label: string) => TexIncludeGraphicsDraftLabel | null;
}): TexMathBox {
  const resolution = params.graphicsResolver?.resolve({
    filename: params.filename,
    options: params.options,
    source: params.source,
    sourceStart: params.sourceStart,
    sourceEnd: params.sourceEnd,
  }) ?? { status: "missing" as const };
  const assetNatural = resolution.status === "resolved" &&
    Number.isFinite(resolution.naturalWidthPt) &&
    Number.isFinite(resolution.naturalHeightPt) &&
    resolution.naturalWidthPt > 0 &&
    resolution.naturalHeightPt > 0
      ? {
          width: texLength(resolution.naturalWidthPt),
          height: texLength(resolution.naturalHeightPt),
        }
      : null;
  const fileBox = assetNatural ?? { width: TEX_INCLUDEGRAPHICS_MISSING_SIZE_PT, height: TEX_INCLUDEGRAPHICS_MISSING_SIZE_PT };
  const cropRect = texIncludeGraphicsCropRect(params.options, fileBox);
  const natural = { width: cropRect?.width ?? fileBox.width, height: cropRect?.height ?? fileBox.height };
  const program = texIncludeGraphicsProgram(params.options, natural, params.dimensionContext);
  const size = program.inner;
  const sourceSpan = { start: params.sourceStart, end: params.sourceEnd };
  const placeholderReason = resolution.status === "resolved"
    ? "Could not determine image dimensions."
    : resolution.status === "unsupported" ? resolution.reason : undefined;
  const svgBody = resolution.status === "resolved" && assetNatural && params.options.draft !== true
    ? renderTexIncludeGraphicsImageSvgBody({
        sourceSpan,
        filename: params.filename,
        width: size.width,
        height: size.height,
        ...(program.paintHeight !== undefined && !cropRect ? { paintHeight: program.paintHeight } : {}),
        naturalWidth: assetNatural.width,
        naturalHeight: assetNatural.height,
        cropRect,
        clip: params.options.clip === true,
        mimeType: resolution.mimeType,
        dataBase64: resolution.dataBase64,
      })
    : renderTexIncludeGraphicsPlaceholderSvgBody({
        sourceSpan,
        filename: params.filename,
        width: size.width,
        height: size.height,
        status: resolution.status === "resolved" && assetNatural ? "draft" : resolution.status === "resolved" ? "unsupported" : resolution.status,
        ...(placeholderReason !== undefined && !(resolution.status === "resolved" && assetNatural) ? { reason: placeholderReason } : {}),
        label: texIncludeGraphicsSafeDraftLabel(params.draftLabel, texIncludeGraphicsDraftFilename(params.filename, resolution.status === "resolved" ? resolution.resolvedPath : undefined)),
      });
  let extent: GraphicxBoxExtent = { width: size.width, height: size.height, depth: 0 };
  let matrix = IDENTITY_GRAPHICX_MATRIX;
  for (const transform of program.transforms) {
    const geometry = graphicxTransformGeometry(transform, extent, (raw) => Number.parseFloat(raw));
    matrix = composeGraphicxMatrices(geometry.matrix, matrix);
    extent = geometry;
  }
  const transformedSvgBody = program.transforms.length
    ? `<g data-tex-includegraphics-transform="true" transform="matrix(${graphicxSvgMatrix(matrix, TEX_SVG_UNIT_SCALE)})">${svgBody}</g>`
    : svgBody;
  const width = roundTexPt(texLength(extent.width));
  const height = roundTexPt(texLength(extent.height));
  const depth = roundTexPt(texLength(extent.depth));
  const asset = texIncludeGraphicsLayoutAsset(
    params.filename,
    resolution,
    assetNatural !== null
  );
  return {
    source: params.source,
    content: params.filename,
    sourceKind: "text",
    sourceStart: params.sourceStart,
    sourceEnd: params.sourceEnd,
    contentStart: params.filenameStart,
    contentEnd: params.filenameEnd,
    width,
    height,
    depth,
    caretStops: texMBoxCaretStops(
      params.sourceStart,
      params.sourceEnd,
      params.filenameStart,
      params.filenameEnd,
      width
    ),
    constructRanges: [{
      sourceStart: params.sourceStart,
      sourceEnd: params.sourceEnd,
      xStart: texHBoxX(0),
      xEnd: texHBoxX(width),
    }],
    svgBody: transformedSvgBody,
    graphics: [{
      asset,
      sourceSpan,
      filenameSpan: {
        start: params.filenameStart,
        end: params.filenameEnd,
      },
      options: params.options,
      caretPolicy: "filename-linear",
      x: texHBoxX(0),
      y: texHBoxY(0 - height),
      width,
      height: texLength(height + depth),
      ...(cropRect
        ? {
            crop: {
              ...cropRect,
              clip: params.options.clip === true,
            },
          }
        : {}),
    }],
  };
}

function texIncludeGraphicsLayoutAsset(
  filename: string,
  resolution: DocumentGraphicsResolution,
  hasNaturalSize: boolean
): DocumentGraphicsAsset {
  if (resolution.status === "resolved" && hasNaturalSize) {
    return {
      filename,
      status: "resolved",
      mimeType: resolution.mimeType,
      naturalWidthPt: resolution.naturalWidthPt,
      naturalHeightPt: resolution.naturalHeightPt,
      revision: resolution.revision,
    };
  }
  if (resolution.status === "resolved") {
    return {
      filename,
      status: "unsupported",
      reason: "Could not determine image dimensions.",
      revision: resolution.revision,
    };
  }
  if (resolution.status === "missing") {
    return {
      filename,
      status: "missing",
      ...(resolution.revision ? { revision: resolution.revision } : {}),
    };
  }
  return {
    filename,
    status: "unsupported",
    ...(resolution.reason ? { reason: resolution.reason } : {}),
    ...(resolution.revision ? { revision: resolution.revision } : {}),
  };
}

/**
 * graphicx's key program (graphicx.sty \Gin@ii, \Gin@esetsize): size keys
 * read before any angle set the image's own requested size; an angle, or a
 * scale after the first transform, wraps the result in \rotatebox or
 * \scalebox, and size keys read after it become a final \resizebox.
 */
function texIncludeGraphicsProgram(
  options: SimpleTexGraphicsOptions,
  natural: { readonly width: TexLength; readonly height: TexLength },
  dimensionContext?: TexDimensionContext
): { readonly inner: { readonly width: TexLength; readonly height: TexLength }; readonly transforms: readonly GraphicxTransformSpec[]; readonly paintHeight?: number } {
  const keys: readonly SimpleTexGraphicsSizeKey[] = options.sizeKeys ?? [
    ...(options.scale !== undefined ? [{ key: "scale" as const, value: options.scale }] : []),
    ...(options.width ? [{ key: "width" as const, value: options.width }] : []),
    ...(options.height ? [{ key: "height" as const, value: options.height }] : []),
  ];
  const length = (value: TexDimensionExpression | null): number | null => {
    if (value === null) return null;
    const resolved = dimensionContext ? resolveTexDimensionExpression(value, dimensionContext) : value.kind === "absolute" ? value.value : null;
    return resolved !== null && Number.isFinite(resolved) && resolved > 0 ? graphicxScaled(resolved) : null;
  };
  const iso = options.keepAspectRatio === true;
  // \Gin@eresize is expanded when the resize runs: any totalheight key counts.
  const totalHeight = keys.some((entry) => entry.key === "totalheight");
  const rotationOptions = options.origin !== undefined ? parseOptionListRaw(`[origin=${options.origin}]`) : undefined;
  let requested = (): { width: TexLength; height: TexLength } => natural;
  let paintHeight: number | undefined;
  let transformed = false;
  let width: number | null = null;
  let height: number | null = null;
  const transforms: GraphicxTransformSpec[] = [];
  const setSize = () => {
    const w = width; const h = height;
    width = null; height = null;
    if (w === null && h === null) return;
    if (transformed) {
      transforms.push({ kind: "resize", width: w === null ? "!" : `${w}pt`, height: h === null ? "!" : `${h}pt`, totalHeight, keepAspectRatio: iso });
    } else if (w !== null && h !== null) {
      requested = () => {
        let x = graphicxScaleRatio(w, natural.width);
        let y = graphicxScaleRatio(h, natural.height);
        if (iso) { if (y > x) y = x; else x = y; }
        return { width: graphicxFactorProduct(natural.width, x), height: graphicxFactorProduct(natural.height, y) };
      };
    } else if (w !== null) {
      requested = () => ({ width: texLength(w), height: graphicxFactorProduct(natural.height, graphicxScaleRatio(w, natural.width)) });
    } else if (h !== null) {
      requested = () => ({ width: graphicxFactorProduct(natural.width, graphicxScaleRatio(h, natural.height)), height: texLength(h) });
      // luatex.def scales the image by \Gscale@div's factor on both axes, so
      // it paints natural height times that factor, from the baseline up,
      // not the requested height (PDF cm of a height=2.5cm PNG, LuaLaTeX,
      // artifacts/poster-fixes/offsets/img).
      paintHeight = natural.height * graphicxScaleRatio(h, natural.height);
    }
  };
  for (const entry of keys) {
    switch (entry.key) {
      case "width": width = length(entry.value); break;
      case "height": case "totalheight": height = length(entry.value); break;
      case "scale": {
        const factor = entry.value;
        if (transformed) transforms.push({ kind: "scale", x: factor, y: factor });
        else requested = () => ({ width: graphicxFactorProduct(natural.width, factor), height: graphicxFactorProduct(natural.height, factor) });
        transformed = true;
        break;
      }
      case "angle":
        setSize();
        transformed = true;
        transforms.push({ kind: "rotate", angle: entry.value, ...(rotationOptions ? { options: rotationOptions } : {}) });
    }
  }
  setSize();
  return { inner: requested(), transforms, ...(paintHeight !== undefined ? { paintHeight } : {}) };
}

type TexIncludeGraphicsCropRect = {
  readonly x: TexHBoxX;
  readonly y: TexHBoxY;
  readonly width: TexLength;
  readonly height: TexLength;
};

function texIncludeGraphicsCropRect(
  options: SimpleTexGraphicsOptions,
  natural: { readonly width: TexLength; readonly height: TexLength }
): TexIncludeGraphicsCropRect | null {
  if (options.viewport) {
    const crop = texIncludeGraphicsViewportCropRect(options.viewport, natural);
    if (validTexIncludeGraphicsCropRect(crop)) {
      return crop;
    }
    return null;
  }
  if (options.trim) {
    const crop = {
      x: texHBoxX(options.trim.left),
      y: texHBoxY(options.trim.top),
      width: texLength(natural.width - options.trim.left - options.trim.right),
      height: texLength(natural.height - options.trim.bottom - options.trim.top),
    };
    if (validTexIncludeGraphicsCropRect(crop)) {
      return crop;
    }
  }
  return null;
}

function texIncludeGraphicsViewportCropRect(
  viewport: SimpleTexGraphicsViewport,
  natural: { readonly width: TexLength; readonly height: TexLength }
): TexIncludeGraphicsCropRect {
  return {
    x: texHBoxX(viewport.llx),
    y: texHBoxY(natural.height - viewport.ury),
    width: texLength(viewport.urx - viewport.llx),
    height: texLength(viewport.ury - viewport.lly),
  };
}

function validTexIncludeGraphicsCropRect(crop: TexIncludeGraphicsCropRect): boolean {
  return (
    Number.isFinite(crop.x) &&
    Number.isFinite(crop.y) &&
    Number.isFinite(crop.width) &&
    Number.isFinite(crop.height) &&
    crop.width > 0 &&
    crop.height > 0
  );
}

function renderTexIncludeGraphicsImageSvgBody(params: {
  readonly sourceSpan: { readonly start: number; readonly end: number };
  readonly filename: string;
  readonly width: TexLength;
  readonly height: TexLength;
  /** The painted height when it differs from the box's (uncropped images). */
  readonly paintHeight?: number;
  readonly naturalWidth: TexLength;
  readonly naturalHeight: TexLength;
  readonly cropRect: TexIncludeGraphicsCropRect | null;
  readonly clip: boolean;
  readonly mimeType: string;
  readonly dataBase64: string;
}): string {
  const width = params.width * TEX_SVG_UNIT_SCALE;
  const height = (params.cropRect ? params.height : params.paintHeight ?? params.height) * TEX_SVG_UNIT_SCALE;
  const href = `data:${escapeTexSvgAttribute(params.mimeType)};base64,${escapeTexSvgAttribute(params.dataBase64)}`;
  if (params.cropRect) {
    const naturalWidth = params.naturalWidth * TEX_SVG_UNIT_SCALE;
    const naturalHeight = params.naturalHeight * TEX_SVG_UNIT_SCALE;
    const cropX = params.cropRect.x * TEX_SVG_UNIT_SCALE;
    const cropY = params.cropRect.y * TEX_SVG_UNIT_SCALE;
    const cropWidth = params.cropRect.width * TEX_SVG_UNIT_SCALE;
    const cropHeight = params.cropRect.height * TEX_SVG_UNIT_SCALE;
    return [
      `<g data-tex-includegraphics="true" data-source-start="${params.sourceSpan.start}" data-source-end="${params.sourceSpan.end}" data-tex-includegraphics-filename="${escapeTexSvgAttribute(params.filename)}">`,
      `<svg x="0" y="${formatTexSvgNumber(-height)}" width="${formatTexSvgNumber(width)}" height="${formatTexSvgNumber(height)}" overflow="${params.clip ? "hidden" : "visible"}" viewBox="${formatTexSvgNumber(cropX)} ${formatTexSvgNumber(cropY)} ${formatTexSvgNumber(cropWidth)} ${formatTexSvgNumber(cropHeight)}" preserveAspectRatio="none">`,
      `<image x="0" y="0" width="${formatTexSvgNumber(naturalWidth)}" height="${formatTexSvgNumber(naturalHeight)}" preserveAspectRatio="none" href="${href}" />`,
      `</svg>`,
      `</g>`,
    ].join("");
  }
  return [
    `<g data-tex-includegraphics="true" data-source-start="${params.sourceSpan.start}" data-source-end="${params.sourceSpan.end}" data-tex-includegraphics-filename="${escapeTexSvgAttribute(params.filename)}">`,
    `<image x="0" y="${formatTexSvgNumber(-height)}" width="${formatTexSvgNumber(width)}" height="${formatTexSvgNumber(height)}" preserveAspectRatio="none" href="${href}" />`,
    `</g>`,
  ].join("");
}

type TexIncludeGraphicsDraftLabel = { readonly width: number; readonly height: number; readonly depth: number; readonly svgBody: string };

/** graphicx appends the discovered extension to its draft label. */
function texIncludeGraphicsDraftFilename(filename: string, resolvedPath?: string): string {
  const leaf = filename.trim().replace(/\\/gu, "/").split("/").at(-1);
  const resolvedLeaf = resolvedPath?.replace(/\\/gu, "/").split("/").at(-1);
  const suffix = leaf && resolvedLeaf?.startsWith(leaf) ? resolvedLeaf.slice(leaf.length) : "";
  return /^\.(?:pdf|png|jpe?g|svg)$/iu.test(suffix) ? filename + suffix : filename;
}

/** The label is decoration: a file name the text engine cannot set leaves an unlabelled frame. */
function texIncludeGraphicsSafeDraftLabel(
  draftLabel: ((label: string) => TexIncludeGraphicsDraftLabel | null) | undefined,
  filename: string
): TexIncludeGraphicsDraftLabel | null {
  try {
    return draftLabel?.(filename) ?? null;
  } catch {
    return null;
  }
}

/** The label hbox of graphics.sty's draft box: ` \ttfamily<file>`, a space in the surrounding font. */
function texIncludeGraphicsDraftLabel(params: {
  readonly label: string;
  readonly fontState: SimpleTexFontState;
  readonly at: number;
  readonly atPt: TexLength;
  readonly metricProvider: TexMetricProvider;
  readonly spaceGlueProfile: TexSpaceGlueProfile;
  readonly textFontProfile: TexTextFontProfile;
}): TexIncludeGraphicsDraftLabel | null {
  const at = params.at;
  // TeX drops a comment through its line end while reading the file name.
  const label = params.label.replace(/(?<!\\)%[^\n]*(?:\n[ \t]*)?/gu, "").trim();
  if (!label) return null;
  const nodes: SimpleTexInlineNode[] = [
    { kind: "space", text: " ", sourceStart: at, sourceEnd: at },
    { kind: "font-declaration", command: "ttfamily", text: "\\ttfamily", sourceStart: at, sourceEnd: at },
    { kind: "text", text: label, sourceStart: at, sourceEnd: at },
  ];
  const items = simpleTexInlineTokensToLayoutItems({
    tokens: simpleTexInlineNodesToTokens(nodes, params.fontState),
    atPt: params.atPt,
    metricProvider: params.metricProvider,
    // graphics.sty's draft label starts a fresh \rlap hbox. Its initial
    // space uses the font's natural glue, including inside a TikZ node.
    spaceGlueProfile: "font",
    textFontProfile: params.textFontProfile,
    trimEdges: false,
  });
  const hlist = texMBoxHListFromLayoutItems({ items, sourceSpan: { start: at, end: at }, metricProvider: params.metricProvider });
  if (!hlist) return null;
  const fontProfile = { ...defaultTexMathFontProfile, metricProvider: params.metricProvider, textFontProfile: params.textFontProfile };
  return { width: hlist.width, height: hlist.height, depth: hlist.depth, svgBody: renderTexMathHListSvgBody(hlist, { fontProfile }) };
}

/**
 * graphics.sty's draft box (\Gin@setfile), which pdftex.def also uses for a
 * file it cannot read: 0.4pt rules around the requested size, and the label
 * \rlap-ed at the left, centred by \vss between the top and bottom rules.
 */
function renderTexIncludeGraphicsPlaceholderSvgBody(params: {
  readonly sourceSpan: { readonly start: number; readonly end: number };
  readonly filename: string;
  readonly width: TexLength;
  readonly height: TexLength;
  readonly status: "missing" | "unsupported" | "draft";
  readonly reason?: string;
  readonly label: TexIncludeGraphicsDraftLabel | null;
}): string {
  const rule = 0.4;
  const width = Number(params.width);
  const height = Number(params.height);
  const unit = (value: number) => formatTexSvgNumber(value * TEX_SVG_UNIT_SCALE);
  const rect = (x: number, y: number, w: number, h: number) => `<rect data-tex-rule="image-frame" x="${unit(x)}" y="${unit(y)}" width="${unit(w)}" height="${unit(h)}" />`;
  const reasonAttr = params.reason
    ? ` data-tex-includegraphics-reason="${escapeTexSvgAttribute(params.reason)}"`
    : "";
  const label = params.label;
  const baseline = label ? -height + rule + (height - 2 * rule - label.height - label.depth) / 2 + label.height : 0;
  return [
    `<g data-tex-includegraphics="placeholder" data-tex-includegraphics-status="${params.status}" data-source-start="${params.sourceSpan.start}" data-source-end="${params.sourceSpan.end}" data-tex-includegraphics-filename="${escapeTexSvgAttribute(params.filename)}"${reasonAttr} fill="currentColor">`,
    rect(0, -height, rule, height),
    rect(width - rule, -height, rule, height),
    rect(0, -height, width, rule),
    rect(0, -rule, width, rule),
    label ? `<g transform="translate(0 ${unit(baseline)})">${label.svgBody}</g>` : "",
    `</g>`,
  ].join("");
}

function escapeTexSvgAttribute(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("\"", "&quot;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
}

function formatTexSvgNumber(value: number): string {
  if (!Number.isFinite(value)) {
    return "0";
  }
  return Number(value.toFixed(6)).toString();
}

function texRaiseBoxFromInlineNodes(params: {
  readonly source: string;
  readonly content: string;
  readonly sourceStart: number;
  readonly sourceEnd: number;
  readonly contentStart: number;
  readonly contentEnd: number;
  readonly children: readonly SimpleTexInlineNode[];
  readonly lift: TexHBoxOffsetY;
  readonly boxHeight?: TexLength;
  readonly boxDepth?: TexLength;
  readonly fontState: SimpleTexFontState;
  readonly childFontScale?: number;
  /** `\textsuperscript`/`\textsubscript`: replaces `childFontScale` and adds the script shift to `lift`. */
  readonly script?: "superscript" | "subscript";
  readonly atPt: TexLength;
  readonly metricProvider: TexMetricProvider;
  readonly spaceGlueProfile: TexSpaceGlueProfile;
  readonly mathBoxProvider?: TexMathBoxProvider;
  readonly textFontProfile: TexTextFontProfile;
  readonly graphicsResolver?: DocumentGraphicsResolver;
  readonly dimensionContext?: TexDimensionContext;
  readonly listProfile?: TexListLayoutProfile;
  readonly tabularProfile?: TexTabularLayoutProfile;
}): TexMathBox | null {
  const surroundingSizePt = params.fontState.sizePt ?? params.atPt;
  // latex.ltx \@textsuperscript: \sbox0{\fontsize\sf@size...}, raised by
  // max(\Umathsupshiftup, \dp0+\Umathsupbottommin), then \nobreak\hskip\scriptspace.
  const scriptMetrics = params.script === undefined ? null
    : texTextScriptMetrics(params.mathBoxProvider?.fontProfile ?? luaLatexDefaultMathFontProfile, texLength(surroundingSizePt));
  const childFontState = scriptMetrics
    ? { ...params.fontState, sizePt: texLength(roundTexPt(scriptMetrics.scriptSizePt)) }
    : params.childFontScale === undefined
    ? params.fontState
    : {
        ...params.fontState,
        sizePt: texLength(roundTexPt(
          surroundingSizePt * params.childFontScale
        )),
      };
  const innerItems = simpleTexInlineTokensToLayoutItems({
    tokens: simpleTexInlineNodesToTokens(params.children, childFontState),
    atPt: params.atPt,
    metricProvider: params.metricProvider,
    spaceGlueProfile: params.spaceGlueProfile,
    ...(params.mathBoxProvider !== undefined ? { mathBoxProvider: params.mathBoxProvider } : {}),
    textFontProfile: params.textFontProfile,
    ...(params.graphicsResolver !== undefined ? { graphicsResolver: params.graphicsResolver } : {}),
    ...(params.dimensionContext !== undefined ? { dimensionContext: params.dimensionContext } : {}),
    ...(params.listProfile !== undefined ? { listProfile: params.listProfile } : {}),
    ...(params.tabularProfile !== undefined ? { tabularProfile: params.tabularProfile } : {}),
    trimEdges: false,
  });
  const body = texMBoxHListFromLayoutItems({
    items: innerItems,
    sourceSpan: {
      start: params.contentStart,
      end: params.contentEnd,
    },
    metricProvider: params.metricProvider,
  });
  if (!body) {
    return null;
  }
  const scriptShift = !scriptMetrics ? 0
    : params.script === "superscript"
      ? Math.max(scriptMetrics.supShiftUp, body.depth + scriptMetrics.supBottomMin)
      : -Math.max(scriptMetrics.subShiftDown, body.height - scriptMetrics.subTopMax);
  const lift = roundTexPt(params.lift + scriptShift);
  // \scriptspace (0.5pt) follows the script, unbreakably.
  const width = texLength(roundTexPt(body.width + (scriptMetrics ? TEX_SCRIPT_SPACE_PT : 0)));
  const naturalHeight = texLength(roundTexPt(Math.max(0, body.height + lift)));
  const naturalDepth = texLength(roundTexPt(Math.max(0, body.depth - lift)));
  const height = texLength(roundTexPt(params.boxHeight ?? naturalHeight));
  const depth = texLength(roundTexPt(params.boxDepth ?? naturalDepth));
  const sourceSpan = { start: params.sourceStart, end: params.sourceEnd };
  const hlist: TexMathHList = {
    kind: "math-hlist",
    style: "text",
    width,
    height,
    depth,
    sourceSpan,
    items: [{
      kind: "hlist",
      role: "nucleus",
      x: texHBoxLocalX(0),
      y: texHBoxLocalY(roundTexPt(0 - lift)),
      width: body.width,
      height: body.height,
      depth: body.depth,
      sourceSpan: {
        start: params.contentStart,
        end: params.contentEnd,
      },
      items: body.items,
    }],
  };
  return {
    source: params.source,
    content: params.content,
    sourceKind: "text",
    sourceStart: params.sourceStart,
    sourceEnd: params.sourceEnd,
    contentStart: params.contentStart,
    contentEnd: params.contentEnd,
    width,
    height,
    depth,
    caretStops: texMBoxCaretStops(
      params.sourceStart,
      params.sourceEnd,
      params.contentStart,
      params.contentEnd,
      width
    ),
    constructRanges: [{
      sourceStart: params.sourceStart,
      sourceEnd: params.sourceEnd,
      xStart: texHBoxX(0),
      xEnd: texHBoxX(width),
    }],
    hlist,
    fontProfile: texMBoxFontProfile(params.metricProvider, params.textFontProfile),
  };
}

function texDimensionBoxFromInlineNodes(params: {
  readonly command: SimpleTexDimensionBoxCommandName;
  readonly source: string;
  readonly content: string;
  readonly sourceStart: number;
  readonly sourceEnd: number;
  readonly contentStart: number;
  readonly contentEnd: number;
  readonly children: readonly SimpleTexInlineNode[];
  readonly fontState: SimpleTexFontState;
  readonly atPt: TexLength;
  readonly metricProvider: TexMetricProvider;
  readonly spaceGlueProfile: TexSpaceGlueProfile;
  readonly mathBoxProvider?: TexMathBoxProvider;
  readonly textFontProfile: TexTextFontProfile;
  readonly graphicsResolver?: DocumentGraphicsResolver;
  readonly dimensionContext?: TexDimensionContext;
}): TexMathBox | null {
  const innerItems = simpleTexInlineTokensToLayoutItems({
    tokens: simpleTexInlineNodesToTokens(params.children, params.fontState),
    atPt: params.atPt,
    metricProvider: params.metricProvider,
    spaceGlueProfile: params.spaceGlueProfile,
    ...(params.mathBoxProvider !== undefined ? { mathBoxProvider: params.mathBoxProvider } : {}),
    textFontProfile: params.textFontProfile,
    ...(params.graphicsResolver !== undefined ? { graphicsResolver: params.graphicsResolver } : {}),
    ...(params.dimensionContext !== undefined ? { dimensionContext: params.dimensionContext } : {}),
    trimEdges: false,
  });
  const body = texMBoxHListFromLayoutItems({
    items: innerItems,
    sourceSpan: {
      start: params.contentStart,
      end: params.contentEnd,
    },
    metricProvider: params.metricProvider,
  });
  if (!body) {
    return null;
  }
  const preserveWidth = params.command === "phantom" ||
    params.command === "hphantom" ||
    params.command === "smash";
  const preserveVertical = params.command === "phantom" || params.command === "vphantom";
  const renderBody = params.command === "smash";
  const width = preserveWidth ? body.width : texLength(0);
  const height = preserveVertical ? body.height : texLength(0);
  const depth = preserveVertical ? body.depth : texLength(0);
  const sourceSpan = { start: params.sourceStart, end: params.sourceEnd };
  const hlist: TexMathHList = {
    kind: "math-hlist",
    style: "text",
    width,
    height,
    depth,
    sourceSpan,
    items: renderBody ? body.items : [],
  };
  return {
    source: params.source,
    content: params.content,
    sourceKind: "text",
    sourceStart: params.sourceStart,
    sourceEnd: params.sourceEnd,
    contentStart: params.contentStart,
    contentEnd: params.contentEnd,
    width,
    height,
    depth,
    caretStops: texMBoxCaretStops(
      params.sourceStart,
      params.sourceEnd,
      params.contentStart,
      params.contentEnd,
      width
    ),
    constructRanges: [{
      sourceStart: params.sourceStart,
      sourceEnd: params.sourceEnd,
      xStart: texHBoxX(0),
      xEnd: texHBoxX(width),
    }],
    hlist,
    fontProfile: texMBoxFontProfile(params.metricProvider, params.textFontProfile),
  };
}

function texMBoxFontProfile(
  metricProvider: TexMetricProvider,
  textFontProfile: TexTextFontProfile
): TexMathFontProfile {
  return {
    ...defaultTexMathFontProfile,
    textFontProfile,
    metricProvider,
    resolveMathFont: ({ family, style, baseAtPt = texLength(10) }) => {
      const fontId = defaultTexMathFontProfile.resolveMathFontId(family, style);
      return metricProvider.resolveFont({
        fontId,
        atPt: texMBoxMathFontAtPt(family, fontId, style, texLength(baseAtPt)),
      });
    },
  };
}

function texMBoxMathFontAtPt(
  family: TexMathFontFamily,
  fontId: string,
  style: TexMathStyle,
  baseAtPt: TexLength
): TexLength {
  if (family === "extension" && fontId === "cmex10") {
    return baseAtPt;
  }
  if (style === "script") {
    return texLength(baseAtPt * 0.7);
  }
  if (style === "scriptscript") {
    return texLength(baseAtPt * 0.5);
  }
  return baseAtPt;
}

function texMBoxCaretStops(
  sourceStart: number,
  sourceEnd: number,
  contentStart: number,
  contentEnd: number,
  width: TexLength
): readonly TexHBoxX[] {
  const length = Math.max(0, sourceEnd - sourceStart);
  const contentLength = Math.max(1, contentEnd - contentStart);
  return Array.from({ length: length + 1 }, (_, index) => {
    const sourceOffset = sourceStart + index;
    if (sourceOffset <= contentStart) {
      return texHBoxX(0);
    }
    if (sourceOffset >= contentEnd) {
      return texHBoxX(roundTexPt(width));
    }
    return texHBoxX(roundTexPt(((sourceOffset - contentStart) / contentLength) * width));
  });
}

export function simpleTexInlineTokensToLayoutItems(params: {
  readonly tokens: ReturnType<typeof simpleTexInlineNodesToTokens>;
  readonly atPt: TexLength;
  readonly metricProvider: TexMetricProvider;
  readonly spaceGlueProfile: TexSpaceGlueProfile;
  readonly mathBoxProvider?: TexMathBoxProvider;
  readonly textFontProfile: TexTextFontProfile;
  readonly graphicsResolver?: DocumentGraphicsResolver;
  readonly dimensionContext?: TexDimensionContext;
  readonly tabularProfile?: TexTabularLayoutProfile;
  readonly listProfile?: TexListLayoutProfile;
  readonly trimEdges: boolean;
}): TexLayoutInlineItem[] {
  const items: TexLayoutInlineItem[] = [];
  let spaceFactor = 1000;
  let hasSeenText = false;

  for (const [tokenIndex, token] of params.tokens.entries()) {
    if (params.trimEdges && token.kind === "space" && !hasSeenText) {
      continue;
    }

    if (token.kind === "hskip") {
      pushTexHorizontalSkip(items, token, { atPt: params.atPt, metricProvider: params.metricProvider, textFontProfile: params.textFontProfile, ...(params.dimensionContext !== undefined ? { dimensionContext: params.dimensionContext } : {}) });
      hasSeenText = true;
      continue;
    }

    if (token.kind === "text") {
      const font = params.textFontProfile.resolveTextFont(token.fontState, params.atPt, params.metricProvider);
      const italicCorrectionAfter =
        token.italicCorrectionAfter === true &&
        (token.italicCorrectionUnconditional === true || !texItalicCorrectionSuppressedByNextToken(params.tokens[tokenIndex + 1]));
      const spaceFactorBefore = spaceFactor;
      spaceFactor = updateSpaceFactorForText(spaceFactor, token.text, texFrenchSpacing(token.fontState, params.textFontProfile));
      items.push({
        kind: "text",
        text: texTokenTextForFont(token, font),
        sourceStart: token.sourceStart,
        sourceEnd: token.sourceEnd,
        font,
        italicCorrectionAfter,
        spaceFactorBefore,
        spaceFactorAfter: spaceFactor,
        ...(token.literal ? { literal: token.literal } : {}),
      });
      hasSeenText = true;
      continue;
    }

    if (token.kind === "math") {
      const box = params.mathBoxProvider?.getInlineMathBox({
        atPt: token.fontState.sizePt ?? params.atPt,
        ...(token.fontState.mathVersion !== undefined ? { mathVersion: token.fontState.mathVersion } : {}),
        source: token.text,
        content: token.content ?? "",
        delimiter: token.delimiter ?? "dollar",
        sourceStart: token.sourceStart,
        sourceEnd: token.sourceEnd,
        contentStart: token.contentStart ?? token.sourceStart,
        contentEnd: token.contentEnd ?? token.sourceEnd,
      }) ?? null;
      if (!box) {
        items.push(...texLiteralItemsForSource({
          source: token.text,
          sourceStart: token.sourceStart,
          literal: { reason: "math-error" },
          atPt: params.atPt,
          metricProvider: params.metricProvider,
          spaceGlueProfile: params.spaceGlueProfile,
          textFontProfile: params.textFontProfile,
        }));
        hasSeenText = true;
        spaceFactor = 1000;
        continue;
      }
      items.push({
        kind: "math",
        text: token.text,
        content: token.content ?? "",
        delimiter: token.delimiter ?? "dollar",
        sourceStart: token.sourceStart,
        sourceEnd: token.sourceEnd,
        contentStart: token.contentStart ?? token.sourceStart,
        contentEnd: token.contentEnd ?? token.sourceEnd,
        box,
      });
      hasSeenText = true;
      spaceFactor = 1000;
      continue;
    }

    if (token.kind === "transform-box" && token.transformBox) {
      const box = layoutTexTransformBox({ ...(params.listProfile !== undefined ? { listProfile: params.listProfile } : {}), node: token.transformBox, fontState: token.fontState, atPt: params.atPt, metricProvider: params.metricProvider, spaceGlueProfile: params.spaceGlueProfile, ...(params.mathBoxProvider !== undefined ? { mathBoxProvider: params.mathBoxProvider } : {}), textFontProfile: params.textFontProfile, ...(params.graphicsResolver !== undefined ? { graphicsResolver: params.graphicsResolver } : {}), ...(params.dimensionContext !== undefined ? { dimensionContext: params.dimensionContext } : {}), ...(params.tabularProfile !== undefined ? { tabularProfile: params.tabularProfile } : {}) });
      items.push({ kind: "text-box", command: token.transformBox.command, text: token.text, content: token.transformBox.content, sourceStart: token.sourceStart, sourceEnd: token.sourceEnd, contentStart: token.transformBox.contentStart, contentEnd: token.transformBox.contentEnd, box });
      hasSeenText = true; spaceFactor = 1000; continue;
    }
    if (token.kind === "tabular" && token.table) {
      const box = layoutTexTabularBox({ table: token.table, source: token.text, sourceStart: token.sourceStart, sourceEnd: token.sourceEnd, fontState: token.fontState, atPt: params.atPt, metricProvider: params.metricProvider, spaceGlueProfile: params.spaceGlueProfile, ...(params.mathBoxProvider !== undefined ? { mathBoxProvider: params.mathBoxProvider } : {}), textFontProfile: params.textFontProfile, ...(params.graphicsResolver !== undefined ? { graphicsResolver: params.graphicsResolver } : {}), ...(params.dimensionContext !== undefined ? { dimensionContext: params.dimensionContext } : {}), ...(params.tabularProfile !== undefined ? { tabularProfile: params.tabularProfile } : {}) });
      items.push({ kind: "text-box", command: "tabular", text: token.text, content: token.text, sourceStart: token.sourceStart, sourceEnd: token.sourceEnd, contentStart: token.table.contentStart, contentEnd: token.table.contentEnd, box });
      hasSeenText = true; spaceFactor = 1000; continue;
    }

    if (token.kind === "mbox") {
      const box = texMBoxFromInlineNodes({
        command: token.command ?? "mbox",
        source: token.text,
        content: token.content ?? "",
        sourceStart: token.sourceStart,
        sourceEnd: token.sourceEnd,
        contentStart: token.contentStart ?? token.sourceStart,
        contentEnd: token.contentEnd ?? token.sourceEnd,
        children: token.children ?? [],
        ...(token.boxWidth !== undefined ? { boxWidth: token.boxWidth } : {}),
        ...(token.boxAlign !== undefined ? { boxAlign: token.boxAlign } : {}),
        fontState: token.fontState,
        atPt: params.atPt,
        metricProvider: params.metricProvider,
        spaceGlueProfile: params.spaceGlueProfile,
        ...(params.mathBoxProvider !== undefined ? { mathBoxProvider: params.mathBoxProvider } : {}),
        textFontProfile: params.textFontProfile,
        ...(params.graphicsResolver !== undefined ? { graphicsResolver: params.graphicsResolver } : {}),
        ...(params.dimensionContext !== undefined ? { dimensionContext: params.dimensionContext } : {}),
      });
      if (!box) {
        throw new Error(`Failed to lay out TeX \\${token.command ?? "mbox"} for source range ${token.sourceStart}:${token.sourceEnd}.`);
      }
      items.push({
        kind: "text-box",
        command: token.command ?? "mbox",
        text: token.text,
        content: token.content ?? "",
        sourceStart: token.sourceStart,
        sourceEnd: token.sourceEnd,
        contentStart: token.contentStart ?? token.sourceStart,
        contentEnd: token.contentEnd ?? token.sourceEnd,
        box,
      });
      hasSeenText = true;
      spaceFactor = 1000;
      continue;
    }

    if (token.kind === "rule") {
      const box = texRuleBox({
        source: token.text,
        sourceStart: token.sourceStart,
        sourceEnd: token.sourceEnd,
        raise: token.ruleRaise ?? texHBoxOffsetY(0),
        width: token.ruleWidth ?? texLength(0),
        height: token.ruleHeight ?? texLength(0),
        ...(token.ruleIsStrut ? { strutBaselineSkipPt: token.ruleStrutBaselineSkipPt ?? texLength(Number(token.fontState.sizePt ?? params.atPt) * 1.2) } : {}),
        metricProvider: params.metricProvider,
        textFontProfile: params.textFontProfile,
      });
      items.push({
        kind: "text-box",
        command: "rule",
        text: token.text,
        content: "",
        sourceStart: token.sourceStart,
        sourceEnd: token.sourceEnd,
        contentStart: token.sourceStart,
        contentEnd: token.sourceEnd,
        box,
      });
      hasSeenText = true;
      spaceFactor = 1000;
      continue;
    }

    if (token.kind === "includegraphics") {
      const activeFont = params.textFontProfile.resolveTextFont(
        token.fontState,
        params.atPt,
        params.metricProvider
      );
      const box = texIncludeGraphicsBox({
        source: token.text,
        filename: token.graphicsFilename ?? "",
        sourceStart: token.sourceStart,
        sourceEnd: token.sourceEnd,
        filenameStart: token.graphicsFilenameStart ?? token.sourceStart,
        filenameEnd: token.graphicsFilenameEnd ?? token.sourceEnd,
        options: token.graphicsOptions ?? { raw: "" },
        ...(params.graphicsResolver !== undefined ? { graphicsResolver: params.graphicsResolver } : {}),
        ...(params.dimensionContext ? { dimensionContext: texDimensionContextForFont(params.dimensionContext, activeFont) } : {}),
        draftLabel: (label) => texIncludeGraphicsDraftLabel({ label, fontState: token.fontState, at: token.sourceStart, atPt: params.atPt, metricProvider: params.metricProvider, spaceGlueProfile: params.spaceGlueProfile, textFontProfile: params.textFontProfile }),
      });
      items.push({
        kind: "text-box",
        command: "includegraphics",
        text: token.text,
        content: token.graphicsFilename ?? "",
        sourceStart: token.sourceStart,
        sourceEnd: token.sourceEnd,
        contentStart: token.graphicsFilenameStart ?? token.sourceStart,
        contentEnd: token.graphicsFilenameEnd ?? token.sourceEnd,
        box,
      });
      hasSeenText = true;
      spaceFactor = 1000;
      continue;
    }

    if (token.kind === "raisebox") {
      const surroundingSizePt = token.fontState.sizePt ?? params.atPt;
      const box = texRaiseBoxFromInlineNodes({
        ...(params.listProfile !== undefined ? { listProfile: params.listProfile } : {}),
        ...(params.tabularProfile !== undefined ? { tabularProfile: params.tabularProfile } : {}),
        source: token.text,
        content: token.content ?? "",
        sourceStart: token.sourceStart,
        sourceEnd: token.sourceEnd,
        contentStart: token.contentStart ?? token.sourceStart,
        contentEnd: token.contentEnd ?? token.sourceEnd,
        children: token.children ?? [],
        lift: texHBoxOffsetY(roundTexPt(
          (token.lift ?? texHBoxOffsetY(0)) +
          (token.relativeLiftEm ?? 0) * surroundingSizePt
        )),
        ...(token.boxHeight !== undefined ? { boxHeight: token.boxHeight } : {}),
        ...(token.boxDepth !== undefined ? { boxDepth: token.boxDepth } : {}),
        fontState: token.fontState,
        ...(token.childFontScale !== undefined ? { childFontScale: token.childFontScale } : {}),
        ...(token.script !== undefined ? { script: token.script } : {}),
        atPt: params.atPt,
        metricProvider: params.metricProvider,
        spaceGlueProfile: params.spaceGlueProfile,
        ...(params.mathBoxProvider !== undefined ? { mathBoxProvider: params.mathBoxProvider } : {}),
        textFontProfile: params.textFontProfile,
        ...(params.graphicsResolver !== undefined ? { graphicsResolver: params.graphicsResolver } : {}),
        ...(params.dimensionContext !== undefined ? { dimensionContext: params.dimensionContext } : {}),
      });
      if (!box) {
        throw new Error(`Failed to lay out TeX \\raisebox for source range ${token.sourceStart}:${token.sourceEnd}.`);
      }
      items.push({
        kind: "text-box",
        command: "raisebox",
        text: token.text,
        content: token.content ?? "",
        sourceStart: token.sourceStart,
        sourceEnd: token.sourceEnd,
        contentStart: token.contentStart ?? token.sourceStart,
        contentEnd: token.contentEnd ?? token.sourceEnd,
        box,
      });
      hasSeenText = true;
      spaceFactor = 1000;
      continue;
    }

    if (token.kind === "dimension-box") {
      const command = token.dimensionCommand ?? "phantom";
      const box = texDimensionBoxFromInlineNodes({
        command,
        source: token.text,
        content: token.content ?? "",
        sourceStart: token.sourceStart,
        sourceEnd: token.sourceEnd,
        contentStart: token.contentStart ?? token.sourceStart,
        contentEnd: token.contentEnd ?? token.sourceEnd,
        children: token.children ?? [],
        fontState: token.fontState,
        atPt: params.atPt,
        metricProvider: params.metricProvider,
        spaceGlueProfile: params.spaceGlueProfile,
        ...(params.mathBoxProvider !== undefined ? { mathBoxProvider: params.mathBoxProvider } : {}),
        textFontProfile: params.textFontProfile,
        ...(params.graphicsResolver !== undefined ? { graphicsResolver: params.graphicsResolver } : {}),
        ...(params.dimensionContext !== undefined ? { dimensionContext: params.dimensionContext } : {}),
      });
      if (!box) {
        throw new Error(`Failed to lay out TeX \\${command} for source range ${token.sourceStart}:${token.sourceEnd}.`);
      }
      items.push({
        kind: "text-box",
        command,
        text: token.text,
        content: token.content ?? "",
        sourceStart: token.sourceStart,
        sourceEnd: token.sourceEnd,
        contentStart: token.contentStart ?? token.sourceStart,
        contentEnd: token.contentEnd ?? token.sourceEnd,
        box,
      });
      hasSeenText = true;
      spaceFactor = 1000;
      continue;
    }

    if (token.kind === "penalty") {
      items.push({
        kind: "penalty",
        sourceStart: token.sourceStart,
        sourceEnd: token.sourceEnd,
        penalty: token.penalty ?? 0,
      });
      continue;
    }

    if (token.kind === "forced-break") {
      const font = params.textFontProfile.resolveTextFont(token.fontState, params.atPt, params.metricProvider);
      items.push({
        kind: "forced-break",
        text: " ",
        sourceStart: token.sourceStart,
        sourceEnd: token.sourceEnd,
        font,
        ...(token.lineLeading !== undefined ? { lineLeading: texLineLeadingInFont(token.lineLeading, font) } : {}),
        spaceFactor,
        spaceGlueProfile: params.spaceGlueProfile,
      });
      continue;
    }

    const font = params.textFontProfile.resolveTextFont(token.fontState, params.atPt, params.metricProvider);
    if (token.nonBreaking || texSpaceFollowsSkipGlue(items)) {
      items.push({
        kind: "space",
        text: " ",
        sourceStart: token.sourceStart,
        sourceEnd: token.sourceEnd,
        font,
        spaceFactor: token.controlSpace ? 1000 : spaceFactor,
        spaceGlueProfile: params.spaceGlueProfile,
        nonBreaking: true,
      });
      continue;
    }
    items.push({
      kind: "space",
      text: " ",
      sourceStart: token.sourceStart,
      sourceEnd: token.sourceEnd,
      font,
      spaceFactor: token.controlSpace ? 1000 : spaceFactor,
      spaceGlueProfile: params.spaceGlueProfile,
    });
  }

  if (params.trimEdges) {
    while (texItemIsTrailingDiscardable(items.at(-1), false)) {
      items.pop();
    }
  }
  return insertTextBoundaryKerns(items, params.metricProvider);
}

function insertTextBoundaryKerns(
  items: readonly TexLayoutInlineItem[],
  metricProvider: TexMetricProvider
): TexLayoutInlineItem[] {
  const result: TexLayoutInlineItem[] = [];
  for (const [index, original] of items.entries()) {
    let item = original;
    const previous = result.at(-1);
    if (item.kind === "space" && fontHasSpaceKerns(item.font)) {
      const next = items[index + 1];
      const left = previous?.kind === "text" && sameTexFont(previous.font, item.font) ? previous.text.at(-1) : undefined;
      const right = next?.kind === "text" && sameTexFont(next.font, item.font) ? next.text[0] : undefined;
      const kern = (left ? spaceKernWidth(`${left} `, item.font, metricProvider) : 0) +
        (right ? spaceKernWidth(` ${right}`, item.font, metricProvider) : 0);
      if (Math.abs(kern) > 0.00001) item = { ...item, spaceKern: texLength(roundTexPt(kern)) };
    }
    if (previous?.kind === "text" && item.kind === "text") {
      const width = textBoundaryKernWidth(previous, item, metricProvider);
      if (Math.abs(width) > 0.00001) {
        result.push({
          kind: "kern",
          sourceStart: previous.sourceEnd,
          sourceEnd: item.sourceStart,
          font: item.font,
          width,
        });
      }
    }
    result.push(item);
    if (item.kind === "text" && item.font.data.boundaryChar !== undefined) {
      // The word ends here unless a run of the same font continues it.
      const next = items[index + 1];
      if (next?.kind !== "text" || !sameTexFont(next.font, item.font)) {
        const width = rightBoundaryKernWidth(item, metricProvider);
        if (Math.abs(width) > 0.00001) {
          // A kern is no break and stays at the end of a line, as at the
          // end of a node's or a centred line's text (q'' is 0.83pt wider).
          result.push({ kind: "kern", sourceStart: item.sourceEnd, sourceEnd: item.sourceEnd, font: item.font, width,
            skip: { breakPenalty: 10_000, glue: false, preserveAtLineEnd: true } });
        }
      }
    }
  }
  return result;
}

/** The kern after a run's last glyph and the font's boundary character (texRightBoundaryKern). */
function rightBoundaryKernWidth(item: TexLayoutTextItem, metricProvider: TexMetricProvider): TexLength {
  const shaped = metricProvider.shapeText(item.text, item.font).items;
  for (let index = shaped.length - 1; index >= 0; index--) {
    const glyph = shaped[index];
    if (glyph?.kind === "glyph") return texLength(texRightBoundaryKern(item.font, glyph.code));
  }
  return texLength(0);
}

/**
 * Whether two runs are in one TeX font, which kerns across them: the same
 * face at the same size (a scalable face, as times's, has one id at every
 * size).
 */
function sameTexFont(left: ResolvedTexFont, right: ResolvedTexFont): boolean {
  return left.id === right.id && left.atPt === right.atPt;
}

const spaceKernFonts = new WeakMap<object, boolean>();

function fontHasSpaceKerns(font: ResolvedTexFont): boolean {
  if (font.data.ligKernEncoding !== "unicode") return false;
  let known = spaceKernFonts.get(font.data);
  if (known === undefined) {
    known = font.data.ligKerns.some(rule => rule[0] === "kern" && (rule[1] === 0x20 || rule[2] === 0x20));
    spaceKernFonts.set(font.data, known);
  }
  return known;
}

/** The kern a character pair with the space glyph gets, in points. */
function spaceKernWidth(pair: string, font: ResolvedTexFont, metricProvider: TexMetricProvider): number {
  const shaped = metricProvider.shapeText(pair, font);
  return shaped.items.reduce((sum, item) => item.kind === "kern" ? sum + Number(item.width) : sum, 0);
}

function textBoundaryKernWidth(
  left: TexLayoutTextItem,
  right: TexLayoutTextItem,
  metricProvider: TexMetricProvider
): TexLength {
  if (!sameTexFont(left.font, right.font) || left.text.length === 0 || right.text.length === 0) {
    return texLength(0);
  }
  const leftChar = left.text.at(-1) ?? "";
  const rightChar = right.text[0] ?? "";
  if (!leftChar || !rightChar) {
    return texLength(0);
  }
  const shapedPair = metricProvider.shapeText(`${leftChar}${rightChar}`, left.font);
  if (!shapedPair.items.some((item) => item.kind === "kern")) {
    return texLength(0);
  }
  const separateWidth =
    metricProvider.shapeText(leftChar, left.font).width +
    metricProvider.shapeText(rightChar, right.font).width;
  return texLength(roundTexPt(shapedPair.width - separateWidth));
}

export function texMBoxHListFromLayoutItems(params: {
  readonly items: readonly TexLayoutInlineItem[];
  readonly sourceSpan: { readonly start: number; readonly end: number };
  readonly metricProvider: TexMetricProvider;
}): TexMathHList | null {
  const items: TexMathHListItem[] = [];
  let cursor = texHBoxLocalX(0);
  let height = texLength(0);
  let depth = texLength(0);

  for (const item of params.items) {
    if (item.kind === "text") {
      const shaped = params.metricProvider.shapeText(item.text, item.font, {
        sourceStart: item.sourceStart,
        sourceEnd: item.sourceEnd,
      });
      for (const shapedItem of shaped.items) {
        const shapedLayoutItem = texTextShapedItemToMBoxItem(shapedItem, item.font, cursor);
        const layoutItem = item.literal && shapedLayoutItem.kind === "glyph"
          ? { ...shapedLayoutItem, literal: item.literal.reason }
          : shapedLayoutItem;
        items.push(layoutItem);
        cursor = texHBoxLocalX(roundTexPt(cursor + layoutItem.width));
        if (layoutItem.kind === "glyph") {
          height = texLength(Math.max(height, layoutItem.height));
          depth = texLength(Math.max(depth, layoutItem.depth));
        }
      }
      const correction = item.italicCorrectionAfter
        ? texMBoxTrailingItalicCorrectionWidth(shaped.items)
        : texLength(0);
      if (item.italicCorrectionAfter) {
        const kern = texMBoxKernItem(cursor, correction, item.sourceEnd, item.sourceEnd);
        items.push(kern);
        cursor = texHBoxLocalX(roundTexPt(cursor + kern.width));
      }
      continue;
    }

    if (item.kind === "space") {
      const glue = texInterwordGlueForSpaceFactor(
        item.font,
        item.spaceFactor,
        item.spaceGlueProfile,
        "spaceKern" in item ? Number(item.spaceKern ?? 0) : 0
      );
      const layoutGlue = texMBoxGlueItem(cursor, glue, item.sourceStart, item.sourceEnd);
      items.push(layoutGlue);
      cursor = texHBoxLocalX(roundTexPt(cursor + layoutGlue.width));
      continue;
    }

    if (item.kind === "kern") {
      const kern = texMBoxKernItem(cursor, item.width, item.sourceStart, item.sourceEnd);
      items.push(kern);
      cursor = texHBoxLocalX(roundTexPt(cursor + kern.width));
      continue;
    }

    if (item.kind === "math" || item.kind === "text-box") {
      const child = texMBoxChildHListItem(item.box, cursor, item.sourceStart, item.sourceEnd);
      if (!child) {
        return null;
      }
      items.push(child);
      cursor = texHBoxLocalX(roundTexPt(cursor + child.width));
      height = texLength(Math.max(height, child.height));
      depth = texLength(Math.max(depth, child.depth));
      continue;
    }

    if (item.kind === "penalty") {
      continue;
    }

    return null;
  }

  return {
    kind: "math-hlist",
    style: "text",
    width: texLength(roundTexPt(cursor)),
    height: texLength(roundTexPt(height)),
    depth: texLength(roundTexPt(depth)),
    sourceSpan: params.sourceSpan,
    items,
  };
}

export function texReboxMBoxHList(
  hlist: TexMathHList,
  params: {
    readonly boxWidth?: TexLength;
    readonly boxAlign?: SimpleTexTextBoxAlignment;
  }
): TexMathHList {
  if (params.boxWidth === undefined || !Number.isFinite(params.boxWidth)) {
    return hlist;
  }
  const targetWidth = roundTexPt(params.boxWidth);
  const alignment = params.boxAlign ?? "center";
  if (alignment === "stretch") {
    return texSetMBoxHListWidth(hlist, targetWidth);
  }
  const offset = texMBoxAlignmentOffset(hlist.width, targetWidth, alignment);
  if (offset === 0) {
    return hlist.width === targetWidth
      ? hlist
      : { ...hlist, width: targetWidth };
  }
  return {
    ...hlist,
    width: targetWidth,
    items: hlist.items.map((item): TexMathHListItem => ({
      ...item,
      x: texHBoxLocalX(roundTexPt(offsetTexHBoxLocalX(item.x, offset))),
    })),
  };
}

function texMBoxAlignmentOffset(
  naturalWidth: TexLength,
  targetWidth: TexLength,
  alignment: SimpleTexTextBoxAlignment
): TexHBoxOffsetX {
  switch (alignment) {
    case "left":
    case "natural":
    case "stretch":
      return texHBoxOffsetX(0);
    case "right":
      return texHBoxOffsetX(roundTexPt(targetWidth - naturalWidth));
    case "center":
      return texHBoxOffsetX(roundTexPt((targetWidth - naturalWidth) / 2));
  }
}

function texSetMBoxHListWidth(
  hlist: TexMathHList,
  targetWidth: TexLength
): TexMathHList {
  const roundedTargetWidth = roundTexPt(targetWidth);
  const delta = roundTexPt(roundedTargetWidth - hlist.width);
  if (delta === 0) {
    return hlist.width === roundedTargetWidth
      ? hlist
      : { ...hlist, width: roundedTargetWidth };
  }
  const sign = delta > 0 ? "stretch" : "shrink";
  const total = hlist.items.reduce((sum, item) => {
    if (item.kind !== "glue") {
      return sum;
    }
    return sum + Math.max(0, sign === "stretch" ? item.stretch : item.shrink);
  }, 0);
  if (total <= 0) {
    return { ...hlist, width: roundedTargetWidth };
  }
  const ratio = sign === "stretch"
    ? delta / total
    : Math.min(-delta / total, 1);
  let offset = texHBoxOffsetX(0);
  const items = hlist.items.map((item): TexMathHListItem => {
    const shiftedX = texHBoxLocalX(roundTexPt(offsetTexHBoxLocalX(item.x, offset)));
    if (item.kind !== "glue") {
      return {
        ...item,
        x: shiftedX,
      };
    }
    const adjustment = (sign === "stretch" ? item.stretch : 0 - item.shrink) * ratio;
    const adjustedWidth = texLength(roundTexPt(item.width + adjustment));
    offset = texHBoxOffsetX(roundTexPt(offset + adjustedWidth - item.width));
    return {
      ...item,
      x: shiftedX,
      width: adjustedWidth,
    };
  });
  return {
    ...hlist,
    width: roundedTargetWidth,
    items,
  };
}

function texTextShapedItemToMBoxItem(
  item: ReturnType<TexMetricProvider["shapeText"]>["items"][number],
  font: ResolvedTexFont,
  x: TexHBoxLocalX
): TexMathGlyphLayoutItem | TexMathKernLayoutItem {
  if (item.kind === "kern") {
    return texMBoxKernItem(x, item.width, item.sourceStart, item.sourceEnd);
  }
  return {
    kind: "glyph",
    fontId: font.id,
    atPt: font.atPt,
    family: "text",
    code: item.code,
    text: String.fromCharCode(item.code),
    x,
    y: texHBoxLocalY(0),
    width: item.width,
    height: item.height,
    depth: item.depth,
    italicCorrection: item.italicCorrection,
    ...(font.color ? { color: font.color } : {}),
    sourceSpan: {
      start: item.sourceStart,
      end: item.sourceEnd,
    },
  };
}

function texMBoxKernItem(
  x: TexHBoxLocalX,
  width: TexLength,
  sourceStart: number,
  sourceEnd: number
): TexMathKernLayoutItem {
  return {
    kind: "kern",
    x,
    width: roundTexPt(width),
    reason: "text-kern",
    sourceSpan: {
      start: sourceStart,
      end: sourceEnd,
    },
  };
}

function texMBoxGlueItem(
  x: TexHBoxLocalX,
  glue: {
    readonly width: TexLength;
    readonly stretch: TexLength;
    readonly shrink: TexLength;
  },
  sourceStart: number,
  sourceEnd: number
): TexMathGlueLayoutItem {
  return {
    kind: "glue",
    x,
    width: roundTexPt(glue.width),
    mu: texMuLength(0),
    stretch: roundTexPt(glue.stretch),
    shrink: roundTexPt(glue.shrink),
    source: "explicit",
    sourceSpan: {
      start: sourceStart,
      end: sourceEnd,
    },
  };
}

function texMBoxTrailingItalicCorrectionWidth(
  items: ReturnType<TexMetricProvider["shapeText"]>["items"]
): TexLength {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (item?.kind === "glyph") {
      return item.italicCorrection;
    }
  }
  return texLength(0);
}

function texMBoxChildHListItem(
  box: TexMathBox,
  x: TexHBoxLocalX,
  sourceStart: number,
  sourceEnd: number
): TexMathChildHListLayoutItem | null {
  if (!box.hlist && !box.svgBody) {
    return null;
  }
  return {
    kind: "hlist",
    role: "nucleus",
    x,
    y: texHBoxLocalY(0),
    width: roundTexPt(box.width),
    height: roundTexPt(box.height),
    depth: roundTexPt(box.depth),
    sourceSpan: {
      start: sourceStart,
      end: sourceEnd,
    },
    ...(box.color ? { color: box.color } : {}),
    items: box.hlist?.items ?? [],
    ...(!box.hlist && box.svgBody ? { svgBody: box.svgBody } : {}),
  };
}

function texItalicCorrectionSuppressedByNextToken(
  token: ReturnType<typeof simpleTexInlineNodesToTokens>[number] | undefined
): boolean {
  return token?.kind === "text" && (token.text.startsWith(",") || token.text.startsWith("."));
}

/**
 * LaTeX loads Latin Modern Mono without TeX ligatures (tulmtt.fd has no
 * \UnicodeFontTeXLigatures), so `--`, `---` and the ASCII quotes stay as
 * typed there: `` `` `` is two grave accents, `'` the straight quote. A
 * font read from a TeX installation gets the characters as typed too: its
 * TFM's ligature program makes the dashes and quotes, and kerns a letter
 * with the quote before the quotes join (`e''` kerns e with ', as TeX
 * does), or leaves them as typed if it has no such ligatures (pdfLaTeX's
 * OT1 text fonts too: cmtt's `'` is its own curly quote, slot 39).
 */
function texTokenTextForFont(
  token: { readonly text: string; readonly texLigatureSource?: string },
  font: ResolvedTexFont
): string {
  return token.texLigatureSource !== undefined && (font.id.startsWith("lmmono") || ENCODED_TYPEWRITER_FACE.test(font.id) || isTexFileFontId(font.id))
    ? token.texLigatureSource
    : token.text;
}

/**
 * `\\[len]`'s length with em and ex in the font current at the `\\`: its
 * quad and x-height at the size it is loaded at (an institute's `\\[1em]`
 * in Beamer's 8pt cmss8 is 8.5pt).
 */
export function texLineLeadingInFont(lineLeading: string, font: ResolvedTexFont): string {
  const match = /^\s*([-+]?(?:\d+\.?\d*|\.\d+))\s*(em|ex)\s*$/u.exec(lineLeading);
  if (!match) return lineLeading;
  const unit = match[2] === "em" ? font.data.fontdimen.quad : font.data.fontdimen.xheight;
  return `${roundTexPt(Number(match[1]) * unit * Number(font.atPt))}pt`;
}

/** The T1/T2A typewriter faces (EC/LH tt, st, it, tc), whose TFMs have no TeX ligatures either. */
const ENCODED_TYPEWRITER_FACE = /^(?:ec|la)(?:tt|st|it|tc)\d{4}$/u;

/**
 * The \sfcode table text is set with: \frenchspacing or \nonfrenchspacing
 * where the text selects one, else babel's \frenchspacing where the
 * profile's language selects it. \frenchspacing is the kernel's (codes
 * 1000) or, with amsmath loaded (Beamer loads it), amsgen.sty's, which
 * gives babel's codes (1006 to 1001, so a space after them stretches more).
 */
function texFrenchSpacing(fontState: SimpleTexFontState, profile: TexTextFontProfile): "latex" | "babel" | false {
  if (fontState.frenchSpacing !== undefined) return fontState.frenchSpacing ? profile.amsFrenchSpacing === true ? "babel" : "latex" : false;
  return profile.babelFrenchSpacing === true ? "babel" : false;
}

function updateSpaceFactorForText(current: number, text: string, frenchSpacing: "latex" | "babel" | false = false): number {
  let spaceFactor = current;
  for (const char of text) {
    // LaTeX's \frenchspacing gives . ? ! : ; , the code 1000.
    const sfcode = frenchSpacing === "babel" ? babelFrenchSfcode(char) : frenchSpacing === "latex" && ".?!:;,".includes(char) ? 1000 : defaultTexSfcode(char);
    if (sfcode === 0) {
      continue;
    }
    spaceFactor = sfcode > 1000 && spaceFactor < 1000 ? 1000 : sfcode;
  }
  return spaceFactor;
}

/**
 * babel's \frenchspacing (languages such as Russian select it): sentence
 * punctuation gets codes just above 1000, so a space after it has its
 * natural width, and \nonfrenchspacing can tell the marks apart again.
 */
function babelFrenchSfcode(char: string): number {
  const code = ".?!:;,".indexOf(char);
  return code >= 0 ? 1006 - code : defaultTexSfcode(char);
}

function defaultTexSfcode(char: string): number {
  // LaTeX gives every uppercase letter 999 (A-Z, and the capitals of T1,
  // T2A and Unicode text alike), so a period after one ends no sentence.
  if (char >= "A" && char <= "Z" || /^\p{Lu}$/u.test(char)) {
    return 999;
  }
  if (char === "." || char === "?" || char === "!") {
    return 3000;
  }
  if (char === ":") {
    return 2000;
  }
  if (char === ";") {
    return 1500;
  }
  if (char === ",") {
    return 1250;
  }
  if (char === ")" || char === "]" || char === "'" || char === '"') {
    return 0;
  }
  return 1000;
}
