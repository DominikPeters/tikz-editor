import { isObjectRecord } from "../../../utils/records.js";
import { requireArrayValue } from "../../../utils/collections.js";
import { roundTexPt, tfmToPt } from "../fonts/units.js";
import {
  offsetTexHBoxLocalX,
  offsetTexHBoxLocalY,
  texHBoxOffsetX,
  texHBoxOffsetY,
  texHBoxLocalX,
  texHBoxLocalY,
  texLength,
  texMuLength,
  type TexHBoxOffsetX,
  type TexHBoxOffsetY,
  type TexHBoxLocalX,
  type TexHBoxLocalY,
  type TexLength,
  type TexMuLength,
} from "../coordinates.js";
import {
  simpleTexInlineTokensToLayoutItems,
  texFrameMBoxHList,
  texMBoxHListFromLayoutItems,
  texReboxMBoxHList,
  type TexMathBox,
  type TexMathBoxProvider,
} from "../layout-inline-items.js";
import {
  simpleTexFontStateForCommand,
  simpleTexInlineNodesToTokens,
  type SimpleTexFontState,
  type SimpleTexInlineNode,
} from "../ir.js";
import type {
  GeneratedTexExtensibleRecipe,
  GeneratedTexCharMetric,
  ResolvedTexFont,
  TexShapedItem,
} from "../fonts/types.js";
import {
  defaultTexMathFontProfile,
  luaLatexAmsMathFontProfile,
  luaLatexAmsType1cmMathFontProfile,
  LATEX_COMPUTER_MODERN_SIZES,
  nearestNfssSize,
  resolveComputerModernAlphabetFont,
  resolveComputerModernMathOpticalFont,
  type TexMathFontFamily,
  type TexMathFontProfile,
} from "./font-profile.js";
import type {
  TexMathAtom,
  TexMathAccentCommand,
  TexMathAlphabetCommand,
  TexMathAlphabetNucleus,
  TexMathAlignedIntertext,
  TexMathAlignedNucleus,
  TexMathAlignedRow,
  TexMathArrayCellInsert,
  TexMathArrayPreambleInsert,
  TexMathArrayPreambleItem,
  TexMathArrayRowRule,
  TexMathArrayColumnAlignment,
  TexMathArrayNucleus,
  TexMathBoxedNucleus,
  TexMathCasesNucleus,
  TexMathDelimiter,
  TexMathExtensibleArrowNucleus,
  TexMathGlyphNucleus,
  TexMathLineNucleus,
  TexMathList,
  TexMathItem,
  TexMathMatrixEnvironment,
  TexMathMatrixNucleus,
  TexMathNucleus,
  TexMathOperatorCommand,
  TexMathOperatorLimits,
  TexMathOperatorNameNucleus,
  TexMathPhantomNucleus,
  TexMathRuleNucleus,
  TexMathShiftBoxNucleus,
  TexMathSmashNucleus,
  TexMathSidesetNucleus,
  TexMathSmallMatrixNucleus,
  TexMathSmallMatrixEnvironment,
  TexMathSourceSpan,
  TexMathStyle,
  TexMathSizedDelimiterNucleus,
  TexMathSubarrayNucleus,
  TexMathSubstackNucleus,
  TexMathTextNucleus,
  TexMathVCenterNucleus,
  TexMathVarLimitNucleus,
} from "./ir.js";
import {
  normalizeTexMathAtomClasses,
  resolveExplicitMathGlue,
  spaceTexMathList,
  texMathSpacingBetween,
  type TexMathResolvedGlue,
} from "./spacing.js";
import { isTexTextModePiSymbolFormula, parseTexMath } from "./parser.js";
import { texMathCharacterDeclaration, texMathSymbolDeclaration } from "./symbol-definitions.js";
import { isTexMathPackageAlphabet, resolveTexMathPackageAlphabetFont, texMathPackageAlphabetCode } from "./package-fonts.js";

export type TexMathHListItem =
  | TexMathGlyphLayoutItem
  | TexMathGlueLayoutItem
  | TexMathKernLayoutItem
  | TexMathRuleLayoutItem
  | TexMathMiddleDelimiterLayoutItem
  | TexMathChildHListLayoutItem;

export interface TexMathGlyphLayoutItem {
  readonly kind: "glyph";
  readonly fontId: string;
  readonly atPt: TexLength;
  readonly family: TexMathFontFamily | "alphabet" | "text";
  readonly code: number;
  readonly text: string;
  readonly x: TexHBoxLocalX;
  readonly y: TexHBoxLocalY;
  readonly width: TexLength;
  readonly height: TexLength;
  readonly depth: TexLength;
  readonly italicCorrection: TexLength;
  readonly sourceSpan: TexMathSourceSpan;
  /** Original character ownership when make_ord collapses a ligature. */
  readonly sourceCharacterSpans?: readonly TexMathSourceSpan[];
  /** Optional glyph-local paint for styled prose embedded in an LR box. */
  readonly color?: string;
  /** Source shown as it is (an unknown command), by why: the SVG marks it as prose's literal runs are. */
  readonly literal?: string;
}

export interface TexMathGlueLayoutItem {
  readonly kind: "glue";
  readonly x: TexHBoxLocalX;
  readonly width: TexLength;
  readonly mu: TexMuLength;
  readonly stretch: TexLength;
  readonly shrink: TexLength;
  readonly source: TexMathResolvedGlue["source"];
  readonly sourceSpan: TexMathSourceSpan;
}

export interface TexMathKernLayoutItem {
  readonly kind: "kern";
  readonly x: TexHBoxLocalX;
  readonly width: TexLength;
  readonly reason: "explicit-kern" | "fraction-kern" | "italic-correction" | "operator-kern" | "text-kern";
  readonly sourceSpan: TexMathSourceSpan;
}

export interface TexMathRuleLayoutItem {
  readonly kind: "rule";
  readonly role: "fraction-rule" | "radical-rule" | "overline-rule" | "underline-rule" | "brace-rule" | "array-rule" | "boxed-rule" | "colorbox-background" | "var-limit-rule" | "literal-rule";
  readonly x: TexHBoxLocalX;
  readonly y: TexHBoxLocalY;
  readonly width: TexLength;
  readonly height: TexLength;
  /** Optional rule-local paint, used when a colored box must not inherit text color. */
  readonly color?: string;
  readonly sourceSpan: TexMathSourceSpan;
}

export interface TexMathMiddleDelimiterLayoutItem {
  readonly kind: "middle-delimiter";
  readonly delimiter: TexMathDelimiter;
  readonly x: TexHBoxLocalX;
  readonly width: TexLength;
  readonly commandSourceSpan: TexMathSourceSpan;
  readonly delimiterSourceSpan: TexMathSourceSpan;
  readonly sourceSpan: TexMathSourceSpan;
}

export interface TexMathChildHListLayoutItem {
  /** Paint for an atomic graphic, in 100 SVG units per TeX point. */
  readonly svgBody?: string;
  readonly kind: "hlist";
  readonly role:
    | "nucleus"
    | "superscript"
    | "subscript"
    | "limit-superscript"
    | "limit-subscript"
    | "aligned-row"
    | "aligned-cell"
    | "substack-row"
    | "substack-cell"
    | "subarray-row"
    | "subarray-cell"
    | "sideset-pre"
    | "sideset-base"
    | "radical-degree"
    | "var-limit-row"
    | "boxed-body"
    | "boxed-kern"
    | "vcenter-body"
    | "array-row"
    | "array-cell"
    | "array-insert"
    | "cases-row"
    | "cases-cell"
    | "matrix-row"
    | "matrix-cell"
    | "smallmatrix-row"
    | "smallmatrix-cell";
  readonly x: TexHBoxLocalX;
  readonly y: TexHBoxLocalY;
  readonly width: TexLength;
  readonly height: TexLength;
  readonly depth: TexLength;
  readonly sourceSpan: TexMathSourceSpan;
  /** Optional paint inherited by this child only. */
  readonly color?: string;
  /** The size its characters are set at, where known (see TexMathHList). */
  readonly atPt?: TexLength;
  readonly items: readonly TexMathHListItem[];
  readonly multlineShove?: "left" | "right";
  readonly intertextsBefore?: readonly TexMathAlignedIntertext[];
}

export interface TexMathHList {
  readonly kind: "math-hlist";
  readonly style: TexMathStyle;
  /** The size its style sets characters at, where known: a caret in it is that tall even when it is empty. */
  readonly atPt?: TexLength;
  readonly width: TexLength;
  readonly height: TexLength;
  readonly depth: TexLength;
  readonly sourceSpan: TexMathSourceSpan;
  readonly items: readonly TexMathHListItem[];
}

type NumericGeometry<T, TKeys extends keyof T> = Omit<T, TKeys> & {
  readonly [TKey in TKeys]: number;
};

function mathGlyphLayoutItem(
  item: NumericGeometry<
    TexMathGlyphLayoutItem,
    "atPt" | "x" | "y" | "width" | "height" | "depth" | "italicCorrection"
  >
): TexMathGlyphLayoutItem {
  return {
    ...item,
    atPt: texLength(item.atPt),
    x: texHBoxLocalX(item.x),
    y: texHBoxLocalY(item.y),
    width: texLength(item.width),
    height: texLength(item.height),
    depth: texLength(item.depth),
    italicCorrection: texLength(item.italicCorrection),
  };
}

function mathGlueLayoutItem(
  item: NumericGeometry<TexMathGlueLayoutItem, "x" | "width" | "mu" | "stretch" | "shrink">
): TexMathGlueLayoutItem {
  return {
    ...item,
    x: texHBoxLocalX(item.x),
    width: texLength(item.width),
    mu: texMuLength(item.mu),
    stretch: texLength(item.stretch),
    shrink: texLength(item.shrink),
  };
}

function mathKernLayoutItem(
  item: NumericGeometry<TexMathKernLayoutItem, "x" | "width">
): TexMathKernLayoutItem {
  return {
    ...item,
    x: texHBoxLocalX(item.x),
    width: texLength(item.width),
  };
}

function mathRuleLayoutItem(
  item: NumericGeometry<TexMathRuleLayoutItem, "x" | "y" | "width" | "height">
): TexMathRuleLayoutItem {
  return {
    ...item,
    x: texHBoxLocalX(item.x),
    y: texHBoxLocalY(item.y),
    width: texLength(item.width),
    height: texLength(item.height),
  };
}

function mathMiddleDelimiterLayoutItem(
  item: NumericGeometry<TexMathMiddleDelimiterLayoutItem, "x" | "width">
): TexMathMiddleDelimiterLayoutItem {
  return {
    ...item,
    x: texHBoxLocalX(item.x),
    width: texLength(item.width),
  };
}

function mathChildHListLayoutItem(
  item: NumericGeometry<
    TexMathChildHListLayoutItem,
    "x" | "y" | "width" | "height" | "depth"
  >
): TexMathChildHListLayoutItem {
  return {
    ...item,
    x: texHBoxLocalX(item.x),
    y: texHBoxLocalY(item.y),
    width: texLength(item.width),
    height: texLength(item.height),
    depth: texLength(item.depth),
  };
}

function mathHList(
  hlist: NumericGeometry<TexMathHList, "width" | "height" | "depth">
): TexMathHList {
  return {
    ...hlist,
    width: texLength(hlist.width),
    height: texLength(hlist.height),
    depth: texLength(hlist.depth),
  };
}

type NumericMathHListItem =
  | Parameters<typeof mathGlyphLayoutItem>[0]
  | Parameters<typeof mathGlueLayoutItem>[0]
  | Parameters<typeof mathKernLayoutItem>[0]
  | Parameters<typeof mathRuleLayoutItem>[0]
  | Parameters<typeof mathMiddleDelimiterLayoutItem>[0]
  | Parameters<typeof mathChildHListLayoutItem>[0];

function mathLayoutItem(item: Parameters<typeof mathGlyphLayoutItem>[0]): TexMathGlyphLayoutItem;
function mathLayoutItem(item: Parameters<typeof mathGlueLayoutItem>[0]): TexMathGlueLayoutItem;
function mathLayoutItem(item: Parameters<typeof mathKernLayoutItem>[0]): TexMathKernLayoutItem;
function mathLayoutItem(item: Parameters<typeof mathRuleLayoutItem>[0]): TexMathRuleLayoutItem;
function mathLayoutItem(item: Parameters<typeof mathMiddleDelimiterLayoutItem>[0]): TexMathMiddleDelimiterLayoutItem;
function mathLayoutItem(item: Parameters<typeof mathChildHListLayoutItem>[0]): TexMathChildHListLayoutItem;
function mathLayoutItem(item: NumericMathHListItem): TexMathHListItem;
function mathLayoutItem(item: NumericMathHListItem): TexMathHListItem {
  switch (item.kind) {
    case "glyph":
      return mathGlyphLayoutItem(item);
    case "glue":
      return mathGlueLayoutItem(item);
    case "kern":
      return mathKernLayoutItem(item);
    case "rule":
      return mathRuleLayoutItem(item);
    case "middle-delimiter":
      return mathMiddleDelimiterLayoutItem(item);
    case "hlist":
      return mathChildHListLayoutItem(item);
  }
}

export interface TexMathLayoutOptions {
  readonly style?: TexMathStyle;
  readonly cramped?: boolean;
  readonly fontProfile?: TexMathFontProfile;
  readonly baseAtPt?: number;
  readonly alphabet?: TexMathAlphabetCommand;
  readonly allowMiddleDelimiters?: boolean;
  readonly suppressAmsNestedAccentAdjustment?: boolean;
}

export interface TexMathLayoutError {
  readonly message: string;
  readonly sourceSpan: TexMathSourceSpan;
}

export type TexMathLayoutResult =
  | {
      readonly supported: true;
      readonly hlist: TexMathHList;
      readonly errors: readonly TexMathLayoutError[];
    }
  | {
      readonly supported: false;
      readonly hlist: null;
      readonly errors: readonly TexMathLayoutError[];
    };

export interface ResolvedMathGlyph {
  readonly kind: "glyph";
  readonly family: TexMathFontFamily | "alphabet";
  readonly font: ResolvedTexFont;
  readonly code: number;
  readonly text: string;
  readonly xOffset: TexHBoxOffsetX;
  readonly yOffset: TexHBoxOffsetY;
  readonly advance: TexLength;
  readonly sourceSpan: TexMathSourceSpan;
  readonly sourceCharacterSpans?: readonly TexMathSourceSpan[];
}

type MathGlyphSpec = {
  readonly kind?: "glyph";
  readonly family: TexMathFontFamily;
  readonly code: number;
  readonly xOffset?: number;
  readonly yOffset?: number;
  readonly advance?: number;
} | {
  readonly kind: "kern";
  readonly width: number;
  readonly xOffset?: number;
};

type ResolvedMathSymbolPart = ResolvedMathGlyph | {
  readonly kind: "kern";
  readonly width: TexLength;
  readonly xOffset: TexHBoxOffsetX;
  readonly sourceSpan: TexMathSourceSpan;
};

function resolvedMathGlyph(glyph: Omit<ResolvedMathGlyph, "xOffset" | "yOffset" | "advance"> & {
  readonly xOffset: number;
  readonly yOffset: number;
  readonly advance: number;
}): ResolvedMathGlyph {
  return {
    ...glyph,
    xOffset: texHBoxOffsetX(glyph.xOffset),
    yOffset: texHBoxOffsetY(glyph.yOffset),
    advance: texLength(glyph.advance),
  };
}

function resolvedMathKern(kern: {
  readonly kind: "kern";
  readonly width: number;
  readonly xOffset: number;
  readonly sourceSpan: TexMathSourceSpan;
}): Extract<ResolvedMathSymbolPart, { readonly kind: "kern" }> {
  return {
    ...kern,
    width: texLength(kern.width),
    xOffset: texHBoxOffsetX(kern.xOffset),
  };
}

const TEX_SCRIPT_SPACE_PT = 0.5;
const TEX_NULL_DELIMITER_SPACE_PT = 1.2;
const TEX_LATEX_STRUT_HEIGHT_PT = 8.39996;
const TEX_LATEX_STRUT_DEPTH_PT = 3.60004;
const TEX_LATEX_ARRAY_RULE_WIDTH_PT = 0.4;
const TEX_LATEX_DOUBLE_RULE_SEP_PT = 2;
const TEX_LATEX_FBOX_RULE_PT = 0.4;
const TEX_LATEX_FBOX_SEP_PT = 3;
const TEX_AMSMATH_MULTIDOT_LIMIT_CORRECTION_PT = 0.014;
const TEX_AMSOPN_VARLIM_ARROW_DEPTH_EX_CORRECTION = 0.4253;
const TEX_DELIMITER_FACTOR = 901;
const TEX_DELIMITER_SHORTFALL_PT = 5;
const TEX_SP_PER_PT = 65536;
const TEX_DEFAULT_SKEW_CHAR = 127;

interface TexMathAtomLayout {
  readonly items: readonly TexMathHListItem[];
  readonly width: TexLength;
  readonly height: TexLength;
  readonly depth: TexLength;
  readonly italicCorrection: TexLength;
  readonly isCharacterNucleus: boolean;
  /** Script attachment can differ from the painted dimensions of a box. */
  readonly scriptAttachment?: {
    readonly shiftBasis: "character" | "box";
    readonly advance?: TexLength;
    readonly superscriptOffset?: TexLength;
  };
  readonly sourceSpan: TexMathSourceSpan;
}

interface TexMathDelimiterLayout {
  readonly items: readonly TexMathGlyphLayoutItem[];
  readonly width: TexLength;
  readonly height: TexLength;
  readonly depth: TexLength;
}

type NumericMathAtomLayout = Omit<
  TexMathAtomLayout,
  | "width"
  | "height"
  | "depth"
  | "italicCorrection"
  | "scriptAttachment"
> & {
  readonly width: number;
  readonly height: number;
  readonly depth: number;
  readonly italicCorrection: number;
  readonly scriptAttachment?: {
    readonly shiftBasis: "character" | "box";
    readonly advance?: number;
    readonly superscriptOffset?: number;
  };
};

function mathAtomLayout(layout: NumericMathAtomLayout): TexMathAtomLayout {
  const {
    width,
    height,
    depth,
    italicCorrection,
    scriptAttachment,
    ...rest
  } = layout;
  return {
    ...rest,
    width: texLength(width),
    height: texLength(height),
    depth: texLength(depth),
    italicCorrection: texLength(italicCorrection),
    ...(scriptAttachment && { scriptAttachment: {
      shiftBasis: scriptAttachment.shiftBasis,
      ...(scriptAttachment.advance !== undefined && { advance: texLength(scriptAttachment.advance) }),
      ...(scriptAttachment.superscriptOffset !== undefined && { superscriptOffset: texLength(scriptAttachment.superscriptOffset) }),
    } }),
  };
}

function mathDelimiterLayout(
  layout: NumericGeometry<TexMathDelimiterLayout, "width" | "height" | "depth">
): TexMathDelimiterLayout {
  return {
    ...layout,
    width: texLength(layout.width),
    height: texLength(layout.height),
    depth: texLength(layout.depth),
  };
}

export function layoutTexMathList(
  list: TexMathList,
  options: TexMathLayoutOptions = {}
): TexMathLayoutResult {
  try {
    return layoutTexMathListContents(list, options);
  } catch (error) {
    if (!(error instanceof TexMathAssemblyLimitError)) throw error;
    return { supported: false, hlist: null, errors: [{ message: error.message, sourceSpan: error.sourceSpan }] };
  }
}

function layoutTexMathListContents(list: TexMathList, options: TexMathLayoutOptions): TexMathLayoutResult {
  const style = options.style ?? "text";
  const cramped = options.cramped ?? false;
  let currentStyle = style;
  let currentCramped = cramped;
  const fontProfile = options.fontProfile ?? resolveDefaultTexMathFontProfileForList(list);
  const baseAtPt = texLength(options.baseAtPt ?? 10);
  const alphabet = options.alphabet;
  const suppressAmsNestedAccentAdjustment = options.suppressAmsNestedAccentAdjustment === true;
  let currentAlphabet = alphabet;
  const ordNoads = prepareOrdNoads(list, fontProfile, style, baseAtPt, alphabet);
  const spaced = spaceTexMathList(ordNoads.list, { style });
  const items: TexMathHListItem[] = [];
  const errors: TexMathLayoutError[] = [];
  let cursor = 0;
  let height = 0;
  let depth = 0;
  let atomIndex = 0;

  for (const item of spaced.items) {
    if (item.kind === "resolved-glue") {
      const textSpace = item.fixedTextSpace === true
        ? texMathTextSpaceWidth(fontProfile, baseAtPt)
        : null;
      const width = textSpace ?? muToPt(fontProfile, currentStyle, baseAtPt, item.mu);
      const stretch = textSpace !== null ? 0 : muToPt(fontProfile, currentStyle, baseAtPt, item.stretchMu);
      const shrink = textSpace !== null ? 0 : muToPt(fontProfile, currentStyle, baseAtPt, item.shrinkMu);
      items.push(mathLayoutItem({
        kind: "glue",
        x: roundTexPt(cursor),
        width,
        mu: item.mu,
        stretch,
        shrink,
        source: item.source,
        sourceSpan: item.sourceSpan,
      }));
      cursor = roundTexPt(cursor + width);
      continue;
    }
    if (item.kind === "kern") {
      const width = item.command === "kern"
        ? roundTexPt(item.widthPt)
        : muToPt(fontProfile, currentStyle, baseAtPt, item.mu);
      items.push(mathLayoutItem({
        kind: "kern",
        x: roundTexPt(cursor),
        width,
        reason: "explicit-kern",
        sourceSpan: item.sourceSpan,
      }));
      cursor = roundTexPt(cursor + width);
      continue;
    }
    if (item.kind === "skip-glue") {
      const width = item.command === "hskip"
        ? roundTexPt(item.widthPt)
        : muToPt(fontProfile, currentStyle, baseAtPt, item.mu);
      const stretch = item.command === "hskip"
        ? roundTexPt(item.stretchPt ?? 0)
        : muToPt(fontProfile, currentStyle, baseAtPt, item.stretchMu ?? 0);
      const shrink = item.command === "hskip"
        ? roundTexPt(item.shrinkPt ?? 0)
        : muToPt(fontProfile, currentStyle, baseAtPt, item.shrinkMu ?? 0);
      items.push(mathLayoutItem({
        kind: "glue",
        x: roundTexPt(cursor),
        width,
        mu: item.command === "mskip" ? item.mu : 0,
        stretch,
        shrink,
        source: "explicit",
        sourceSpan: item.sourceSpan,
      }));
      cursor = roundTexPt(cursor + width);
      continue;
    }
    if (item.kind === "style-change") {
      currentStyle = item.style;
      currentCramped = false;
      continue;
    }
    if (item.kind === "alphabet-change") {
      currentAlphabet = item.alphabet;
      continue;
    }
    if (item.kind === "penalty") {
      continue;
    }
    if (item.kind === "middle-delimiter") {
      if (options.allowMiddleDelimiters === true) {
        items.push(mathLayoutItem({
          kind: "middle-delimiter",
          delimiter: item.delimiter,
          x: roundTexPt(cursor),
          width: 0,
          commandSourceSpan: item.commandSourceSpan,
          delimiterSourceSpan: item.delimiterSourceSpan,
          sourceSpan: item.sourceSpan,
        }));
      } else {
        errors.push({
          message: "Unsupported TeX math item \\middle.",
          sourceSpan: item.sourceSpan,
        });
      }
      continue;
    }
    if (item.kind === "unsupported") {
      errors.push({
        message: `Unsupported TeX math item ${item.command}.`,
        sourceSpan: item.sourceSpan,
      });
      continue;
    }
    // Spacing recursively normalizes Bin classes. Recursive layout still
    // needs the authored nested lists for parsing-time group eligibility.
    // Macro-generated noads can share one source span, so match by order.
    const atom = { ...(ordNoads.atoms[atomIndex++] ?? item), atomClass: item.atomClass };
    const atomLayout = layoutAtom(
      atom,
      fontProfile,
      currentStyle,
      currentCramped,
      baseAtPt,
      currentAlphabet,
      suppressAmsNestedAccentAdjustment,
      atom.nucleus.kind === "glyph" && ordNoads.suppressItalic.has(atom.nucleus),
      atom.nucleus.kind === "glyph" ? ordNoads.glyphs.get(atom.nucleus) : undefined
    );
    if (!atomLayout) {
      const bmExtensionFallback = item.nucleus.kind === "alphabet" && item.nucleus.alphabet === "bm" &&
        item.nucleus.list.items.some((child) => child.kind === "atom" && child.nucleus.kind === "operator" &&
          child.nucleus.command !== "lim");
      errors.push({
        message: bmExtensionFallback
          ? "The bm package's synthetic pmb fallback for extension operators is not supported."
          : "Only simple glyph math atoms are supported by the initial math hlist layout.",
        sourceSpan: item.sourceSpan,
      });
      continue;
    }
    for (const atomItem of atomLayout.items) {
      items.push(offsetMathLayoutItem(atomItem, texHBoxOffsetX(cursor)));
    }
    cursor = roundTexPt(cursor + atomLayout.width);
    const pairKern = atom.nucleus.kind === "glyph" ? ordNoads.kerns.get(atom.nucleus) : undefined;
    if (pairKern) {
      items.push(mathKernLayoutItem({ kind: "kern", x: cursor, ...pairKern, reason: "text-kern" }));
      cursor = roundTexPt(cursor + pairKern.width);
    }
    height = Math.max(height, atomLayout.height);
    depth = Math.max(depth, atomLayout.depth);
  }

  if (errors.length > 0) {
    return {
      supported: false,
      hlist: null,
      errors,
    };
  }

  const hlist = mathHList({
    kind: "math-hlist",
    style,
    atPt: texLength(fontProfile.resolveMathStyleAtPt(style, baseAtPt)),
    width: roundTexPt(cursor),
    height: roundTexPt(height),
    depth: roundTexPt(depth),
    sourceSpan: list.sourceSpan,
    items,
  });
  return {
    supported: true,
    hlist,
    errors: [],
  };
}

export function setTexMathHListWidth(
  hlist: TexMathHList,
  targetWidth: TexLength
): TexMathHList {
  if (!Number.isFinite(targetWidth)) {
    return hlist;
  }
  const roundedTargetWidth = roundTexPt(targetWidth);
  const delta = roundTexPt(roundedTargetWidth - hlist.width);
  if (delta === 0) {
    return hlist.width === roundedTargetWidth
      ? hlist
      : { ...hlist, width: texLength(roundedTargetWidth) };
  }
  const sign = delta > 0 ? "stretch" : "shrink";
  const total = hlist.items.reduce((sum, item) => {
    if (item.kind !== "glue") {
      return sum;
    }
    return sum + Math.max(0, sign === "stretch" ? item.stretch : item.shrink);
  }, 0);
  if (total <= 0) {
    return { ...hlist, width: texLength(roundedTargetWidth) };
  }
  const ratio = sign === "stretch"
    ? delta / total
    : Math.min(-delta / total, 1);
  let offset = texHBoxOffsetX(0);
  const items = hlist.items.map((item): TexMathHListItem => {
    if (item.kind === "middle-delimiter") {
      return mathMiddleDelimiterLayoutItem({
        ...item,
        x: texHBoxLocalX(roundTexPt(offsetTexHBoxLocalX(item.x, offset))),
        width: 0,
      });
    }
    const shifted = mathLayoutItem({
      ...item,
      x: texHBoxLocalX(roundTexPt(offsetTexHBoxLocalX(item.x, offset))),
    });
    if (item.kind !== "glue") {
      return shifted;
    }
    const adjustment = (sign === "stretch" ? item.stretch : 0 - item.shrink) * ratio;
    const adjustedWidth = roundTexPt(item.width + adjustment);
    offset = texHBoxOffsetX(roundTexPt(offset + adjustedWidth - item.width));
    return mathGlueLayoutItem({
      ...item,
      x: shifted.x,
      width: adjustedWidth,
    });
  });
  return mathHList({
    ...hlist,
    width: roundedTargetWidth,
    items,
  });
}

const amsMathWithoutAmsFonts: TexMathFontProfile = {
  ...luaLatexAmsMathFontProfile,
  preamble: [String.raw`\usepackage{amsmath}`],
  amsWideAccents: false,
};

export function resolveDefaultTexMathFontProfileForList(list: TexMathList): TexMathFontProfile {
  if (texMathListNeedsAmsFonts(list)) return luaLatexAmsMathFontProfile;
  return texMathListNeedsAmsMath(list) ? amsMathWithoutAmsFonts : defaultTexMathFontProfile;
}

/** Package context belongs to the complete formula, including nested math. */
function texMathListNeedsAmsFonts(list: TexMathList): boolean {
  const pending: unknown[] = [list];
  const corners = new Set(["ulcorner", "urcorner", "llcorner", "lrcorner"]);
  while (pending.length > 0) {
    const value = pending.pop();
    if (Array.isArray(value)) {
      for (const field of value as unknown[]) pending.push(field);
    } else if (isObjectRecord(value)) {
      if (value.kind === "alphabet" && ["mathbb", "mathfrak", "boldmathfrak"].includes(String(value.alphabet))) return true;
      if (value.kind === "glyph" && typeof value.text === "string" &&
        texMathSymbolDeclaration(value.text.replace(/^\\/u, ""))?.requiredLatexPackage === "amssymb") return true;
      if ((value.kind === "left-right" && [value.leftDelimiter, value.rightDelimiter].some(delimiter => corners.has(String(delimiter)))) ||
        (value.kind === "sized-delimiter" && corners.has(String(value.delimiter)))) return true;
      if (value.kind === "math" && typeof value.content === "string") pending.push(parseTexMath(value.content).list);
      for (const field of Object.values(value)) if (field && typeof field === "object") pending.push(field);
    }
  }
  return false;
}

function texMathListNeedsAmsMath(list: TexMathList): boolean {
  return list.items.some((item) => {
    if (item.kind === "unsupported") {
      return false;
    }
    if (item.kind !== "atom") {
      return false;
    }
    return texMathAtomNeedsAmsMath(item);
  });
}

function texMathAtomNeedsAmsMath(atom: TexMathAtom): boolean {
  return texMathNucleusNeedsAmsMath(atom.nucleus) ||
    (atom.subscript ? texMathListNeedsAmsMath(atom.subscript.list) : false) ||
    (atom.superscript ? texMathListNeedsAmsMath(atom.superscript.list) : false);
}

function texMathNucleusNeedsAmsMath(nucleus: TexMathNucleus): boolean {
  if (nucleus.kind === "glyph" && amsMathSymbolCommand(nucleus.text)) {
    return true;
  }
  if (nucleus.kind === "text") {
    return texMathTextNucleusNeedsAmsMath(nucleus);
  }
  if (
    nucleus.kind === "aligned" ||
    nucleus.kind === "matrix" ||
    nucleus.kind === "substack" ||
    nucleus.kind === "subarray" ||
    nucleus.kind === "sideset" ||
    nucleus.kind === "cases" ||
    nucleus.kind === "smallmatrix" ||
    nucleus.kind === "operator-name" ||
    nucleus.kind === "extensible-arrow"
  ) {
    return true;
  }
  if (nucleus.kind === "array") {
    return nucleus.rows.some((row) =>
      row.cells.some((cell) => texMathListNeedsAmsMath(cell.list))
    );
  }
  if (nucleus.kind === "list") {
    if (nucleus.role === "ellipsis") {
      return true;
    }
    return texMathListNeedsAmsMath(nucleus.list);
  }
  if (nucleus.kind === "fraction") {
    if (
      amsMathDelimiter(nucleus.leftDelimiter) ||
      amsMathDelimiter(nucleus.rightDelimiter)
    ) {
      return true;
    }
    if (nucleus.leftDelimiter !== undefined || nucleus.rightDelimiter !== undefined || nucleus.style !== undefined) {
      return true;
    }
    return texMathListNeedsAmsMath(nucleus.numerator) || texMathListNeedsAmsMath(nucleus.denominator);
  }
  if (nucleus.kind === "radical") {
    return (nucleus.degree ? texMathListNeedsAmsMath(nucleus.degree) : false) ||
      texMathListNeedsAmsMath(nucleus.radicand);
  }
  if (nucleus.kind === "line") {
    return texMathListNeedsAmsMath(nucleus.body);
  }
  if (nucleus.kind === "brace") {
    return texMathListNeedsAmsMath(nucleus.body);
  }
  if (nucleus.kind === "smash") {
    return texMathListNeedsAmsMath(nucleus.body);
  }
  if (nucleus.kind === "phantom") {
    return texMathListNeedsAmsMath(nucleus.body);
  }
  if (nucleus.kind === "shift-box") {
    return texMathListNeedsAmsMath(nucleus.body);
  }
  if (nucleus.kind === "vcenter") {
    return texMathListNeedsAmsMath(nucleus.body);
  }
  if (nucleus.kind === "accent") {
    return nucleus.command === "dddot" ||
      nucleus.command === "ddddot" ||
      texMathListNeedsAmsMath(nucleus.base);
  }
  if (nucleus.kind === "alphabet") {
    return texMathListNeedsAmsMath(nucleus.list);
  }
  if (nucleus.kind === "left-right") {
    if (amsMathDelimiter(nucleus.leftDelimiter) || amsMathDelimiter(nucleus.rightDelimiter)) {
      return true;
    }
    return texMathListNeedsAmsMath(nucleus.body);
  }
  return false;
}

function texMathTextNucleusNeedsAmsMath(nucleus: TexMathTextNucleus): boolean {
  if (nucleus.command === "text") {
    return true;
  }
  if (nucleus.parts?.some((part) =>
    part.kind === "math" && texMathListNeedsAmsMath(part.list)
  )) {
    return true;
  }
  return simpleTexInlineNodesNeedAmsMath(nucleus.nodes);
}

function simpleTexInlineNodesNeedAmsMath(
  nodes: readonly SimpleTexInlineNode[] | undefined
): boolean {
  if (!nodes) {
    return false;
  }
  return nodes.some((node) => {
    if (node.kind === "math") {
      return texMathListNeedsAmsMath(parseTexMath(node.content).list);
    }
    if (
      node.kind === "group" ||
      node.kind === "mbox" ||
      node.kind === "raisebox" ||
      node.kind === "dimension-box"
    ) {
      return simpleTexInlineNodesNeedAmsMath(node.children);
    }
    return false;
  });
}

function isTextBoxNucleusCommand(command: TexMathTextNucleus["command"]): boolean {
  return command === "mbox" ||
    command === "hbox" ||
    command === "makebox" ||
    command === "fbox" ||
    command === "framebox" ||
    command === "llap" ||
    command === "rlap";
}

function amsMathSymbolCommand(text: string): boolean {
  const command = text.startsWith("\\") ? text.slice(1) : text;
  if (texMathSymbolDeclaration(command)?.requiresAmsMathFontProfile) {
    return true;
  }
  switch (command) {
    case "approxeq":
    case "Bbbk":
    case "blacksquare":
    case "boxdot":
    case "circleddash":
    case "dasharrow":
    case "dashleftarrow":
    case "dashrightarrow":
    case "digamma":
    case "dotplus":
    case "geqslant":
    case "gtrsim":
    case "Join":
    case "leqslant":
    case "lesssim":
    case "ngeqslant":
    case "nleqslant":
    case "nVdash":
    case "square":
    case "Subset":
    case "Supset":
    case "thickapprox":
    case "thicksim":
    case "ulcorner":
    case "urcorner":
    case "llcorner":
    case "lrcorner":
    case "varnothing":
    case "Vdash":
      return true;
    default:
      return false;
  }
}

function amsMathDelimiter(delimiter: TexMathDelimiter | undefined): boolean {
  return delimiter === "ulcorner" ||
    delimiter === "urcorner" ||
    delimiter === "llcorner" ||
    delimiter === "lrcorner";
}

function layoutAtom(
  atom: TexMathAtom,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  cramped: boolean,
  baseAtPt: TexLength,
  alphabet?: TexMathAlphabetCommand,
  suppressAmsNestedAccentAdjustment = false,
  suppressTrailingItalicCorrection = false,
  ordGlyph?: ResolvedMathGlyph
): TexMathAtomLayout | null {
  let nucleus = ordGlyph && atom.nucleus.kind === "glyph"
    ? layoutGlyphNucleus(atom.nucleus, fontProfile, style, baseAtPt, alphabet, ordGlyph)
    : layoutNucleus(
    atom.nucleus,
    fontProfile,
    style,
    cramped,
    baseAtPt,
    alphabet,
    suppressAmsNestedAccentAdjustment
  );
  if (!nucleus) {
    return null;
  }

  if (nucleus.isCharacterNucleus && (atom.atomClass === "op" ||
    (atom.nucleus.kind === "list" && atom.nucleus.operator))) {
    const shift = roundTexPt((nucleus.height - nucleus.depth) / 2 - mathParameterToPt(fontProfile, "axisHeight", style, baseAtPt));
    nucleus = mathAtomLayout({ ...nucleus,
      items: nucleus.items.map(item => offsetTexMathHListItem(item, texHBoxOffsetX(0), texHBoxOffsetY(shift))),
      height: roundTexPt(Math.max(0, nucleus.height - shift)), depth: roundTexPt(Math.max(0, nucleus.depth + shift)) });
  }

  if (shouldUseOperatorLimits(atom, style)) {
    if (nucleus.isCharacterNucleus && atom.nucleus.kind === "list" && atom.nucleus.operator) {
      // TeX's make_op keeps the character's italic correction in its box width.
      nucleus = mathAtomLayout({ ...nucleus, width: roundTexPt(nucleus.width + nucleus.italicCorrection) });
    }
    return layoutOperatorLimitsAtom(atom, nucleus, fontProfile, style, cramped, baseAtPt, alphabet);
  }

  if (!atom.subscript && !atom.superscript) {
    return nucleus.isCharacterNucleus && !suppressTrailingItalicCorrection
      ? appendTrailingItalicCorrection(nucleus, nucleus.italicCorrection, nucleus.sourceSpan)
      : nucleus;
  }

  const items: TexMathHListItem[] = [...nucleus.items];
  const hasSubscript = Boolean(atom.subscript);
  const { advance, superscriptOffset } = nucleus.scriptAttachment ?? {};
  let scriptStartX: number = hasSubscript && advance !== undefined
    ? advance
    : nucleus.width;
  let atomWidth: number = scriptStartX;
  let height: number = nucleus.height;
  let depth: number = nucleus.depth;
  const delta: number = atom.subscript
    ? superscriptOffset ?? (nucleus.isCharacterNucleus ? nucleus.italicCorrection : 0)
    : 0;
  if (!atom.subscript && nucleus.isCharacterNucleus && nucleus.italicCorrection !== 0) {
    items.push(mathLayoutItem({
      kind: "kern",
      x: nucleus.width,
      width: nucleus.italicCorrection,
      reason: "italic-correction",
      sourceSpan: nucleus.sourceSpan,
    }));
    scriptStartX = roundTexPt(scriptStartX + nucleus.italicCorrection);
    atomWidth = scriptStartX;
  } else if (
    !atom.subscript &&
    atom.superscript &&
    superscriptOffset !== undefined &&
    superscriptOffset !== 0
  ) {
    items.push(mathLayoutItem({
      kind: "kern",
      x: advance ?? nucleus.width,
      width: superscriptOffset,
      reason: "italic-correction",
      sourceSpan: nucleus.sourceSpan,
    }));
  }

  const sup = atom.superscript
    ? layoutScriptList(atom.superscript.list, fontProfile, supStyle(style), cramped, baseAtPt, alphabet)
    : null;
  const sub = atom.subscript
    ? layoutScriptList(atom.subscript.list, fontProfile, subStyle(style), true, baseAtPt, alphabet)
    : null;
  if ((atom.superscript && !sup) || (atom.subscript && !sub)) {
    return null;
  }

  const baseShifts = initialScriptShifts(nucleus, style, fontProfile, baseAtPt);
  if (sup && !sub) {
    const shiftUp = superscriptShiftUp(sup, baseShifts.shiftUp, style, cramped, fontProfile, baseAtPt);
    const child = childHList("superscript", scriptStartX, 0 - shiftUp, sup, atom.superscript?.sourceSpan ?? nucleus.sourceSpan);
    items.push(child);
    atomWidth = roundTexPt(scriptStartX + child.width);
    height = Math.max(height, 0 - child.y + child.height);
    depth = Math.max(depth, child.y + child.depth);
  } else if (sub && !sup) {
    const shiftDown = subscriptShiftDown(sub, baseShifts.shiftDown, false, style, fontProfile, baseAtPt);
    const child = childHList("subscript", scriptStartX, shiftDown, sub, atom.subscript?.sourceSpan ?? nucleus.sourceSpan);
    items.push(child);
    atomWidth = roundTexPt(scriptStartX + child.width);
    height = Math.max(height, 0 - child.y + child.height);
    depth = Math.max(depth, child.y + child.depth);
  } else if (sup && sub) {
    const shifts = combinedScriptShifts(sup, sub, baseShifts, style, cramped, fontProfile, baseAtPt);
    const supChild = childHList("superscript", roundTexPt(scriptStartX + delta), 0 - shifts.shiftUp, sup, atom.superscript?.sourceSpan ?? nucleus.sourceSpan);
    const subChild = childHList("subscript", scriptStartX, shifts.shiftDown, sub, atom.subscript?.sourceSpan ?? nucleus.sourceSpan);
    items.push(supChild, subChild);
    atomWidth = roundTexPt(scriptStartX + Math.max(delta + sup.width, sub.width));
    height = Math.max(height, 0 - supChild.y + supChild.height, 0 - subChild.y + subChild.height);
    depth = Math.max(depth, supChild.y + supChild.depth, subChild.y + subChild.depth);
  }

  return mathAtomLayout({
    items,
    width: atomWidth,
    height: roundTexPt(height),
    depth: roundTexPt(Math.max(0, depth)),
    italicCorrection: nucleus.italicCorrection,
    isCharacterNucleus: nucleus.isCharacterNucleus,
    sourceSpan: nucleus.sourceSpan,
  });
}

/**
 * tex.web's make_ord runs before inter-noad spacing. Only the left noad
 * must be ordinary and script-free; the right can be Ord through Punct
 * and retain its scripts. Math text characters suppress italic correction
 * only in fonts with nonzero interword space. Zero-space math fonts keep it.
 * Generated ligatures use TeX's ordinary collapsing operation; scripts
 * from the right noad move to the replacement character.
 */
function prepareOrdNoads(
  list: TexMathList,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  baseAtPt: TexLength,
  alphabet?: TexMathAlphabetCommand
) {
  const authoredItems = list.items.map((item) => {
    // math_group simplifies on every closing brace, before an isolated
    // Bin can become Ord. Inspect original child classes at every level.
    if (item.kind !== "atom" || item.nucleus.kind !== "list") return item;
    let nucleus: TexMathNucleus = item.nucleus;
    while (nucleus.kind === "list") {
      if (nucleus.leadingKern !== undefined || nucleus.operator) return item;
      const child: TexMathItem | undefined = nucleus.list.items[0];
      if (nucleus.list.items.length !== 1 || child?.kind !== "atom" || child.atomClass !== "ord" ||
        child.subscript || child.superscript) return item;
      nucleus = child.nucleus;
    }
    return nucleus.kind === "glyph" ? { ...item, nucleus } : item;
  });
  const normalized = normalizeTexMathAtomClasses({ ...list, items: authoredItems });
  const items: TexMathItem[] = normalized.items.map((item, index) => {
    // Normalize this list's classes without replacing original nested IR.
    const authored = requireArrayValue(authoredItems, index);
    return item.kind === "atom" && authored.kind === "atom"
      ? { ...authored, atomClass: item.atomClass } : item;
  });
  const glyphs = new WeakMap<TexMathGlyphNucleus, ResolvedMathGlyph>();
  const suppressItalic = new WeakSet<TexMathGlyphNucleus>();
  const kerns = new WeakMap<TexMathGlyphNucleus, { width: TexLength; sourceSpan: TexMathSourceSpan }>();
  let activeStyle = style;
  let activeAlphabet = alphabet;
  const singleGlyph = (nucleus: TexMathGlyphNucleus): ResolvedMathGlyph | undefined => {
    const override = glyphs.get(nucleus);
    if (override) return override;
    const parts = resolveMathSymbolParts(nucleus, fontProfile, activeStyle, baseAtPt, activeAlphabet);
    const first = parts[0];
    return parts.length === 1 && first?.kind === "glyph" ? first : undefined;
  };
  for (let index = 0; index < items.length; index += 1) {
    const atom = requireArrayValue(items, index);
    if (atom.kind === "style-change") { activeStyle = atom.style; continue; }
    if (atom.kind === "alphabet-change") { activeAlphabet = atom.alphabet; continue; }
    const next = items[index + 1];
    if (atom.kind !== "atom" || atom.atomClass !== "ord" || atom.subscript || atom.superscript ||
      atom.nucleus.kind !== "glyph" || next?.kind !== "atom" || next.atomClass === "inner" ||
      next.nucleus.kind !== "glyph" || atom.sourceSpan.end > next.sourceSpan.start) continue;
    const left = singleGlyph(atom.nucleus);
    const right = singleGlyph(next.nucleus);
    if (!left || left.family !== right?.family || left.font.id !== right.font.id ||
      left.font.atPt !== right.font.atPt) continue;
    const rule = left.font.data.ligKerns.find((entry) => entry[1] === left.code && entry[2] === right.code);
    if (rule?.[0] === "lig") {
      const sourceSpan = { start: atom.nucleus.sourceSpan.start, end: next.nucleus.sourceSpan.end };
      const nucleus: TexMathGlyphNucleus = { kind: "glyph", text: left.text + right.text, sourceSpan };
      const metric = requiredCharMetric(left.font, rule[3]);
      glyphs.set(nucleus, { ...left, code: rule[3], text: nucleus.text, sourceSpan,
        sourceCharacterSpans: [...left.sourceCharacterSpans ?? [left.sourceSpan], ...right.sourceCharacterSpans ?? [right.sourceSpan]],
        advance: tfmToPt(left.font, metric.width) });
      items[index] = { ...atom, nucleus,
        ...(next.subscript !== undefined ? { subscript: next.subscript } : {}),
        ...(next.superscript !== undefined ? { superscript: next.superscript } : {}),
        sourceSpan: { start: atom.sourceSpan.start, end: next.sourceSpan.end } };
      items.splice(index + 1, 1);
      index -= 1; // TeX restarts on the replacement, permitting ff+i -> ffi.
      continue;
    }
    if (left.font.data.fontdimen.space !== 0) suppressItalic.add(atom.nucleus);
    if (rule?.[0] === "kern") kerns.set(atom.nucleus, {
      width: texLength(roundTexPt(tfmToPt(left.font, rule[3]))),
      sourceSpan: { start: atom.nucleus.sourceSpan.end, end: next.nucleus.sourceSpan.start },
    });
  }
  const atoms = items.filter((item): item is TexMathAtom => item.kind === "atom");
  return { list: { ...list, items }, glyphs, suppressItalic, kerns, atoms };
}

function shouldUseOperatorLimits(
  atom: TexMathAtom,
  style: TexMathStyle
): boolean {
  if (!atom.subscript && !atom.superscript) {
    return false;
  }
  if (atom.nucleus.kind === "alphabet" && atom.nucleus.alphabet === "bm" && atom.nucleus.list.items.length === 1) {
    const inner = atom.nucleus.list.items[0];
    if (inner?.kind === "atom" && !inner.subscript && !inner.superscript) {
      return shouldUseOperatorLimits({
        ...inner,
        ...(atom.subscript !== undefined ? { subscript: atom.subscript } : {}),
        ...(atom.superscript !== undefined ? { superscript: atom.superscript } : {}),
        ...(atom.limits !== undefined ? { limits: atom.limits } : {}),
      }, style);
    }
  }
  if (atom.nucleus.kind !== "operator" && atom.nucleus.kind !== "operator-name" && atom.limits === undefined) {
    return false;
  }
  const limits = atom.limits ?? (
    atom.nucleus.kind === "operator"
      ? defaultOperatorLimits(atom.nucleus.command)
      : "nolimits"
  );
  if (limits === "nolimits") {
    return false;
  }
  return limits === "limits" || style === "display";
}

function defaultOperatorLimits(command: TexMathOperatorCommand): TexMathOperatorLimits {
  if (
    command === "int" ||
    command === "oint" ||
    command === "idotsint" ||
    command === "iint" ||
    command === "iiint" ||
    command === "iiiint"
  ) {
    return "nolimits";
  }
  return "display";
}

function layoutOperatorLimitsAtom(
  atom: TexMathAtom,
  nucleus: TexMathAtomLayout,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  cramped: boolean,
  baseAtPt: TexLength,
  alphabet?: TexMathAlphabetCommand
): TexMathAtomLayout | null {
  const sup = atom.superscript
    ? layoutLimitList(atom.superscript.list, fontProfile, supStyle(style), cramped, baseAtPt, alphabet)
    : null;
  const sub = atom.subscript
    ? layoutLimitList(atom.subscript.list, fontProfile, subStyle(style), true, baseAtPt, alphabet)
    : null;
  if ((atom.superscript && !sup) || (atom.subscript && !sub)) {
    return null;
  }

  const width = roundTexPt(Math.max(nucleus.width, sup?.width ?? 0, sub?.width ?? 0));
  const delta = nucleus.italicCorrection;
  const operatorX = roundTexPt((width - nucleus.width) / 2);
  const items: TexMathHListItem[] = nucleus.items.map((item) =>
    offsetMathLayoutItem(item, texHBoxOffsetX(operatorX))
  );
  let height: number = nucleus.height;
  let depth: number = nucleus.depth;

  if (sup) {
    const shiftUp = roundTexPt(Math.max(
      mathExtensionParameterToPt(fontProfile, "bigOpSpacing3", style, baseAtPt) - sup.depth,
      mathExtensionParameterToPt(fontProfile, "bigOpSpacing1", style, baseAtPt)
    ));
    const child = childHList(
      "limit-superscript",
      (width - sup.width) / 2 + delta / 2,
      -(nucleus.height + shiftUp + sup.depth),
      sup,
      atom.superscript?.sourceSpan ?? nucleus.sourceSpan
    );
    items.unshift(child);
    height = roundTexPt(nucleus.height +
      mathExtensionParameterToPt(fontProfile, "bigOpSpacing5", style, baseAtPt) +
      sup.height +
      sup.depth +
      shiftUp);
  }

  if (sub) {
    const shiftDown = roundTexPt(Math.max(
      mathExtensionParameterToPt(fontProfile, "bigOpSpacing4", style, baseAtPt) - sub.height,
      mathExtensionParameterToPt(fontProfile, "bigOpSpacing2", style, baseAtPt)
    ));
    const child = childHList(
      "limit-subscript",
      (width - sub.width) / 2 - delta / 2,
      nucleus.depth + shiftDown + sub.height,
      sub,
      atom.subscript?.sourceSpan ?? nucleus.sourceSpan
    );
    items.push(child);
    depth = roundTexPt(nucleus.depth +
      shiftDown +
      sub.height +
      sub.depth +
      mathExtensionParameterToPt(fontProfile, "bigOpSpacing5", style, baseAtPt));
  }

  return mathAtomLayout({
    items,
    width,
    height: roundTexPt(height),
    depth: roundTexPt(Math.max(0, depth)),
    italicCorrection: 0,
    isCharacterNucleus: false,
    sourceSpan: atom.sourceSpan,
  });
}

/** Fresh math formulas reset family switches but retain the math version. */
function freshFormulaAlphabet(alphabet: TexMathAlphabetCommand | undefined): TexMathAlphabetCommand | undefined {
  return alphabet === "bm" || alphabet === "boldsymbol" ? alphabet
    : alphabet?.startsWith("bold") ? "boldsymbol" : undefined;
}

function layoutNucleus(
  nucleus: TexMathNucleus,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  cramped: boolean,
  baseAtPt: TexLength,
  alphabet?: TexMathAlphabetCommand,
  suppressAmsNestedAccentAdjustment = false
): TexMathAtomLayout | null {
  if (nucleus.kind === "glyph") {
    return layoutGlyphNucleus(nucleus, fontProfile, style, baseAtPt, alphabet);
  }
  if (nucleus.kind === "sized-delimiter") {
    return layoutSizedDelimiterNucleus(nucleus, fontProfile, style, baseAtPt);
  }
  if (nucleus.kind === "list") {
    if (nucleus.leadingKern === undefined) {
      const unwrapped = layoutSingleAtomGroupNucleus(nucleus.list, fontProfile, style, cramped, baseAtPt, alphabet, nucleus.operator === true);
      if (unwrapped) {
        return mathAtomLayout({
          ...unwrapped,
          sourceSpan: nucleus.sourceSpan,
        });
      }
    }
    const result = layoutTexMathList(nucleus.list, { fontProfile, style, cramped, baseAtPt, ...(alphabet !== undefined ? { alphabet: alphabet } : {}) });
    if (!result.supported) {
      return null;
    }
    if (nucleus.leadingKern !== undefined) {
      const leadingKern = roundTexPt(nucleus.leadingKern);
      return mathAtomLayout({
        items: [
          mathLayoutItem({
            kind: "kern",
            x: 0,
            width: leadingKern,
            reason: "operator-kern",
            sourceSpan: nucleus.sourceSpan,
          }),
          ...result.hlist.items.map((item) =>
            offsetMathLayoutItem(item, texHBoxOffsetX(leadingKern))
          ),
        ],
        width: roundTexPt(leadingKern + result.hlist.width),
        height: result.hlist.height,
        depth: result.hlist.depth,
        italicCorrection: 0,
        isCharacterNucleus: false,
        sourceSpan: nucleus.sourceSpan,
      });
    }
    const child = childHList("nucleus", 0, 0, result.hlist, nucleus.sourceSpan);
    return mathAtomLayout({
      items: [child],
      width: child.width,
      height: child.height,
      depth: child.depth,
      italicCorrection: 0,
      isCharacterNucleus: false,
      sourceSpan: nucleus.sourceSpan,
    });
  }
  if (nucleus.kind === "fraction") {
    return layoutFractionNucleus(nucleus, fontProfile, style, cramped, baseAtPt, alphabet);
  }
  if (nucleus.kind === "radical") {
    return layoutRadicalNucleus(nucleus, fontProfile, style, cramped, baseAtPt, alphabet);
  }
  if (nucleus.kind === "boxed") {
    return layoutBoxedNucleus(nucleus, fontProfile, baseAtPt, freshFormulaAlphabet(alphabet));
  }
  if (nucleus.kind === "smash") {
    return layoutSmashNucleus(nucleus, fontProfile, style, cramped, baseAtPt, freshFormulaAlphabet(alphabet));
  }
  if (nucleus.kind === "phantom") {
    return layoutPhantomNucleus(nucleus, fontProfile, style, cramped, baseAtPt, freshFormulaAlphabet(alphabet));
  }
  if (nucleus.kind === "shift-box") {
    return layoutShiftBoxNucleus(nucleus, fontProfile, style, cramped, baseAtPt, alphabet);
  }
  if (nucleus.kind === "vcenter") {
    return layoutVCenterNucleus(nucleus, fontProfile, style, cramped, baseAtPt, alphabet);
  }
  if (nucleus.kind === "rule") {
    return layoutRuleNucleus(nucleus);
  }
  if (nucleus.kind === "line") {
    return layoutLineNucleus(nucleus, fontProfile, style, cramped, baseAtPt, alphabet);
  }
  if (nucleus.kind === "var-limit") {
    return layoutVarLimitNucleus(nucleus, fontProfile, style, baseAtPt, alphabet);
  }
  if (nucleus.kind === "brace") {
    return layoutBraceNucleus(nucleus, fontProfile, baseAtPt, alphabet);
  }
  if (nucleus.kind === "vertical-dots" || nucleus.kind === "diagonal-dots") {
    return layoutVerticalDotsNucleus(nucleus, fontProfile, style, baseAtPt);
  }
  if (nucleus.kind === "accent") {
    return layoutAccentNucleus(
      nucleus,
      fontProfile,
      style,
      cramped,
      baseAtPt,
      alphabet,
      suppressAmsNestedAccentAdjustment
    );
  }
  if (nucleus.kind === "alphabet") {
    return layoutAlphabetNucleus(nucleus, fontProfile, style, cramped, baseAtPt, alphabet);
  }
  if (nucleus.kind === "text") {
    return layoutTextNucleus(nucleus, fontProfile, style, baseAtPt);
  }
  if (nucleus.kind === "operator") {
    return layoutOperatorNucleus(nucleus, fontProfile, style, baseAtPt, alphabet);
  }
  if (nucleus.kind === "operator-name") {
    return layoutOperatorNameNucleus(nucleus, fontProfile, style, baseAtPt, alphabet);
  }
  if (nucleus.kind === "extensible-arrow") {
    return layoutExtensibleArrowNucleus(nucleus, fontProfile, style, cramped, baseAtPt, alphabet);
  }
  if (nucleus.kind === "left-right") {
    return layoutLeftRightNucleus(nucleus, fontProfile, style, cramped, baseAtPt, alphabet);
  }
  // Alignment templates open fresh math formulas for their cells. Family
  // switches reset there, while an enclosing bold math version survives.
  const alignmentAlphabet = freshFormulaAlphabet(alphabet);
  if (nucleus.kind === "aligned") {
    return layoutAlignedNucleus(nucleus, fontProfile, style, baseAtPt, alignmentAlphabet);
  }
  if (nucleus.kind === "substack") {
    return layoutSubstackNucleus(nucleus, fontProfile, style, baseAtPt, alignmentAlphabet);
  }
  if (nucleus.kind === "subarray") {
    return layoutSubarrayNucleus(nucleus, fontProfile, style, baseAtPt, alignmentAlphabet);
  }
  if (nucleus.kind === "sideset") {
    return layoutSidesetNucleus(nucleus, fontProfile, baseAtPt, alphabet);
  }
  if (nucleus.kind === "array") {
    return layoutArrayNucleus(nucleus, fontProfile, style, baseAtPt, alignmentAlphabet);
  }
  if (nucleus.kind === "cases") {
    return layoutCasesNucleus(nucleus, fontProfile, style, baseAtPt, alignmentAlphabet);
  }
  if (nucleus.kind === "smallmatrix") {
    return layoutSmallMatrixNucleus(nucleus, fontProfile, style, baseAtPt, alignmentAlphabet);
  }
  if (nucleus.kind === "matrix") {
    return layoutMatrixNucleus(nucleus, fontProfile, style, baseAtPt, alignmentAlphabet);
  }
  return null;
}

function layoutSingleAtomGroupNucleus(
  list: TexMathList,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  cramped: boolean,
  baseAtPt: TexLength,
  alphabet?: TexMathAlphabetCommand,
  operator = false
): TexMathAtomLayout | null {
  if (list.items.length !== 1) {
    return null;
  }
  const item = list.items[0];
  if (
    item?.kind !== "atom" ||
    item.atomClass !== "ord" ||
    item.subscript ||
    item.superscript ||
    item.limits
  ) {
    return null;
  }
  // A math family switch keeps an ordinary character available to make_op;
  // boxed boldsymbol formulas and nonordinary/multiple atoms stay boxed.
  if (operator && item.nucleus.kind === "alphabet" &&
    item.nucleus.alphabet !== "boldsymbol" && item.nucleus.alphabet !== "bm") {
    return layoutSingleAtomGroupNucleus(item.nucleus.list, fontProfile, style, cramped,
      baseAtPt, nestedMathAlphabet(item.nucleus.alphabet, alphabet), true);
  }
  if (operator && item.nucleus.kind === "list" && item.nucleus.leadingKern === undefined) {
    return layoutSingleAtomGroupNucleus(item.nucleus.list, fontProfile, style, cramped, baseAtPt, alphabet, true);
  }
  return layoutNucleus(item.nucleus, fontProfile, style, cramped, baseAtPt, alphabet);
}

function layoutSizedDelimiterNucleus(
  nucleus: TexMathSizedDelimiterNucleus,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  baseAtPt: TexLength
): TexMathAtomLayout | null {
  const delimiterStyle = delimiterSizeStyle(style);
  const delimiter = layoutMathDelimiter(
    nucleus.delimiter,
    fontProfile,
    delimiterStyle,
    baseAtPt,
    sizedDelimiterTargetHeight(nucleus.command),
    nucleus.delimiterSourceSpan
  );
  if (!delimiter) {
    return null;
  }
  return mathAtomLayout({
    items: delimiter.items,
    width: delimiter.width,
    height: sizedDelimiterBoxHeight(nucleus.command),
    depth: sizedDelimiterBoxDepth(nucleus.command),
    italicCorrection: 0,
    isCharacterNucleus: false,
    sourceSpan: nucleus.sourceSpan,
  });
}

function sizedDelimiterTargetHeight(command: TexMathSizedDelimiterNucleus["command"]): number {
  switch (command) {
    case "big":
      return 12;
    case "Big":
      return 18;
    case "bigg":
      return 24;
    case "Bigg":
      return 30;
  }
}

function sizedDelimiterBoxHeight(command: TexMathSizedDelimiterNucleus["command"]): number {
  switch (command) {
    case "big":
      return 8.5;
    case "Big":
      return 11.5;
    case "bigg":
      return 14.5;
    case "Bigg":
      return 17.5;
  }
}

function sizedDelimiterBoxDepth(command: TexMathSizedDelimiterNucleus["command"]): number {
  switch (command) {
    case "big":
      return 3.5;
    case "Big":
      return 6.5;
    case "bigg":
      return 9.5;
    case "Bigg":
      return 12.5;
  }
}

function layoutTextNucleus(
  nucleus: TexMathTextNucleus,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  baseAtPt: TexLength
): TexMathAtomLayout | null {
  // Without amstext, LaTeX's NFSS text commands use an ordinary ambient-size
  // hbox. amstext replaces nfss@text with a math-style-aware text box.
  const isTextBoxCommand = isTextBoxNucleusCommand(nucleus.command) ||
    (fontProfile.id === defaultTexMathFontProfile.id && nucleus.command !== "text");
  const atPt = isTextBoxCommand
    ? baseAtPt
    : fontProfile.resolveMathStyleAtPt(style, baseAtPt);
  if (nucleus.nodes) {
    const initialFontState = textNucleusInitialFontState(nucleus, fontProfile);
    const tokens = textNucleusInlineTokens(nucleus, initialFontState);
    const nestedMathStyle = isTextBoxCommand ? "text" : style;
    const nestedMathProvider = textNucleusMathBoxProvider(
      fontProfile,
      nestedMathStyle,
      baseAtPt
    );
    const layoutItems = simpleTexInlineTokensToLayoutItems({
      tokens,
      atPt: texLength(atPt),
      metricProvider: fontProfile.metricProvider,
      spaceGlueProfile: "font",
      mathBoxProvider: nestedMathProvider,
      textFontProfile: fontProfile.textFontProfile,
      trimEdges: false,
    });
    const hlist = texMBoxHListFromLayoutItems({
      items: layoutItems,
      sourceSpan: nucleus.sourceSpan,
      metricProvider: fontProfile.metricProvider,
    });
    if (!hlist) {
      return null;
    }
    const boxedHList = nucleus.command === "fbox" || nucleus.command === "framebox"
      ? texFrameMBoxHList(hlist, {
          sourceSpan: nucleus.sourceSpan,
          contentSourceSpan: nucleus.textSourceSpan,
          ...(nucleus.command === "framebox" && nucleus.boxWidth !== undefined ? { boxWidth: texLength(nucleus.boxWidth) } : {}),
          ...(nucleus.boxAlign !== undefined ? { boxAlign: nucleus.boxAlign } : {}),
        })
      : texReboxMBoxHList(hlist, {
          ...(nucleus.boxWidth !== undefined ? { boxWidth: texLength(nucleus.boxWidth) } : {}),
          ...(nucleus.boxAlign !== undefined ? { boxAlign: nucleus.boxAlign } : {}),
        });
    return mathAtomLayout({
      items: boxedHList.items,
      width: boxedHList.width,
      height: boxedHList.height,
      depth: boxedHList.depth,
      italicCorrection: 0,
      isCharacterNucleus: false,
      sourceSpan: nucleus.sourceSpan,
    });
  }
  const font = fontProfile.textFontProfile.resolveTextFont(
    fontProfile.textFontProfile.defaultFontState,
    texLength(atPt),
    fontProfile.metricProvider
  );
  const items: TexMathHListItem[] = [];
  let cursor = 0;
  let height = 0;
  let depth = 0;

  const appendTextRun = (text: string, sourceStart: number): boolean => {
    if (!text) {
      return true;
    }
    let shaped: ReturnType<typeof fontProfile.metricProvider.shapeText>;
    try {
      shaped = fontProfile.metricProvider.shapeText(text, font, { sourceStart });
    } catch {
      return false;
    }
    for (const item of shaped.items) {
      const layoutItem = textShapedItemToMathLayoutItem(item, font, cursor);
      items.push(layoutItem);
      cursor = roundTexPt(cursor + layoutItem.width);
      if (layoutItem.kind === "glyph") {
        height = Math.max(height, layoutItem.height);
        depth = Math.max(depth, layoutItem.depth);
      }
    }
    return true;
  };

  for (const part of nucleus.parts ?? [{
    kind: "text" as const,
    text: nucleus.text,
    sourceSpan: nucleus.textSourceSpan,
  }]) {
    if (part.kind === "text") {
      if (!appendTextRun(part.text, part.sourceSpan.start)) {
        return null;
      }
      continue;
    }
    const math = layoutTexMathList(part.list, { fontProfile, style, baseAtPt });
    if (!math.supported) {
      return null;
    }
    const child = childHList("nucleus", cursor, 0, math.hlist, part.sourceSpan);
    items.push(child);
    cursor = roundTexPt(cursor + child.width);
    height = Math.max(height, child.height);
    depth = Math.max(depth, child.depth);
  }

  return mathAtomLayout({
    items,
    width: cursor,
    height: roundTexPt(height),
    depth: roundTexPt(depth),
    italicCorrection: 0,
    isCharacterNucleus: false,
    sourceSpan: nucleus.sourceSpan,
  });
}

function textNucleusInitialFontState(
  nucleus: TexMathTextNucleus,
  fontProfile: TexMathFontProfile
): SimpleTexFontState {
  const state = fontProfile.textFontProfile.defaultFontState;
  if (
    nucleus.command === "textit" ||
    nucleus.command === "textbf" ||
    nucleus.command === "textmd" ||
    nucleus.command === "textsl" ||
    nucleus.command === "texttt" ||
    nucleus.command === "textup" ||
    nucleus.command === "emph" ||
    nucleus.command === "textrm" ||
    nucleus.command === "textsf" ||
    nucleus.command === "textsc" ||
    nucleus.command === "textnormal"
  ) {
    return simpleTexFontStateForCommand(state, nucleus.command);
  }
  return state;
}

function textNucleusInlineTokens(
  nucleus: TexMathTextNucleus,
  initialFontState: SimpleTexFontState
): ReturnType<typeof simpleTexInlineNodesToTokens> {
  const tokens = simpleTexInlineNodesToTokens(nucleus.nodes ?? [], initialFontState);
  if (
    nucleus.command === "text" ||
    isTextBoxNucleusCommand(nucleus.command) ||
    !simpleTexFontStateMayHaveItalicCorrection(initialFontState)
  ) {
    return tokens;
  }
  const lastToken = tokens.at(-1);
  if (
    lastToken?.kind !== "text" ||
    lastToken.italicCorrectionAfter !== true
  ) {
    return tokens;
  }
  return [
    ...tokens.slice(0, -1),
    {
      ...lastToken,
      italicCorrectionAfter: false,
    },
  ];
}

function simpleTexFontStateMayHaveItalicCorrection(
  state: SimpleTexFontState
): boolean {
  return state.shape === "italic" || state.shape === "slanted";
}

function textNucleusMathBoxProvider(
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  baseAtPt: TexLength
): TexMathBoxProvider {
  return {
    getInlineMathBox: (params): TexMathBox | null => {
      const parsed = parseTexMath(params.content, {
        sourceOffset: params.contentStart,
        ...(isTexTextModePiSymbolFormula(params) ? { piSymbolsAsText: true } : {}),
      });
      if (parsed.diagnostics.some((diagnostic) => diagnostic.severity === "error")) {
        return null;
      }
      const laidOut = layoutTexMathList(parsed.list, {
        fontProfile,
        style,
        baseAtPt,
      });
      if (!laidOut.supported) {
        return null;
      }
      return {
        source: params.source,
        content: params.content,
        sourceKind: "math",
        sourceStart: params.sourceStart,
        sourceEnd: params.sourceEnd,
        contentStart: params.contentStart,
        contentEnd: params.contentEnd,
        width: laidOut.hlist.width,
        height: laidOut.hlist.height,
        depth: laidOut.hlist.depth,
        hlist: laidOut.hlist,
        fontProfile,
      };
    },
  };
}

function textShapedItemToMathLayoutItem(
  item: TexShapedItem,
  font: ResolvedTexFont,
  x: number,
  family: TexMathGlyphLayoutItem["family"] = "text"
): TexMathGlyphLayoutItem | TexMathGlueLayoutItem | TexMathKernLayoutItem {
  const sourceSpan = {
    start: item.sourceStart,
    end: item.sourceEnd,
  };
  if (item.kind === "kern") {
    return mathKernLayoutItem({
      kind: "kern",
      x,
      width: item.width,
      reason: "text-kern",
      sourceSpan,
    });
  }
  if (item.code === 32) {
    return mathGlueLayoutItem({
      kind: "glue",
      x,
      width: item.width,
      mu: 0,
      stretch: 0,
      shrink: 0,
      source: "explicit",
      sourceSpan,
    });
  }
  return mathGlyphLayoutItem({
    kind: "glyph",
    fontId: font.id,
    atPt: font.atPt,
    family,
    code: item.code,
    text: String.fromCharCode(item.code),
    x,
    y: 0,
    width: item.width,
    height: item.height,
    depth: item.depth,
    italicCorrection: item.italicCorrection,
    sourceSpan,
  });
}

function layoutAlphabetNucleus(
  nucleus: TexMathAlphabetNucleus,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  cramped: boolean,
  baseAtPt: TexLength,
  outerAlphabet?: TexMathAlphabetCommand
): TexMathAtomLayout | null {
  const alphabet = nestedMathAlphabet(nucleus.alphabet, outerAlphabet);
  const singleAtom = nucleus.list.items.length === 1 && nucleus.list.items[0]?.kind === "atom"
    ? nucleus.list.items[0]
    : null;
  if (nucleus.alphabet === "bm" && singleAtom && !singleAtom.subscript && !singleAtom.superscript) {
    // bm changes the underlying noad instead of boxing it. Keep the glyph's
    // italic correction separate so an external subscript starts at its advance.
    const result = layoutNucleus(singleAtom.nucleus, fontProfile, style, cramped, baseAtPt, alphabet);
    return result ? mathAtomLayout({ ...result, sourceSpan: nucleus.sourceSpan }) : null;
  }
  // amsbsy opens a formula in the bold math version, including its fontdimens.
  // bm substitutes noads in the ambient version and keeps its layout parameters.
  const innerFontProfile = nucleus.alphabet === "boldsymbol" ? boldMathVersion(fontProfile, baseAtPt) : fontProfile;
  const result = layoutTexMathList(nucleus.list, {
    fontProfile: innerFontProfile,
    style,
    cramped,
    baseAtPt,
    alphabet,
  });
  if (!result.supported) {
    return null;
  }
  const hlist = result.hlist;
  const child = childHList("nucleus", 0, 0, hlist, nucleus.sourceSpan);
  const first = hlist.items[0];
  const character = first?.kind === "glyph" && hlist.items.slice(1).every(item => item.kind === "kern" && item.reason === "italic-correction")
    ? first : null;
  // Ordinary alphabet switches preserve character script shifts. amsbsy
  // boxes its formula, so its scripts are placed relative to the box.
  const characterShifts = nucleus.alphabet !== "boldsymbol" && singleAtom?.atomClass === "ord" &&
    (character !== null || isSingleCharacterCleanBoxList(nucleus.list));
  return mathAtomLayout({
    items: [child],
    width: child.width,
    height: child.height,
    depth: child.depth,
    italicCorrection: 0,
    isCharacterNucleus: false,
    ...(characterShifts && { scriptAttachment: {
      shiftBasis: "character",
      ...(character && { advance: character.width, superscriptOffset: roundTexPt(hlist.width - character.width) }),
    } }),
    sourceSpan: nucleus.sourceSpan,
  });
}

/** LaTeX's bold math version remains active through ordinary alphabet switches. */
function nestedMathAlphabet(
  alphabet: TexMathAlphabetCommand,
  outerAlphabet?: TexMathAlphabetCommand
): TexMathAlphabetCommand {
  if (outerAlphabet !== "boldsymbol" && outerAlphabet !== "bm") {
    return alphabet;
  }
  switch (alphabet) {
    case "mathrm":
      return "boldmathrm";
    case "mathbf":
      return "mathbf";
    case "mathit":
      return outerAlphabet;
    case "mathcal":
      return "boldmathcal";
    case "mathfrak":
      return "boldmathfrak";
    case "boldmathcal":
    case "boldmathfrak":
    case "boldmathrm":
    case "bm":
    case "boldsymbol":
    case "mathbb":
    case "mathscr":
    case "mathsf":
    case "mathtt":
    case "mathbbm":
    case "mathbbmss":
    case "mathbbmtt":
    case "mathds":
    case "pzd":
    case "psy":
      // Blackboard, RSFS, sans, and typewriter do not acquire a
      // synthetic bold face merely because the surrounding math version is bold.
      return alphabet;
  }
}

const TEX_AMSMATH_ALIGNMENT_PAIR_GAP_PT = 10;
const TEX_LATEX_EQNARRAY_COLUMN_GAP_PT = 10;
const TEX_MATRIX_ARRAY_COL_SEP_PT = 5;
const TEX_CASES_ARRAY_STRETCH = 1.2;
const TEX_SMALLMATRIX_BASELINE_SKIP_PT = 6;
const TEX_SMALLMATRIX_LINE_SKIP_PT = 1.5;
const TEX_SUBSTACK_STYLE: TexMathStyle = "script";

interface TexMathAlignedCellLayout {
  readonly hlist: TexMathHList;
  readonly sourceSpan: TexMathSourceSpan;
}

interface TexMathAlignedRowLayout {
  readonly cells: readonly TexMathAlignedCellLayout[];
  readonly sourceSpan: TexMathSourceSpan;
  readonly height: TexLength;
  readonly depth: TexLength;
  readonly intertextsBefore?: readonly TexMathAlignedIntertext[];
  readonly multlineShove?: "left" | "right";
}

function mathAlignedRowLayout(
  row: NumericGeometry<TexMathAlignedRowLayout, "height" | "depth">
): TexMathAlignedRowLayout {
  return {
    ...row,
    height: texLength(row.height),
    depth: texLength(row.depth),
  };
}

function layoutAlignedNucleus(
  nucleus: TexMathAlignedNucleus,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  baseAtPt: TexLength,
  alphabet?: TexMathAlphabetCommand
): TexMathAtomLayout | null {
  const rows = nucleus.rows.map((row) =>
    layoutAlignedRow(row, nucleus.columnSeparation, fontProfile, style, baseAtPt, alphabet)
  );
  if (!rows.every((row) => row !== null)) {
    return null;
  }
  const concreteRows = rows;
  if (concreteRows.length === 0) {
    return mathAtomLayout({
      items: [],
      width: 0,
      height: 0,
      depth: 0,
      italicCorrection: 0,
      isCharacterNucleus: false,
      sourceSpan: nucleus.sourceSpan,
    });
  }

  const columnCount = Math.max(...concreteRows.map((row) => row.cells.length));
  const columnWidths = Array.from({ length: columnCount }, (_, columnIndex) =>
    Math.max(0, ...concreteRows.map((row) => row.cells[columnIndex]?.hlist.width ?? 0))
  ).map(roundTexPt);
  const width = roundTexPt(
    columnWidths.reduce((sum, columnWidth) => sum + columnWidth, 0) +
    alignedPairGapCount(columnCount, nucleus.columnSeparation) * TEX_AMSMATH_ALIGNMENT_PAIR_GAP_PT +
    eqnarrayColumnGapCount(columnCount, nucleus.columnSeparation) * TEX_LATEX_EQNARRAY_COLUMN_GAP_PT +
    alignedTrailingWidth(concreteRows.length, nucleus.columnSeparation)
  );
  const baselineOffsets = alignedRowBaselineOffsets(
    concreteRows,
    fontProfile
  );
  const lastRow = requireArrayValue(concreteRows, concreteRows.length - 1);
  const naturalHeight = roundTexPt(
    requireArrayValue(concreteRows, 0).height +
    (baselineOffsets[baselineOffsets.length - 1] ?? 0) +
    lastRow.depth
  );
  const axis = mathParameterToPt(fontProfile, "axisHeight", style, baseAtPt);
  const height = roundTexPt(naturalHeight / 2 + axis);
  const depth = roundTexPt(naturalHeight - height);
  let baselineY = roundTexPt(-height + requireArrayValue(concreteRows, 0).height);
  const rowItems: TexMathChildHListLayoutItem[] = [];

  for (const [rowIndex, row] of concreteRows.entries()) {
    const rowChildren: TexMathHListItem[] = [];
    let cursor = 0;
    for (let columnIndex = 0; columnIndex < columnCount; columnIndex += 1) {
      const columnWidth = columnWidths[columnIndex] ?? 0;
      const cell = row.cells[columnIndex];
      if (!cell) {
        cursor = roundTexPt(cursor + columnWidth);
        continue;
      }
      const columnAlignment = alignedColumnAlignment(columnIndex, nucleus.columnSeparation);
      rowChildren.push(childHList(
        "aligned-cell",
        nucleus.columnSeparation === "multline"
          ? cursor
          : nucleus.columnSeparation === "gather"
          ? roundTexPt(cursor + (columnWidth - cell.hlist.width) / 2)
          : columnAlignment === "center"
            ? roundTexPt(cursor + (columnWidth - cell.hlist.width) / 2)
          : columnAlignment === "right"
            ? roundTexPt(cursor + columnWidth - cell.hlist.width)
            : cursor,
        0,
        cell.hlist,
        cell.sourceSpan
      ));
      cursor = roundTexPt(cursor + columnWidth);
      if (shouldInsertAlignedPairGap(columnIndex, columnCount, nucleus.columnSeparation)) {
        cursor = roundTexPt(cursor + TEX_AMSMATH_ALIGNMENT_PAIR_GAP_PT);
      }
      if (shouldInsertEqnarrayColumnGap(columnIndex, columnCount, nucleus.columnSeparation)) {
        cursor = roundTexPt(cursor + TEX_LATEX_EQNARRAY_COLUMN_GAP_PT);
      }
    }
    rowItems.push(mathChildHListLayoutItem({
      kind: "hlist",
      role: "aligned-row",
      x: 0,
      y: baselineY,
      width,
      height: row.height,
      depth: row.depth,
      sourceSpan: row.sourceSpan,
      items: rowChildren,
      ...(row.intertextsBefore ? { intertextsBefore: row.intertextsBefore } : {}),
      ...(row.multlineShove ? { multlineShove: row.multlineShove } : {}),
    }));
    baselineY = roundTexPt(-height + requireArrayValue(concreteRows, 0).height + (baselineOffsets[rowIndex + 1] ?? 0));
  }

  return mathAtomLayout({
    items: rowItems,
    width,
    height,
    depth,
    italicCorrection: 0,
    isCharacterNucleus: false,
    sourceSpan: nucleus.sourceSpan,
  });
}

function layoutAlignedRow(
  row: TexMathAlignedRow,
  columnSeparation: TexMathAlignedNucleus["columnSeparation"],
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  baseAtPt: TexLength,
  alphabet?: TexMathAlphabetCommand
): TexMathAlignedRowLayout | null {
  const cellStyle = alignedCellStyle();
  const cells = row.cells.map((cell, columnIndex) => {
    const result = layoutTexMathList(cell.list, { fontProfile, style: cellStyle, baseAtPt, ...(alphabet !== undefined ? { alphabet: alphabet } : {}) });
    return result.supported
      ? {
          hlist: alignCellHList(
            columnSeparation === "multline"
              ? addMultlineLeadingEmptyOrdGlue(result.hlist, cell.list, fontProfile, cellStyle, baseAtPt)
              : result.hlist,
            cell.list,
            columnIndex,
            fontProfile,
            cellStyle,
            baseAtPt
          ),
          sourceSpan: cell.sourceSpan,
        }
      : null;
  });
  if (!cells.every((cell) => cell !== null)) {
    return null;
  }
  const concreteCells = cells;
  return mathAlignedRowLayout({
    cells: concreteCells,
    sourceSpan: row.sourceSpan,
    height: roundTexPt(Math.max(
      fontProfile.layoutParameters.arrayStrutHeight,
      ...concreteCells.map((cell) => cell.hlist.height)
    )),
    depth: roundTexPt(Math.max(
      fontProfile.layoutParameters.arrayStrutDepth,
      ...concreteCells.map((cell) => cell.hlist.depth)
    )),
    ...(row.intertextsBefore ? { intertextsBefore: row.intertextsBefore } : {}),
    ...(row.multlineShove ? { multlineShove: row.multlineShove } : {}),
  });
}

function addMultlineLeadingEmptyOrdGlue(
  hlist: TexMathHList,
  list: TexMathList,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  baseAtPt: TexLength
): TexMathHList {
  const firstItem = normalizeTexMathAtomClasses(list).items[0];
  if (firstItem?.kind !== "atom") {
    return hlist;
  }
  const leadingGlue = texMathSpacingBetween({
    kind: "atom",
    atomClass: "ord",
    nucleus: { kind: "glyph", text: "", sourceSpan: { start: list.sourceSpan.start, end: list.sourceSpan.start } },
    sourceSpan: { start: list.sourceSpan.start, end: list.sourceSpan.start },
  }, firstItem, style);
  if (!leadingGlue) {
    return hlist;
  }
  const width = muToPt(fontProfile, style, baseAtPt, leadingGlue.mu);
  if (Math.abs(width) < 1e-9) {
    return hlist;
  }
  return mathHList({
    ...hlist,
    width: roundTexPt(hlist.width + width),
    items: [
      mathGlueLayoutItem({
        kind: "glue",
        x: 0,
        width,
        mu: leadingGlue.mu,
        stretch: muToPt(fontProfile, style, baseAtPt, leadingGlue.stretchMu),
        shrink: muToPt(fontProfile, style, baseAtPt, leadingGlue.shrinkMu),
        source: leadingGlue.source,
        sourceSpan: leadingGlue.sourceSpan,
      }),
      ...hlist.items.map((item) => offsetMathLayoutItem(item, texHBoxOffsetX(width))),
    ],
  });
}

function alignedCellStyle(): TexMathStyle {
  return "display";
}

function alignedRowBaselineOffsets(
  rows: readonly TexMathAlignedRowLayout[],
  fontProfile: TexMathFontProfile
): readonly number[] {
  const offsets = [0];
  for (let rowIndex = 1; rowIndex < rows.length; rowIndex += 1) {
    const previous = requireArrayValue(rows, rowIndex - 1);
    const current = requireArrayValue(rows, rowIndex);
    offsets.push(roundTexPt(
      requireArrayValue(offsets, rowIndex - 1) +
      alignedRowBaselineDistance(previous, current, fontProfile)
    ));
  }
  return offsets;
}

function alignedRowBaselineDistance(
  previous: TexMathAlignedRowLayout,
  current: TexMathAlignedRowLayout,
  fontProfile: TexMathFontProfile
): number {
  const naturalDistance = roundTexPt(previous.depth + current.height);
  const parameters = fontProfile.layoutParameters;
  const openedBaselineSkip = roundTexPt(
    parameters.alignedBaselineSkip + parameters.alignedJot
  );
  const openedLineSkip = roundTexPt(
    parameters.alignedLineSkip + parameters.alignedJot
  );
  const openedLineSkipLimit = roundTexPt(
    parameters.alignedLineSkipLimit + parameters.alignedJot
  );
  // TeX compares scaled integers here. Quantize both dimensions before the
  // subtraction so a decimal baseline such as 13.6pt does not take the
  // `\lineskip` branch because of a floating-point residue.
  const baselineGlueSp =
    Math.round(openedBaselineSkip * TEX_SP_PER_PT) -
    Math.round(naturalDistance * TEX_SP_PER_PT);
  const baselineGlue = roundTexPt(baselineGlueSp / TEX_SP_PER_PT);
  const lineSkipLimitSp = Math.round(
    openedLineSkipLimit * TEX_SP_PER_PT
  );
  const interlineGlue = baselineGlueSp >= lineSkipLimitSp
    ? baselineGlue
    : openedLineSkip;
  return roundTexPt(naturalDistance + interlineGlue);
}

function shouldInsertAlignedPairGap(
  columnIndex: number,
  columnCount: number,
  columnSeparation: TexMathAlignedNucleus["columnSeparation"]
): boolean {
  if (columnSeparation === "none" || columnSeparation === "multline" || columnSeparation === "eqnarray") {
    return false;
  }
  return columnIndex % 2 === 1 && columnIndex < columnCount - 1;
}

function alignedPairGapCount(
  columnCount: number,
  columnSeparation: TexMathAlignedNucleus["columnSeparation"]
): number {
  if (columnSeparation === "none" || columnSeparation === "multline" || columnSeparation === "eqnarray") {
    return 0;
  }
  return Math.max(0, Math.ceil(columnCount / 2) - 1);
}

function shouldInsertEqnarrayColumnGap(
  columnIndex: number,
  columnCount: number,
  columnSeparation: TexMathAlignedNucleus["columnSeparation"]
): boolean {
  return columnSeparation === "eqnarray" && columnIndex < Math.min(2, columnCount - 1);
}

function eqnarrayColumnGapCount(
  columnCount: number,
  columnSeparation: TexMathAlignedNucleus["columnSeparation"]
): number {
  return columnSeparation === "eqnarray"
    ? Math.min(2, Math.max(0, columnCount - 1))
    : 0;
}

function alignedTrailingWidth(
  rowCount: number,
  columnSeparation: TexMathAlignedNucleus["columnSeparation"]
): number {
  if (columnSeparation === "none" || columnSeparation === "multline" || columnSeparation === "eqnarray") {
    return 0;
  }
  return rowCount === 1 ? TEX_AMSMATH_ALIGNMENT_PAIR_GAP_PT : 0;
}

function alignedColumnAlignment(
  columnIndex: number,
  columnSeparation: TexMathAlignedNucleus["columnSeparation"]
): "left" | "center" | "right" {
  if (columnSeparation === "eqnarray") {
    return columnIndex === 0 ? "right" : columnIndex === 1 ? "center" : "left";
  }
  return columnIndex % 2 === 0 ? "right" : "left";
}

function layoutSubstackNucleus(
  nucleus: TexMathSubstackNucleus,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  baseAtPt: TexLength,
  alphabet?: TexMathAlphabetCommand
): TexMathAtomLayout | null {
  const rows = nucleus.rows.map((row) =>
    layoutSubstackRow(row, fontProfile, baseAtPt, alphabet)
  );
  if (!rows.every((row) => row !== null)) {
    return null;
  }
  const concreteRows = rows;
  if (concreteRows.length === 0) {
    return mathAtomLayout({
      items: [],
      width: 0,
      height: 0,
      depth: 0,
      italicCorrection: 0,
      isCharacterNucleus: false,
      sourceSpan: nucleus.sourceSpan,
    });
  }

  const width = roundTexPt(Math.max(...concreteRows.map((row) => row.cells[0]?.hlist.width ?? 0)));
  const baselineOffsets = substackRowBaselineOffsets(concreteRows, fontProfile, baseAtPt);
  const lastRow = requireArrayValue(concreteRows, concreteRows.length - 1);
  const naturalHeight = roundTexPt(
    requireArrayValue(concreteRows, 0).height +
    (baselineOffsets[baselineOffsets.length - 1] ?? 0) +
    lastRow.depth
  );
  const axis = mathParameterToPt(fontProfile, "axisHeight", style, baseAtPt);
  const height = roundTexPt(naturalHeight / 2 + axis);
  const depth = roundTexPt(naturalHeight - height);
  let baselineY = roundTexPt(-height + requireArrayValue(concreteRows, 0).height);
  const rowItems: TexMathChildHListLayoutItem[] = [];

  for (const [rowIndex, row] of concreteRows.entries()) {
    const cell = row.cells[0];
    const rowChildren = cell
      ? [childHList(
          "substack-cell",
          roundTexPt((width - cell.hlist.width) / 2),
          0,
          cell.hlist,
          cell.sourceSpan
        )]
      : [];
    rowItems.push(mathChildHListLayoutItem({
      kind: "hlist",
      role: "substack-row",
      x: 0,
      y: baselineY,
      width,
      height: row.height,
      depth: row.depth,
      sourceSpan: row.sourceSpan,
      items: rowChildren,
    }));
    baselineY = roundTexPt(-height + requireArrayValue(concreteRows, 0).height + (baselineOffsets[rowIndex + 1] ?? 0));
  }

  return mathAtomLayout({
    items: rowItems,
    width,
    height,
    depth,
    italicCorrection: 0,
    isCharacterNucleus: false,
    sourceSpan: nucleus.sourceSpan,
  });
}

function layoutSubstackRow(
  row: TexMathAlignedRow,
  fontProfile: TexMathFontProfile,
  baseAtPt: TexLength,
  alphabet?: TexMathAlphabetCommand
): TexMathAlignedRowLayout | null {
  const cell = requireArrayValue(row.cells, 0);
  const result = layoutTexMathList(cell.list, { fontProfile, style: TEX_SUBSTACK_STYLE, baseAtPt, ...(alphabet !== undefined ? { alphabet: alphabet } : {}) });
  if (!result.supported) {
    return null;
  }
  return mathAlignedRowLayout({
    cells: [{
      hlist: result.hlist,
      sourceSpan: cell.sourceSpan,
    }],
    sourceSpan: row.sourceSpan,
    height: result.hlist.height,
    depth: result.hlist.depth,
  });
}

function layoutSubarrayNucleus(
  nucleus: TexMathSubarrayNucleus,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  baseAtPt: TexLength,
  alphabet?: TexMathAlphabetCommand
): TexMathAtomLayout | null {
  const rows = nucleus.rows.map((row) =>
    layoutSubstackRow(row, fontProfile, baseAtPt, alphabet)
  );
  if (!rows.every((row) => row !== null)) {
    return null;
  }
  const concreteRows = rows;
  if (concreteRows.length === 0) {
    return mathAtomLayout({
      items: [],
      width: 0,
      height: 0,
      depth: 0,
      italicCorrection: 0,
      isCharacterNucleus: false,
      sourceSpan: nucleus.sourceSpan,
    });
  }

  const width = roundTexPt(Math.max(...concreteRows.map((row) => row.cells[0]?.hlist.width ?? 0)));
  const baselineOffsets = substackRowBaselineOffsets(concreteRows, fontProfile, baseAtPt);
  const lastRow = requireArrayValue(concreteRows, concreteRows.length - 1);
  const naturalHeight = roundTexPt(
    requireArrayValue(concreteRows, 0).height +
    (baselineOffsets[baselineOffsets.length - 1] ?? 0) +
    lastRow.depth
  );
  const axis = mathParameterToPt(fontProfile, "axisHeight", style, baseAtPt);
  const height = roundTexPt(naturalHeight / 2 + axis);
  const depth = roundTexPt(naturalHeight - height);
  let baselineY = roundTexPt(-height + requireArrayValue(concreteRows, 0).height);
  const rowItems: TexMathChildHListLayoutItem[] = [];

  for (const [rowIndex, row] of concreteRows.entries()) {
    const cell = row.cells[0];
    const cellX = cell
      ? subarrayCellX(nucleus.columnAlignment, width, cell.hlist.width)
      : 0;
    const rowChildren = cell
      ? [childHList(
          "subarray-cell",
          cellX,
          0,
          cell.hlist,
          cell.sourceSpan
        )]
      : [];
    rowItems.push(mathChildHListLayoutItem({
      kind: "hlist",
      role: "subarray-row",
      x: 0,
      y: baselineY,
      width,
      height: row.height,
      depth: row.depth,
      sourceSpan: row.sourceSpan,
      items: rowChildren,
    }));
    baselineY = roundTexPt(-height + requireArrayValue(concreteRows, 0).height + (baselineOffsets[rowIndex + 1] ?? 0));
  }

  return mathAtomLayout({
    items: rowItems,
    width,
    height,
    depth,
    italicCorrection: 0,
    isCharacterNucleus: false,
    sourceSpan: nucleus.sourceSpan,
  });
}

function subarrayCellX(
  alignment: TexMathSubarrayNucleus["columnAlignment"],
  width: number,
  cellWidth: number
): number {
  return alignment === "center" ? roundTexPt((width - cellWidth) / 2) : 0;
}

function layoutSidesetNucleus(
  nucleus: TexMathSidesetNucleus,
  fontProfile: TexMathFontProfile,
  baseAtPt: TexLength,
  alphabet?: TexMathAlphabetCommand
): TexMathAtomLayout | null {
  const base = layoutTexMathList(nucleus.base, {
    fontProfile,
    style: "display",
    baseAtPt,
    ...(alphabet !== undefined ? { alphabet: alphabet } : {}),
  });
  const postBaseList = sidesetBaseWithPostscript(nucleus.base, nucleus.postscript);
  const postBase = layoutTexMathList(postBaseList, {
    fontProfile,
    style: "display",
    baseAtPt,
    ...(alphabet !== undefined ? { alphabet: alphabet } : {}),
  });
  if (!base.supported || !postBase.supported) {
    return null;
  }
  const prescript = layoutSidesetPrescript(nucleus.prescript, base.hlist, fontProfile, baseAtPt, alphabet);
  if (!prescript) {
    return null;
  }

  const preChild = prescript.width > 0
    ? childHList("sideset-pre", mathOperatorThinSpace(fontProfile, baseAtPt), 0, prescript, nucleus.prescript.sourceSpan)
    : null;
  const baseChild = childHList(
    "sideset-base",
    roundTexPt((preChild?.width ?? 0) + mathOperatorThinSpace(fontProfile, baseAtPt)),
    0,
    postBase.hlist,
    spanUnion(nucleus.base.sourceSpan, nucleus.postscript.sourceSpan)
  );
  const items = preChild ? [preChild, baseChild] : [baseChild];
  const height = Math.max(
    base.hlist.height,
    prescript.height,
    postBase.hlist.height
  );
  const depth = Math.max(
    base.hlist.depth,
    prescript.depth,
    postBase.hlist.depth
  );

  return mathAtomLayout({
    items,
    width: roundTexPt((preChild?.width ?? 0) + postBase.hlist.width + mathOperatorThinSpace(fontProfile, baseAtPt)),
    height: roundTexPt(height),
    depth: roundTexPt(depth),
    italicCorrection: 0,
    isCharacterNucleus: false,
    sourceSpan: nucleus.sourceSpan,
  });
}

function layoutSidesetPrescript(
  list: TexMathList,
  base: TexMathHList,
  fontProfile: TexMathFontProfile,
  baseAtPt: TexLength,
  alphabet?: TexMathAlphabetCommand
): TexMathHList | null {
  const scriptAtom = list.items[0];
  if (
    list.items.length !== 1 ||
    scriptAtom?.kind !== "atom" ||
    scriptAtom.nucleus.kind !== "list" ||
    scriptAtom.nucleus.list.items.length !== 0 ||
    (!scriptAtom.subscript && !scriptAtom.superscript)
  ) {
    const result = layoutTexMathList(list, {
      fontProfile,
      style: "display",
      baseAtPt,
      ...(alphabet !== undefined ? { alphabet: alphabet } : {}),
    });
    return result.supported ? result.hlist : null;
  }

  const phantomBase = mathAtomLayout({
    items: [],
    width: 0,
    height: base.height,
    depth: base.depth,
    italicCorrection: 0,
    isCharacterNucleus: false,
    sourceSpan: scriptAtom.nucleus.sourceSpan,
  });
  const sup = scriptAtom.superscript
    ? layoutScriptList(scriptAtom.superscript.list, fontProfile, "script", false, baseAtPt, alphabet)
    : null;
  const sub = scriptAtom.subscript
    ? layoutScriptList(scriptAtom.subscript.list, fontProfile, "script", true, baseAtPt, alphabet)
    : null;
  if ((scriptAtom.superscript && !sup) || (scriptAtom.subscript && !sub)) {
    return null;
  }

  const baseShifts = initialScriptShifts(phantomBase, "display", fontProfile, baseAtPt);
  const items: TexMathHListItem[] = [];
  let width = 0;
  let height: number = phantomBase.height;
  let depth: number = phantomBase.depth;
  if (sup && !sub) {
    const shiftUp = superscriptShiftUp(sup, baseShifts.shiftUp, "display", false, fontProfile, baseAtPt);
    const child = childHList("superscript", 0, 0 - shiftUp, sup, scriptAtom.superscript?.sourceSpan ?? list.sourceSpan);
    items.push(child);
    width = Math.max(width, child.width);
    height = Math.max(height, 0 - child.y + child.height);
    depth = Math.max(depth, child.y + child.depth);
  } else if (sub && !sup) {
    const shiftDown = subscriptShiftDown(sub, baseShifts.shiftDown, false, "display", fontProfile, baseAtPt);
    const child = childHList("subscript", 0, shiftDown, sub, scriptAtom.subscript?.sourceSpan ?? list.sourceSpan);
    items.push(child);
    width = Math.max(width, child.width);
    height = Math.max(height, 0 - child.y + child.height);
    depth = Math.max(depth, child.y + child.depth);
  } else if (sup && sub) {
    const shifts = combinedScriptShifts(sup, sub, baseShifts, "display", false, fontProfile, baseAtPt);
    const supChild = childHList("superscript", 0, 0 - shifts.shiftUp, sup, scriptAtom.superscript?.sourceSpan ?? list.sourceSpan);
    const subChild = childHList("subscript", 0, shifts.shiftDown, sub, scriptAtom.subscript?.sourceSpan ?? list.sourceSpan);
    items.push(supChild, subChild);
    width = Math.max(width, supChild.width, subChild.width);
    height = Math.max(height, 0 - supChild.y + supChild.height, 0 - subChild.y + subChild.height);
    depth = Math.max(depth, supChild.y + supChild.depth, subChild.y + subChild.depth);
  }

  return mathHList({
    kind: "math-hlist",
    style: "display",
    width: roundTexPt(width),
    height: roundTexPt(height),
    depth: roundTexPt(Math.max(0, depth)),
    sourceSpan: list.sourceSpan,
    items,
  });
}

function mathOperatorThinSpace(
  fontProfile: TexMathFontProfile,
  baseAtPt: TexLength
): number {
  return muToPt(fontProfile, "display", baseAtPt, 3);
}

function sidesetBaseWithPostscript(
  base: TexMathList,
  postscript: TexMathList
): TexMathList {
  const baseItems = [...base.items];
  const postItems = [...postscript.items];
  const baseAtom = baseItems.at(-1);
  if (baseAtom?.kind !== "atom" || postItems.length === 0) {
    return {
      kind: "math-list",
      items: [...baseItems, ...postItems],
      sourceSpan: spanUnion(base.sourceSpan, postscript.sourceSpan),
    };
  }

  const firstPost = postItems[0];
  let merged = baseAtom;
  let consumed = 0;
  if (
    firstPost?.kind === "atom" &&
    firstPost.nucleus.kind === "glyph" &&
    firstPost.nucleus.text === "\\prime"
  ) {
    const primes: TexMathAtom[] = [];
    let primeSpan = firstPost.sourceSpan;
    for (const item of postItems) {
      if (
        item.kind !== "atom" ||
        item.subscript ||
        item.superscript ||
        item.nucleus.kind !== "glyph" ||
        item.nucleus.text !== "\\prime"
      ) {
        break;
      }
      primes.push(item);
      primeSpan = spanUnion(primeSpan, item.sourceSpan);
      consumed += 1;
    }
    merged = {
      ...baseAtom,
      limits: "nolimits",
      superscript: {
        list: {
          kind: "math-list",
          items: primes,
          sourceSpan: primeSpan,
        },
        sourceSpan: primeSpan,
      },
      sourceSpan: spanUnion(baseAtom.sourceSpan, primeSpan),
    };
  } else if (
    firstPost?.kind === "atom" &&
    firstPost.nucleus.kind === "list" &&
    firstPost.nucleus.list.items.length === 0 &&
    (firstPost.subscript || firstPost.superscript)
  ) {
    merged = {
      ...baseAtom,
      limits: "nolimits",
      ...(firstPost.subscript ? { subscript: firstPost.subscript } : {}),
      ...(firstPost.superscript ? { superscript: firstPost.superscript } : {}),
      sourceSpan: spanUnion(baseAtom.sourceSpan, firstPost.sourceSpan),
    };
    consumed = 1;
  }

  return {
    kind: "math-list",
    items: [...baseItems.slice(0, -1), merged, ...postItems.slice(consumed)],
    sourceSpan: spanUnion(base.sourceSpan, postscript.sourceSpan),
  };
}

function substackRowBaselineOffsets(
  rows: readonly TexMathAlignedRowLayout[],
  fontProfile: TexMathFontProfile,
  baseAtPt: TexLength
): readonly number[] {
  const baselineSkip = roundTexPt(
    mathStyleParameterToPt(fontProfile, "stackNumUp", TEX_SUBSTACK_STYLE, baseAtPt) +
    mathStyleParameterToPt(fontProfile, "stackDenomDown", TEX_SUBSTACK_STYLE, baseAtPt)
  );
  const lineSkip = mathStyleParameterToPt(fontProfile, "stackVGap", TEX_SUBSTACK_STYLE, baseAtPt);
  const offsets = [0];
  for (let rowIndex = 1; rowIndex < rows.length; rowIndex += 1) {
    const previous = requireArrayValue(rows, rowIndex - 1);
    const current = requireArrayValue(rows, rowIndex);
    const naturalDistance = roundTexPt(previous.depth + current.height);
    const baselineDistance = baselineSkip - naturalDistance >= lineSkip
      ? baselineSkip
      : roundTexPt(naturalDistance + lineSkip);
    offsets.push(roundTexPt((offsets[rowIndex - 1] ?? 0) + baselineDistance));
  }
  return offsets;
}

function layoutMatrixNucleus(
  nucleus: TexMathMatrixNucleus,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  baseAtPt: TexLength,
  alphabet?: TexMathAlphabetCommand
): TexMathAtomLayout | null {
  const body = layoutMatrixBody(nucleus, fontProfile, style, baseAtPt, alphabet);
  if (!body) {
    return null;
  }
  if (nucleus.environment === "matrix") {
    return body;
  }
  return wrapMatrixWithDelimiters(body, nucleus.environment, fontProfile, style, baseAtPt, nucleus);
}

function layoutCasesNucleus(
  nucleus: TexMathCasesNucleus,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  baseAtPt: TexLength,
  alphabet?: TexMathAlphabetCommand
): TexMathAtomLayout | null {
  const body = layoutCasesBody(nucleus, fontProfile, style, baseAtPt, alphabet);
  if (!body) {
    return null;
  }
  return wrapCasesWithDelimiters(body, nucleus, fontProfile, style, baseAtPt);
}

function layoutCasesBody(
  nucleus: TexMathCasesNucleus,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  baseAtPt: TexLength,
  alphabet?: TexMathAlphabetCommand
): TexMathAtomLayout | null {
  const rowHeight = roundTexPt(
    fontProfile.layoutParameters.arrayStrutHeight * TEX_CASES_ARRAY_STRETCH
  );
  const rowDepth = roundTexPt(
    fontProfile.layoutParameters.arrayStrutDepth * TEX_CASES_ARRAY_STRETCH
  );
  const cellFontProfile = { ...fontProfile, arrayStretch: TEX_CASES_ARRAY_STRETCH };
  const rows = nucleus.rows.map((row) =>
    layoutMatrixRow(
      row,
      cellFontProfile,
      baseAtPt,
      alphabet,
      rowHeight,
      rowDepth,
      nucleus.displayStyle ? "display" : "text"
    )
  );
  if (
    !rows.every(row => row !== null) ||
    nucleus.rows.some((row) => row.cells.length > 2)
  ) {
    return null;
  }
  const concreteRows = rows;
  if (concreteRows.length === 0) {
    return mathAtomLayout({
      items: [],
      width: 0,
      height: 0,
      depth: 0,
      italicCorrection: 0,
      isCharacterNucleus: false,
      sourceSpan: nucleus.sourceSpan,
    });
  }

  const firstColumnWidth = roundTexPt(Math.max(0, ...concreteRows.map((row) => row.cells[0]?.hlist.width ?? 0)));
  const secondColumnWidth = roundTexPt(Math.max(0, ...concreteRows.map((row) => row.cells[1]?.hlist.width ?? 0)));
  const hasSecondColumn = concreteRows.some((row) => row.cells.length > 1);
  // amsmath's cases preamble is @{}l@{\quad}l@{}: \quad follows
  // the ambient text font's em, including non-10pt Beamer class sizes.
  const textFont = fontProfile.textFontProfile.resolveTextFont(
    fontProfile.textFontProfile.defaultFontState, baseAtPt, fontProfile.metricProvider
  );
  const columnGap = tfmToPt(textFont, textFont.data.fontdimen.quad);
  const width = roundTexPt(firstColumnWidth + (hasSecondColumn ? columnGap + secondColumnWidth : 0));
  const baselineOffsets = matrixRowBaselineOffsets(concreteRows);
  const lastRow = requireArrayValue(concreteRows, concreteRows.length - 1);
  const naturalHeight = roundTexPt(
    requireArrayValue(concreteRows, 0).height +
    (baselineOffsets[baselineOffsets.length - 1] ?? 0) +
    lastRow.depth
  );
  const axis = mathParameterToPt(fontProfile, "axisHeight", fontProfile.arrayAxisStyle === "text" ? "text" : style, baseAtPt);
  const height = roundTexPt(naturalHeight / 2 + axis);
  const depth = roundTexPt(naturalHeight - height);
  let baselineY = roundTexPt(-height + requireArrayValue(concreteRows, 0).height);
  const rowItems: TexMathChildHListLayoutItem[] = [];

  for (const [rowIndex, row] of concreteRows.entries()) {
    const rowChildren: TexMathHListItem[] = [];
    const firstCell = row.cells[0];
    const secondCell = row.cells[1];
    if (firstCell) {
      rowChildren.push(childHList(
        "cases-cell",
        0,
        0,
        firstCell.hlist,
        firstCell.sourceSpan
      ));
    }
    if (secondCell) {
      rowChildren.push(childHList(
        "cases-cell",
        roundTexPt(firstColumnWidth + columnGap),
        0,
        secondCell.hlist,
        secondCell.sourceSpan
      ));
    }
    rowItems.push(mathChildHListLayoutItem({
      kind: "hlist",
      role: "cases-row",
      x: 0,
      y: baselineY,
      width,
      height: row.height,
      depth: row.depth,
      sourceSpan: row.sourceSpan,
      items: rowChildren,
    }));
    baselineY = roundTexPt(-height + requireArrayValue(concreteRows, 0).height + (baselineOffsets[rowIndex + 1] ?? 0));
  }

  return mathAtomLayout({
    items: rowItems,
    width,
    height,
    depth,
    italicCorrection: 0,
    isCharacterNucleus: false,
    sourceSpan: nucleus.sourceSpan,
  });
}

function layoutArrayNucleus(
  nucleus: TexMathArrayNucleus,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  baseAtPt: TexLength,
  alphabet?: TexMathAlphabetCommand
): TexMathAtomLayout | null {
  const preambleItems = arrayPreambleItems(nucleus);
  const insertLayouts = layoutArrayPreambleInserts(preambleItems, fontProfile, baseAtPt, alphabet);
  if (!insertLayouts) {
    return null;
  }
  const cellInsertLayouts = layoutArrayCellInserts(nucleus.cellInserts ?? [], fontProfile, baseAtPt, alphabet);
  if (!cellInsertLayouts) {
    return null;
  }
  const rows = nucleus.rows.map((row) =>
    layoutArrayRow(row, nucleus.cellInserts ?? [], cellInsertLayouts, fontProfile, baseAtPt, alphabet)
  );
  if (
    !rows.every(row => row !== null) ||
    nucleus.rows.some((row) => row.cells.length > nucleus.columnAlignments.length)
  ) {
    return null;
  }
  const concreteRows = rows;
  if (concreteRows.length === 0 || nucleus.columnAlignments.length === 0) {
    return mathAtomLayout({
      items: [],
      width: 0,
      height: 0,
      depth: 0,
      italicCorrection: 0,
      isCharacterNucleus: false,
      sourceSpan: nucleus.sourceSpan,
    });
  }

  const columnCount = nucleus.columnAlignments.length;
  const columnWidths = Array.from({ length: columnCount }, (_, columnIndex) =>
    Math.max(0, ...concreteRows.map((row) => row.cells[columnIndex]?.hlist.width ?? 0))
  ).map(roundTexPt);
  const width = roundTexPt(columnWidths.reduce((sum, columnWidth) => sum + columnWidth, 0) +
    Array.from({ length: columnCount + 1 }, (_, boundaryIndex) =>
      arrayBoundaryWidth(preambleItems, boundaryIndex, columnCount, insertLayouts)
    ).reduce((sum, boundaryWidth) => sum + boundaryWidth, 0));
  const rowRules = nucleus.rowRules ?? [];
  const baselineOffsets = arrayRowBaselineOffsets(concreteRows, rowRules);
  const lastRow = requireArrayValue(concreteRows, concreteRows.length - 1);
  const topRuleHeight = arrayRowRuleBoundaryHeight(rowRules, 0);
  const bottomRuleHeight = arrayRowRuleBoundaryHeight(rowRules, concreteRows.length);
  const naturalHeight = roundTexPt(
    topRuleHeight +
    requireArrayValue(concreteRows, 0).height +
    (baselineOffsets[baselineOffsets.length - 1] ?? 0) +
    lastRow.depth +
    bottomRuleHeight
  );
  const axis = mathParameterToPt(fontProfile, "axisHeight", fontProfile.arrayAxisStyle === "text" ? "text" : style, baseAtPt);
  const height = roundTexPt(naturalHeight / 2 + axis);
  const depth = roundTexPt(naturalHeight - height);
  const firstBaselineY = roundTexPt(-height + topRuleHeight + requireArrayValue(concreteRows, 0).height);
  const rowItems: TexMathHListItem[] = [];

  for (const [rowIndex, row] of concreteRows.entries()) {
    const baselineY = roundTexPt(firstBaselineY + (baselineOffsets[rowIndex] ?? 0));
    appendArrayRowRules(
      rowItems,
      rowRules,
      rowIndex,
      width,
      arrayRowRuleBoundaryStartY(concreteRows, baselineOffsets, rowRules, rowIndex, firstBaselineY),
    );
    const rowChildren: TexMathHListItem[] = [];
    let cursor = 0;
    for (let columnIndex = 0; columnIndex < columnCount; columnIndex += 1) {
      const columnWidth = columnWidths[columnIndex] ?? 0;
      const cell = row.cells[columnIndex];
      cursor = appendArrayBoundaryItems(rowChildren, preambleItems, columnIndex, columnCount, cursor, row, insertLayouts);
      if (cell) {
        rowChildren.push(childHList(
          "array-cell",
          roundTexPt(cursor + arrayCellOffset(
            nucleus.columnAlignments[columnIndex] ?? "center",
            columnWidth,
            cell.hlist.width
          )),
          0,
          cell.hlist,
          cell.sourceSpan
        ));
      }
      cursor = roundTexPt(cursor + columnWidth);
    }
    appendArrayBoundaryItems(rowChildren, preambleItems, columnCount, columnCount, cursor, row, insertLayouts);
    rowItems.push(mathChildHListLayoutItem({
      kind: "hlist",
      role: "array-row",
      x: 0,
      y: baselineY,
      width,
      height: row.height,
      depth: row.depth,
      sourceSpan: row.sourceSpan,
      items: rowChildren,
    }));
  }
  appendArrayRowRules(
    rowItems,
    rowRules,
    concreteRows.length,
    width,
    arrayRowRuleBoundaryStartY(concreteRows, baselineOffsets, rowRules, concreteRows.length, firstBaselineY),
  );

  return mathAtomLayout({
    items: rowItems,
    width,
    height,
    depth,
    italicCorrection: 0,
    isCharacterNucleus: false,
    sourceSpan: nucleus.sourceSpan,
  });
}

function arrayRowBaselineOffsets(
  rows: readonly TexMathAlignedRowLayout[],
  rowRules: readonly TexMathArrayRowRule[]
): readonly number[] {
  const offsets = [0];
  for (let rowIndex = 1; rowIndex < rows.length; rowIndex += 1) {
    const previous = requireArrayValue(rows, rowIndex - 1);
    const current = requireArrayValue(rows, rowIndex);
    offsets.push(roundTexPt(
      (offsets[rowIndex - 1] ?? 0) +
      previous.depth +
      arrayRowRuleBoundaryHeight(rowRules, rowIndex) +
      current.height
    ));
  }
  return offsets;
}

function arrayRowRuleBoundaryHeight(
  rowRules: readonly TexMathArrayRowRule[],
  beforeRow: number
): number {
  return rowRules.filter((rule) => rule.beforeRow === beforeRow).length * TEX_LATEX_ARRAY_RULE_WIDTH_PT;
}

function arrayRowRuleBoundaryStartY(
  rows: readonly TexMathAlignedRowLayout[],
  baselineOffsets: readonly number[],
  rowRules: readonly TexMathArrayRowRule[],
  beforeRow: number,
  firstBaselineY: number
): number {
  if (beforeRow === 0) {
    const firstRow = rows[0];
    return roundTexPt(firstBaselineY - (firstRow?.height ?? 0) - arrayRowRuleBoundaryHeight(rowRules, 0));
  }
  const previousRow = rows[beforeRow - 1];
  return roundTexPt(firstBaselineY + (baselineOffsets[beforeRow - 1] ?? 0) + (previousRow?.depth ?? 0));
}

function appendArrayRowRules(
  items: TexMathHListItem[],
  rowRules: readonly TexMathArrayRowRule[],
  beforeRow: number,
  width: number,
  y: number
): void {
  let cursorY = y;
  for (const rule of rowRules) {
    if (rule.beforeRow !== beforeRow) {
      continue;
    }
    items.push(mathRuleLayoutItem({
      kind: "rule",
      role: "array-rule",
      x: 0,
      y: cursorY,
      width,
      height: TEX_LATEX_ARRAY_RULE_WIDTH_PT,
      sourceSpan: rule.sourceSpan,
    }));
    cursorY = roundTexPt(cursorY + TEX_LATEX_ARRAY_RULE_WIDTH_PT);
  }
}

function arrayPreambleItems(nucleus: TexMathArrayNucleus): readonly TexMathArrayPreambleItem[] {
  if (nucleus.preambleItems) {
    return nucleus.preambleItems;
  }
  return (nucleus.verticalRules ?? []).map((rule) => ({
    kind: "vertical-rule" as const,
    beforeColumn: rule.beforeColumn,
    sourceSpan: rule.sourceSpan,
  }));
}

function layoutArrayRow(
  row: TexMathAlignedRow,
  cellInserts: readonly TexMathArrayCellInsert[],
  cellInsertLayouts: ReadonlyMap<TexMathArrayCellInsert, TexMathHList>,
  fontProfile: TexMathFontProfile,
  baseAtPt: TexLength,
  alphabet?: TexMathAlphabetCommand
): TexMathAlignedRowLayout | null {
  const baseRow = layoutMatrixRow(row, fontProfile, baseAtPt, alphabet);
  if (!baseRow) {
    return null;
  }
  const cells = baseRow.cells.map((cell, columnIndex) => ({
    hlist: wrapArrayCellWithInserts(cell.hlist, cell.sourceSpan, columnIndex, cellInserts, cellInsertLayouts),
    sourceSpan: cell.sourceSpan,
  }));
  return mathAlignedRowLayout({
    cells,
    sourceSpan: row.sourceSpan,
    height: roundTexPt(Math.max(
      fontProfile.layoutParameters.arrayStrutHeight * (fontProfile.arrayStretch ?? 1),
      ...cells.map((cell) => cell.hlist.height)
    )),
    depth: roundTexPt(Math.max(
      fontProfile.layoutParameters.arrayStrutDepth * (fontProfile.arrayStretch ?? 1),
      ...cells.map((cell) => cell.hlist.depth)
    )),
  });
}

function layoutArrayCellInserts(
  inserts: readonly TexMathArrayCellInsert[],
  fontProfile: TexMathFontProfile,
  baseAtPt: TexLength,
  alphabet?: TexMathAlphabetCommand
): ReadonlyMap<TexMathArrayCellInsert, TexMathHList> | null {
  const layouts = new Map<TexMathArrayCellInsert, TexMathHList>();
  for (const insert of inserts) {
    const result = layoutTexMathList(insert.list, { fontProfile, style: "text", baseAtPt, ...(alphabet !== undefined ? { alphabet: alphabet } : {}) });
    if (!result.supported) {
      return null;
    }
    layouts.set(insert, result.hlist);
  }
  return layouts;
}

function wrapArrayCellWithInserts(
  hlist: TexMathHList,
  sourceSpan: TexMathSourceSpan,
  columnIndex: number,
  inserts: readonly TexMathArrayCellInsert[],
  layouts: ReadonlyMap<TexMathArrayCellInsert, TexMathHList>
): TexMathHList {
  const before = inserts.filter((insert) => insert.columnIndex === columnIndex && insert.position === "before");
  const after = inserts.filter((insert) => insert.columnIndex === columnIndex && insert.position === "after");
  if (before.length === 0 && after.length === 0) {
    return hlist;
  }
  const items: TexMathHListItem[] = [];
  let cursor = 0;
  let height: number = hlist.height;
  let depth: number = hlist.depth;
  for (const insert of before) {
    const insertHList = layouts.get(insert);
    if (!insertHList) {
      continue;
    }
    items.push(childHList("array-insert", cursor, 0, insertHList, insert.sourceSpan));
    cursor = roundTexPt(cursor + insertHList.width);
    height = Math.max(height, insertHList.height);
    depth = Math.max(depth, insertHList.depth);
  }
  items.push(childHList("nucleus", cursor, 0, hlist, sourceSpan));
  cursor = roundTexPt(cursor + hlist.width);
  for (const insert of after) {
    const insertHList = layouts.get(insert);
    if (!insertHList) {
      continue;
    }
    items.push(childHList("array-insert", cursor, 0, insertHList, insert.sourceSpan));
    cursor = roundTexPt(cursor + insertHList.width);
    height = Math.max(height, insertHList.height);
    depth = Math.max(depth, insertHList.depth);
  }
  return mathHList({
    kind: "math-hlist",
    style: hlist.style,
    width: roundTexPt(cursor),
    height: roundTexPt(height),
    depth: roundTexPt(depth),
    sourceSpan,
    items,
  });
}

function layoutArrayPreambleInserts(
  items: readonly TexMathArrayPreambleItem[],
  fontProfile: TexMathFontProfile,
  baseAtPt: TexLength,
  alphabet?: TexMathAlphabetCommand
): ReadonlyMap<TexMathArrayPreambleInsert, TexMathHList> | null {
  const layouts = new Map<TexMathArrayPreambleInsert, TexMathHList>();
  for (const item of items) {
    if (item.kind !== "insert") {
      continue;
    }
    const result = layoutTexMathList(item.list, { fontProfile, style: "text", baseAtPt, ...(alphabet !== undefined ? { alphabet: alphabet } : {}) });
    if (!result.supported) {
      return null;
    }
    layouts.set(item, result.hlist);
  }
  return layouts;
}

function appendArrayBoundaryItems(
  items: TexMathHListItem[],
  preambleItems: readonly TexMathArrayPreambleItem[],
  beforeColumn: number,
  columnCount: number,
  boundaryX: number,
  row: TexMathAlignedRowLayout,
  insertLayouts: ReadonlyMap<TexMathArrayPreambleInsert, TexMathHList>
): number {
  const boundaryItems = preambleItems.filter((item) => item.beforeColumn === beforeColumn);
  const replacesSpacing = boundaryItems.some((item) => item.kind === "insert" && item.mode === "replace-spacing");
  let cursor = beforeColumn > 0 && !replacesSpacing
    ? roundTexPt(boundaryX + TEX_MATRIX_ARRAY_COL_SEP_PT)
    : boundaryX;
  for (const [index, item] of boundaryItems.entries()) {
    if (item.kind === "vertical-rule") {
      const consumesRuleWidth = arrayBoundaryRuleConsumesWidth(boundaryItems[index - 1], item, boundaryItems[index + 1]);
      items.push(mathRuleLayoutItem({
        kind: "rule",
        role: "array-rule",
        x: roundTexPt(consumesRuleWidth ? cursor : cursor - TEX_LATEX_ARRAY_RULE_WIDTH_PT / 2),
        y: roundTexPt(0 - row.height),
        width: TEX_LATEX_ARRAY_RULE_WIDTH_PT,
        height: roundTexPt(row.height + row.depth),
        sourceSpan: item.sourceSpan,
      }));
      if (consumesRuleWidth) {
        cursor = roundTexPt(cursor + TEX_LATEX_ARRAY_RULE_WIDTH_PT);
      }
      if (arrayBoundaryItemsNeedDoubleRuleSep(item, boundaryItems[index + 1])) {
        cursor = roundTexPt(cursor + TEX_LATEX_DOUBLE_RULE_SEP_PT);
      }
      continue;
    }
    const hlist = insertLayouts.get(item);
    if (!hlist) {
      continue;
    }
    items.push(childHList("array-insert", cursor, 0, hlist, item.sourceSpan));
    cursor = roundTexPt(cursor + hlist.width);
    if (arrayBoundaryItemsNeedDoubleRuleSep(item, boundaryItems[index + 1])) {
      cursor = roundTexPt(cursor + TEX_LATEX_DOUBLE_RULE_SEP_PT);
    }
  }
  return beforeColumn < columnCount && !replacesSpacing
    ? roundTexPt(cursor + TEX_MATRIX_ARRAY_COL_SEP_PT)
    : cursor;
}

function arrayBoundaryWidth(
  preambleItems: readonly TexMathArrayPreambleItem[],
  beforeColumn: number,
  columnCount: number,
  insertLayouts: ReadonlyMap<TexMathArrayPreambleInsert, TexMathHList>
): number {
  const boundaryItems = preambleItems.filter((item) => item.beforeColumn === beforeColumn);
  const replacesSpacing = boundaryItems.some((item) => item.kind === "insert" && item.mode === "replace-spacing");
  const leftSpacing = beforeColumn > 0 && !replacesSpacing ? TEX_MATRIX_ARRAY_COL_SEP_PT : 0;
  const rightSpacing = beforeColumn < columnCount && !replacesSpacing ? TEX_MATRIX_ARRAY_COL_SEP_PT : 0;
  const itemWidth = boundaryItems.reduce((sum, item, index) => {
    if (item.kind === "vertical-rule") {
      return sum +
        (arrayBoundaryRuleConsumesWidth(boundaryItems[index - 1], item, boundaryItems[index + 1]) ? TEX_LATEX_ARRAY_RULE_WIDTH_PT : 0) +
        (arrayBoundaryItemsNeedDoubleRuleSep(item, boundaryItems[index + 1]) ? TEX_LATEX_DOUBLE_RULE_SEP_PT : 0);
    }
    return sum +
      (insertLayouts.get(item)?.width ?? 0) +
      (arrayBoundaryItemsNeedDoubleRuleSep(item, boundaryItems[index + 1]) ? TEX_LATEX_DOUBLE_RULE_SEP_PT : 0);
  }, 0);
  return roundTexPt(leftSpacing + itemWidth + rightSpacing);
}

function arrayBoundaryRuleConsumesWidth(
  left: TexMathArrayPreambleItem | undefined,
  rule: TexMathArrayPreambleItem | undefined,
  right: TexMathArrayPreambleItem | undefined
): boolean {
  return rule?.kind === "vertical-rule" &&
    ((left?.kind === "insert" && left.mode === "add-spacing") ||
      (right?.kind === "insert" && right.mode === "add-spacing"));
}

function arrayBoundaryItemsNeedDoubleRuleSep(
  left: TexMathArrayPreambleItem | undefined,
  right: TexMathArrayPreambleItem | undefined
): boolean {
  if (!left || !right) {
    return false;
  }
  return (left.kind === "vertical-rule" && right.kind === "vertical-rule") ||
    (left.kind === "insert" && left.mode === "add-spacing" && right.kind === "vertical-rule") ||
    (left.kind === "vertical-rule" && right.kind === "insert" && right.mode === "add-spacing");
}

function layoutSmallMatrixNucleus(
  nucleus: TexMathSmallMatrixNucleus,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  baseAtPt: TexLength,
  alphabet?: TexMathAlphabetCommand
): TexMathAtomLayout | null {
  const body = layoutSmallMatrixBody(nucleus, fontProfile, style, baseAtPt, alphabet);
  if (!body) {
    return null;
  }
  if ((nucleus.environment ?? "smallmatrix") === "smallmatrix") {
    return body;
  }
  return wrapMatrixWithDelimiters(
    body,
    smallMatrixDelimiterEnvironment(nucleus.environment ?? "smallmatrix"),
    fontProfile,
    style,
    baseAtPt,
    nucleus
  );
}

function layoutSmallMatrixBody(
  nucleus: TexMathSmallMatrixNucleus,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  baseAtPt: TexLength,
  alphabet?: TexMathAlphabetCommand
): TexMathAtomLayout | null {
  const rows = nucleus.rows.map((row) =>
    layoutSmallMatrixRow(row, fontProfile, baseAtPt, alphabet)
  );
  if (!rows.every((row) => row !== null)) {
    return null;
  }
  const concreteRows = rows;
  const outerGap = muToPt(fontProfile, style, baseAtPt, 3);
  if (concreteRows.length === 0) {
    return mathAtomLayout({
      items: [],
      width: roundTexPt(outerGap * 2),
      height: 0,
      depth: 0,
      italicCorrection: 0,
      isCharacterNucleus: false,
      sourceSpan: nucleus.sourceSpan,
    });
  }

  const columnCount = Math.max(...concreteRows.map((row) => row.cells.length));
  const columnWidths = Array.from({ length: columnCount }, (_, columnIndex) =>
    Math.max(0, ...concreteRows.map((row) => row.cells[columnIndex]?.hlist.width ?? 0))
  ).map(roundTexPt);
  // amsmath inserts \thickspace between the cell math boxes, in text
  // mode: .2777em of the ambient text font, independent of math style.
  const textFont = fontProfile.textFontProfile.resolveTextFont(
    fontProfile.textFontProfile.defaultFontState, baseAtPt, fontProfile.metricProvider
  );
  const columnGap = roundTexPt(0.2777 * tfmToPt(textFont, textFont.data.fontdimen.quad));
  const bodyWidth = roundTexPt(
    columnWidths.reduce((sum, columnWidth) => sum + columnWidth, 0) +
    Math.max(0, columnCount - 1) * columnGap
  );
  const width = roundTexPt(outerGap + bodyWidth + outerGap);
  const baselineOffsets = smallMatrixRowBaselineOffsets(concreteRows);
  const lastRow = requireArrayValue(concreteRows, concreteRows.length - 1);
  const naturalHeight = roundTexPt(
    requireArrayValue(concreteRows, 0).height +
    (baselineOffsets[baselineOffsets.length - 1] ?? 0) +
    lastRow.depth
  );
  const axis = mathParameterToPt(fontProfile, "axisHeight", style, baseAtPt);
  const height = roundTexPt(naturalHeight / 2 + axis);
  const depth = roundTexPt(naturalHeight - height);
  let baselineY = roundTexPt(-height + requireArrayValue(concreteRows, 0).height);
  const items: TexMathHListItem[] = [mathGlueLayoutItem({
    kind: "glue",
    x: 0,
    width: outerGap,
    mu: 3,
    stretch: 0,
    shrink: 0,
    source: "explicit",
    sourceSpan: nucleus.beginSourceSpan,
  })];

  for (const [rowIndex, row] of concreteRows.entries()) {
    const rowChildren: TexMathHListItem[] = [];
    let cursor = outerGap;
    for (let columnIndex = 0; columnIndex < columnCount; columnIndex += 1) {
      const columnWidth = columnWidths[columnIndex] ?? 0;
      const cell = row.cells[columnIndex];
      if (cell) {
        rowChildren.push(childHList(
          "smallmatrix-cell",
          roundTexPt(cursor - outerGap + matrixCellOffset(nucleus.columnAlignment ?? "center", columnWidth, cell.hlist.width)),
          0,
          cell.hlist,
          cell.sourceSpan
        ));
      }
      cursor = roundTexPt(cursor + columnWidth);
      if (columnIndex < columnCount - 1) {
        cursor = roundTexPt(cursor + columnGap);
      }
    }
    items.push(mathChildHListLayoutItem({
      kind: "hlist",
      role: "smallmatrix-row",
      x: outerGap,
      y: baselineY,
      width: bodyWidth,
      height: row.height,
      depth: row.depth,
      sourceSpan: row.sourceSpan,
      items: rowChildren,
    }));
    baselineY = roundTexPt(-height + requireArrayValue(concreteRows, 0).height + (baselineOffsets[rowIndex + 1] ?? 0));
  }

  items.push(mathGlueLayoutItem({
    kind: "glue",
    x: roundTexPt(outerGap + bodyWidth),
    width: outerGap,
    mu: 3,
    stretch: 0,
    shrink: 0,
    source: "explicit",
    sourceSpan: nucleus.endSourceSpan ?? nucleus.sourceSpan,
  }));

  return mathAtomLayout({
    items,
    width,
    height,
    depth,
    italicCorrection: 0,
    isCharacterNucleus: false,
    sourceSpan: nucleus.sourceSpan,
  });
}

function layoutMatrixBody(
  nucleus: TexMathMatrixNucleus,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  baseAtPt: TexLength,
  alphabet?: TexMathAlphabetCommand
): TexMathAtomLayout | null {
  const rows = nucleus.rows.map((row) =>
    layoutMatrixRow(row, fontProfile, baseAtPt, alphabet)
  );
  if (!rows.every((row) => row !== null)) {
    return null;
  }
  const concreteRows = rows;
  if (concreteRows.length === 0) {
    return mathAtomLayout({
      items: [],
      width: 0,
      height: 0,
      depth: 0,
      italicCorrection: 0,
      isCharacterNucleus: false,
      sourceSpan: nucleus.sourceSpan,
    });
  }

  const columnCount = Math.max(...concreteRows.map((row) => row.cells.length));
  const columnWidths = Array.from({ length: columnCount }, (_, columnIndex) =>
    Math.max(0, ...concreteRows.map((row) => row.cells[columnIndex]?.hlist.width ?? 0))
  ).map(roundTexPt);
  const width = roundTexPt(
    columnWidths.reduce((sum, columnWidth) => sum + columnWidth, 0) +
    Math.max(0, columnCount - 1) * 2 * TEX_MATRIX_ARRAY_COL_SEP_PT
  );
  const baselineOffsets = matrixRowBaselineOffsets(concreteRows);
  const lastRow = requireArrayValue(concreteRows, concreteRows.length - 1);
  const naturalHeight = roundTexPt(
    requireArrayValue(concreteRows, 0).height +
    (baselineOffsets[baselineOffsets.length - 1] ?? 0) +
    lastRow.depth
  );
  const axis = mathParameterToPt(fontProfile, "axisHeight", fontProfile.arrayAxisStyle === "text" ? "text" : style, baseAtPt);
  const height = roundTexPt(naturalHeight / 2 + axis);
  const depth = roundTexPt(naturalHeight - height);
  let baselineY = roundTexPt(-height + requireArrayValue(concreteRows, 0).height);
  const rowItems: TexMathChildHListLayoutItem[] = [];

  for (const [rowIndex, row] of concreteRows.entries()) {
    const rowChildren: TexMathHListItem[] = [];
    let cursor = 0;
    for (let columnIndex = 0; columnIndex < columnCount; columnIndex += 1) {
      const columnWidth = columnWidths[columnIndex] ?? 0;
      const cell = row.cells[columnIndex];
      if (cell) {
        rowChildren.push(childHList(
          "matrix-cell",
          roundTexPt(cursor + matrixCellOffset(nucleus.columnAlignment ?? "center", columnWidth, cell.hlist.width)),
          0,
          cell.hlist,
          cell.sourceSpan
        ));
      }
      cursor = roundTexPt(cursor + columnWidth);
      if (columnIndex < columnCount - 1) {
        cursor = roundTexPt(cursor + 2 * TEX_MATRIX_ARRAY_COL_SEP_PT);
      }
    }
    rowItems.push(mathChildHListLayoutItem({
      kind: "hlist",
      role: "matrix-row",
      x: 0,
      y: baselineY,
      width,
      height: row.height,
      depth: row.depth,
      sourceSpan: row.sourceSpan,
      items: rowChildren,
    }));
    baselineY = roundTexPt(-height + requireArrayValue(concreteRows, 0).height + (baselineOffsets[rowIndex + 1] ?? 0));
  }

  return mathAtomLayout({
    items: rowItems,
    width,
    height,
    depth,
    italicCorrection: 0,
    isCharacterNucleus: false,
    sourceSpan: nucleus.sourceSpan,
  });
}

function matrixCellOffset(
  alignment: TexMathArrayColumnAlignment,
  columnWidth: number,
  cellWidth: number
): number {
  switch (alignment) {
    case "left":
      return 0;
    case "right":
      return columnWidth - cellWidth;
    case "center":
      return (columnWidth - cellWidth) / 2;
  }
}

function layoutSmallMatrixRow(
  row: TexMathAlignedRow,
  fontProfile: TexMathFontProfile,
  baseAtPt: TexLength,
  alphabet?: TexMathAlphabetCommand
): TexMathAlignedRowLayout | null {
  const cells = row.cells.map((cell) => {
    const result = layoutTexMathList(cell.list, { fontProfile, style: "script", baseAtPt, ...(alphabet !== undefined ? { alphabet: alphabet } : {}) });
    return result.supported
      ? {
          hlist: result.hlist,
          sourceSpan: cell.sourceSpan,
        }
      : null;
  });
  if (!cells.every((cell) => cell !== null)) {
    return null;
  }
  const concreteCells = cells;
  return mathAlignedRowLayout({
    cells: concreteCells,
    sourceSpan: row.sourceSpan,
    height: roundTexPt(Math.max(0, ...concreteCells.map((cell) => cell.hlist.height))),
    depth: roundTexPt(Math.max(0, ...concreteCells.map((cell) => cell.hlist.depth))),
  });
}

function smallMatrixRowBaselineOffsets(rows: readonly TexMathAlignedRowLayout[]): readonly number[] {
  const offsets = [0];
  for (let rowIndex = 1; rowIndex < rows.length; rowIndex += 1) {
    const previous = requireArrayValue(rows, rowIndex - 1);
    const current = requireArrayValue(rows, rowIndex);
    const naturalDistance = roundTexPt(previous.depth + current.height);
    const baselineDistance = TEX_SMALLMATRIX_BASELINE_SKIP_PT - naturalDistance >= TEX_SMALLMATRIX_LINE_SKIP_PT
      ? TEX_SMALLMATRIX_BASELINE_SKIP_PT
      : roundTexPt(naturalDistance + TEX_SMALLMATRIX_LINE_SKIP_PT);
    offsets.push(roundTexPt((offsets[rowIndex - 1] ?? 0) + baselineDistance));
  }
  return offsets;
}

function arrayCellOffset(
  alignment: TexMathArrayColumnAlignment,
  columnWidth: number,
  cellWidth: number
): number {
  switch (alignment) {
    case "left":
      return 0;
    case "right":
      return columnWidth - cellWidth;
    case "center":
      return (columnWidth - cellWidth) / 2;
  }
}

function layoutMatrixRow(
  row: TexMathAlignedRow,
  fontProfile: TexMathFontProfile,
  baseAtPt: TexLength,
  alphabet?: TexMathAlphabetCommand,
  minimumHeight?: number,
  minimumDepth?: number,
  cellStyle: TexMathStyle = "text"
): TexMathAlignedRowLayout | null {
  const cells = row.cells.map((cell) => {
    const result = layoutTexMathList(cell.list, { fontProfile, style: cellStyle, baseAtPt, ...(alphabet !== undefined ? { alphabet: alphabet } : {}) });
    return result.supported
      ? {
          hlist: result.hlist,
          sourceSpan: cell.sourceSpan,
        }
      : null;
  });
  if (!cells.every((cell) => cell !== null)) {
    return null;
  }
  const concreteCells = cells;
  return mathAlignedRowLayout({
    cells: concreteCells,
    sourceSpan: row.sourceSpan,
    height: roundTexPt(Math.max(
      minimumHeight ?? fontProfile.layoutParameters.arrayStrutHeight * (fontProfile.arrayStretch ?? 1),
      ...concreteCells.map((cell) => cell.hlist.height)
    )),
    depth: roundTexPt(Math.max(
      minimumDepth ?? fontProfile.layoutParameters.arrayStrutDepth * (fontProfile.arrayStretch ?? 1),
      ...concreteCells.map((cell) => cell.hlist.depth)
    )),
  });
}

function matrixRowBaselineOffsets(rows: readonly TexMathAlignedRowLayout[]): readonly number[] {
  const offsets = [0];
  for (let rowIndex = 1; rowIndex < rows.length; rowIndex += 1) {
    const previous = requireArrayValue(rows, rowIndex - 1);
    const current = requireArrayValue(rows, rowIndex);
    offsets.push(roundTexPt(
      requireArrayValue(offsets, rowIndex - 1) +
      previous.depth +
      current.height
    ));
  }
  return offsets;
}

function wrapMatrixWithDelimiters(
  body: TexMathAtomLayout,
  environment: TexMathMatrixEnvironment,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  baseAtPt: TexLength,
  nucleus: Pick<TexMathMatrixNucleus | TexMathSmallMatrixNucleus, "beginSourceSpan" | "endSourceSpan" | "sourceSpan">
): TexMathAtomLayout | null {
  const delimiters = matrixDelimiters(environment);
  if (!delimiters) {
    return body;
  }
  const delimiterStyle = delimiterSizeStyle(style);
  const axis = mathParameterToPt(fontProfile, "axisHeight", delimiterStyle, baseAtPt);
  const targetHeight = leftRightDelimiterTarget(body.height, body.depth, axis);
  const left = layoutMathDelimiter(
    delimiters.left,
    fontProfile,
    delimiterStyle,
    baseAtPt,
    targetHeight,
    nucleus.beginSourceSpan
  );
  const right = layoutMathDelimiter(
    delimiters.right,
    fontProfile,
    delimiterStyle,
    baseAtPt,
    targetHeight,
    nucleus.endSourceSpan ?? nucleus.sourceSpan
  );
  if (!left || !right) {
    return null;
  }

  const bodyHList = mathHList({
    kind: "math-hlist",
    style: "text",
    items: body.items,
    width: body.width,
    height: body.height,
    depth: body.depth,
    sourceSpan: nucleus.sourceSpan,
  });
  const bodyChild = childHList("nucleus", left.width, 0, bodyHList, nucleus.sourceSpan);
  const shiftedRight = offsetDelimiterItems(right.items, roundTexPt(left.width + body.width), 0);
  const items = [
    ...left.items,
    bodyChild,
    ...shiftedRight,
  ];
  const width = roundTexPt(left.width + body.width + right.width);
  const height = Math.max(
    body.height,
    ...left.items.map((item) => 0 - item.y + item.height),
    ...shiftedRight.map((item) => 0 - item.y + item.height)
  );
  const depth = Math.max(
    body.depth,
    ...left.items.map((item) => item.y + item.depth),
    ...shiftedRight.map((item) => item.y + item.depth)
  );

  return mathAtomLayout({
    items,
    width,
    height: roundTexPt(height),
    depth: roundTexPt(Math.max(0, depth)),
    italicCorrection: 0,
    isCharacterNucleus: false,
    sourceSpan: nucleus.sourceSpan,
  });
}

function smallMatrixDelimiterEnvironment(environment: TexMathSmallMatrixEnvironment): TexMathMatrixEnvironment {
  switch (environment) {
    case "psmallmatrix":
      return "pmatrix";
    case "bsmallmatrix":
      return "bmatrix";
    case "Bsmallmatrix":
      return "Bmatrix";
    case "vsmallmatrix":
      return "vmatrix";
    case "Vsmallmatrix":
      return "Vmatrix";
    case "smallmatrix":
      return "matrix";
  }
}

function wrapCasesWithDelimiters(
  body: TexMathAtomLayout,
  nucleus: TexMathCasesNucleus,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  baseAtPt: TexLength
): TexMathAtomLayout | null {
  const delimiterStyle = delimiterSizeStyle(style);
  const axis = mathParameterToPt(fontProfile, "axisHeight", delimiterStyle, baseAtPt);
  const targetHeight = leftRightDelimiterTarget(body.height, body.depth, axis);
  const left = layoutMathDelimiter(
    "lbrace",
    fontProfile,
    delimiterStyle,
    baseAtPt,
    targetHeight,
    nucleus.beginSourceSpan
  );
  const right = layoutMathDelimiter(
    ".",
    fontProfile,
    delimiterStyle,
    baseAtPt,
    targetHeight,
    nucleus.endSourceSpan ?? nucleus.sourceSpan
  );
  if (!left || !right) {
    return null;
  }

  const bodyHList = mathHList({
    kind: "math-hlist",
    style: "text",
    items: body.items,
    width: body.width,
    height: body.height,
    depth: body.depth,
    sourceSpan: nucleus.sourceSpan,
  });
  const bodyChild = childHList("nucleus", left.width, 0, bodyHList, nucleus.sourceSpan);
  const shiftedRight = offsetDelimiterItems(right.items, roundTexPt(left.width + body.width), 0);
  const items = [
    ...left.items,
    bodyChild,
    ...shiftedRight,
  ];
  const width = roundTexPt(left.width + body.width + right.width);
  const height = Math.max(
    body.height,
    ...left.items.map((item) => 0 - item.y + item.height),
    ...shiftedRight.map((item) => 0 - item.y + item.height)
  );
  const depth = Math.max(
    body.depth,
    ...left.items.map((item) => item.y + item.depth),
    ...shiftedRight.map((item) => item.y + item.depth)
  );

  return mathAtomLayout({
    items,
    width,
    height: roundTexPt(height),
    depth: roundTexPt(Math.max(0, depth)),
    italicCorrection: 0,
    isCharacterNucleus: false,
    sourceSpan: nucleus.sourceSpan,
  });
}

function matrixDelimiters(
  environment: TexMathMatrixEnvironment
): { left: TexMathDelimiter; right: TexMathDelimiter } | null {
  switch (environment) {
    case "matrix":
      return null;
    case "pmatrix":
      return { left: "(", right: ")" };
    case "bmatrix":
      return { left: "[", right: "]" };
    case "Bmatrix":
      return { left: "lbrace", right: "rbrace" };
    case "vmatrix":
      return { left: "vert", right: "vert" };
    case "Vmatrix":
      return { left: "Vert", right: "Vert" };
  }
}

function alignCellHList(
  hlist: TexMathHList,
  list: TexMathList,
  columnIndex: number,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  baseAtPt: TexLength
): TexMathHList {
  if (columnIndex % 2 === 0) {
    return hlist;
  }
  const firstAtom = list.items.find((item): item is TexMathAtom => item.kind === "atom");
  if (!firstAtom) {
    return hlist;
  }
  const emptyOrd: TexMathAtom = {
    kind: "atom",
    atomClass: "ord",
    nucleus: {
      kind: "list",
      list: emptyListForSpan(firstAtom.sourceSpan),
      sourceSpan: firstAtom.sourceSpan,
    },
    sourceSpan: {
      start: firstAtom.sourceSpan.start,
      end: firstAtom.sourceSpan.start,
    },
  };
  const glue = texMathSpacingBetween(emptyOrd, firstAtom, style);
  if (!glue) {
    return hlist;
  }
  const width = muToPt(fontProfile, style, baseAtPt, glue.mu);
  return mathHList({
    ...hlist,
    width: roundTexPt(hlist.width + width),
    items: [
      mathGlueLayoutItem({
        kind: "glue",
        x: 0,
        width,
        mu: glue.mu,
        stretch: muToPt(fontProfile, style, baseAtPt, glue.stretchMu),
        shrink: muToPt(fontProfile, style, baseAtPt, glue.shrinkMu),
        source: glue.source,
        sourceSpan: glue.sourceSpan,
      }),
      ...hlist.items.map((item) => offsetMathLayoutItem(item, texHBoxOffsetX(width))),
    ],
  });
}

function emptyListForSpan(sourceSpan: TexMathSourceSpan): TexMathList {
  return {
    kind: "math-list",
    items: [],
    sourceSpan: {
      start: sourceSpan.start,
      end: sourceSpan.start,
    },
  };
}

function layoutFractionNucleus(
  nucleus: Extract<TexMathNucleus, { readonly kind: "fraction" }>,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  cramped: boolean,
  baseAtPt: TexLength,
  alphabet?: TexMathAlphabetCommand
): TexMathAtomLayout | null {
  const fractionStyle = nucleus.style ?? style;
  const fractionCramped = nucleus.style ? false : cramped;
  const numerator = layoutFractionList(
    nucleus.numerator,
    fontProfile,
    numeratorStyle(fractionStyle),
    fractionCramped,
    baseAtPt,
    alphabet
  );
  const denominator = layoutFractionList(
    nucleus.denominator,
    fontProfile,
    denominatorStyle(fractionStyle),
    true,
    baseAtPt,
    alphabet
  );
  if (!numerator || !denominator) {
    return null;
  }

  const numeratorWithStrut = nucleus.continued
    ? hlistWithMinimumHeightDepth(
      numerator,
      TEX_LATEX_STRUT_HEIGHT_PT * (baseAtPt / 10),
      TEX_LATEX_STRUT_DEPTH_PT * (baseAtPt / 10)
    )
    : numerator;
  const fractionWidth = roundTexPt(Math.max(numeratorWithStrut.width, denominator.width));
  const leftDelimiter = nucleus.leftDelimiter ?? ".";
  const rightDelimiter = nucleus.rightDelimiter ?? ".";
  const hasVisibleDelimiters = leftDelimiter !== "." || rightDelimiter !== ".";
  const bodyX = hasVisibleDelimiters ? 0 : TEX_NULL_DELIMITER_SPACE_PT;
  const defaultRuleThickness = mathExtensionParameterToPt(fontProfile, "defaultRuleThickness", fractionStyle, baseAtPt);
  const thickness = nucleus.ruleThickness ?? defaultRuleThickness;
  const axis = mathParameterToPt(fontProfile, "axisHeight", fractionStyle, baseAtPt);
  let shiftUp: number;
  let shiftDown: number;
  if (fractionStyle === "display") {
    shiftUp = mathParameterToPt(fontProfile, "num1", fractionStyle, baseAtPt);
    shiftDown = mathParameterToPt(fontProfile, "denom1", fractionStyle, baseAtPt);
  } else {
    shiftUp = mathParameterToPt(fontProfile, thickness === 0 ? "num3" : "num2", fractionStyle, baseAtPt);
    shiftDown = mathParameterToPt(fontProfile, "denom2", fractionStyle, baseAtPt);
  }

  if (thickness === 0) {
    const clearance = fractionStyle === "display" ? 7 * defaultRuleThickness : 3 * defaultRuleThickness;
    const delta = (clearance - ((shiftUp - numeratorWithStrut.depth) - (denominator.height - shiftDown))) / 2;
    if (delta > 0) {
      shiftUp += delta;
      shiftDown += delta;
    }
  } else {
    const halfThickness = thickness / 2;
    const clearance = fractionStyle === "display" ? 3 * thickness : thickness;
    const delta1 = clearance - ((shiftUp - numeratorWithStrut.depth) - (axis + halfThickness));
    const delta2 = clearance - ((axis - halfThickness) - (denominator.height - shiftDown));
    if (delta1 > 0) {
      shiftUp += delta1;
    }
    if (delta2 > 0) {
      shiftDown += delta2;
    }
  }

  const reboxedNumerator = reboxSingleCharacterItalicCorrection(
    numeratorWithStrut,
    texLength(fractionWidth)
  );
  const reboxedDenominator = reboxSingleCharacterItalicCorrection(
    denominator,
    texLength(fractionWidth)
  );
  const numeratorX = numeratorAlignmentOffset(
    nucleus.continued?.numeratorAlignment ?? "center",
    fractionWidth,
    numeratorWithStrut.width
  );

  const numeratorChild = childHList(
    "nucleus",
    bodyX + numeratorX,
    -shiftUp,
    reboxedNumerator,
    numeratorWithStrut.sourceSpan
  );
  const denominatorChild = childHList(
    "nucleus",
    bodyX + (fractionWidth - denominator.width) / 2,
    shiftDown,
    reboxedDenominator,
    denominator.sourceSpan
  );
  const bodyItems: TexMathHListItem[] = [numeratorChild];
  if (thickness !== 0) {
    bodyItems.push(mathRuleLayoutItem({
      kind: "rule",
      role: "fraction-rule",
      x: bodyX,
      y: roundTexPt(-(axis + thickness / 2)),
      width: fractionWidth,
      height: roundTexPt(thickness),
      sourceSpan: nucleus.sourceSpan,
    }));
  }
  bodyItems.push(denominatorChild);

  const bodyWidth = roundTexPt(fractionWidth + (hasVisibleDelimiters ? 0 : 2 * TEX_NULL_DELIMITER_SPACE_PT));
  const height = roundTexPt(shiftUp + numeratorWithStrut.height);
  const depth = roundTexPt(denominator.depth + shiftDown);

  if (hasVisibleDelimiters) {
    return wrapFractionWithDelimiters({
      items: bodyItems,
      width: texLength(bodyWidth),
      height: texLength(height),
      depth: texLength(depth),
      leftDelimiter,
      rightDelimiter,
      fontProfile,
      delimiterStyle: nucleus.delimiterStyle ?? delimiterSizeStyle(fractionStyle),
      style: fractionStyle,
      baseAtPt,
      sourceSpan: nucleus.sourceSpan,
    });
  }

  if (nucleus.continued) {
    bodyItems.push(mathKernLayoutItem({
      kind: "kern",
      x: bodyWidth,
      width: -TEX_NULL_DELIMITER_SPACE_PT,
      reason: "fraction-kern",
      sourceSpan: nucleus.sourceSpan,
    }));
  }

  return mathAtomLayout({
    items: bodyItems,
    width: roundTexPt(bodyWidth + (nucleus.continued ? -TEX_NULL_DELIMITER_SPACE_PT : 0)),
    height,
    depth,
    italicCorrection: 0,
    isCharacterNucleus: false,
    sourceSpan: nucleus.sourceSpan,
  });
}

function wrapFractionWithDelimiters(params: {
  readonly items: readonly TexMathHListItem[];
  readonly width: TexLength;
  readonly height: TexLength;
  readonly depth: TexLength;
  readonly delimiterStyle: TexMathStyle;
  readonly leftDelimiter: TexMathDelimiter;
  readonly rightDelimiter: TexMathDelimiter;
  readonly fontProfile: TexMathFontProfile;
  readonly style: TexMathStyle;
  readonly baseAtPt: TexLength;
  readonly sourceSpan: TexMathSourceSpan;
}): TexMathAtomLayout | null {
  const delimiterStyle = params.delimiterStyle;
  const targetHeight = mathParameterToPt(
    params.fontProfile,
    params.style === "display" ? "delim1" : "delim2",
    params.style,
    params.baseAtPt
  );
  const left = layoutMathDelimiter(
    params.leftDelimiter,
    params.fontProfile,
    delimiterStyle,
    params.baseAtPt,
    targetHeight,
    params.sourceSpan
  );
  const right = layoutMathDelimiter(
    params.rightDelimiter,
    params.fontProfile,
    delimiterStyle,
    params.baseAtPt,
    targetHeight,
    params.sourceSpan
  );
  if (!left || !right) {
    return null;
  }

  const bodyHList = mathHList({
    kind: "math-hlist",
    style: params.style,
    items: params.items,
    width: params.width,
    height: params.height,
    depth: params.depth,
    sourceSpan: params.sourceSpan,
  });
  const bodyChild = childHList("nucleus", left.width, 0, bodyHList, params.sourceSpan);
  const shiftedRight = offsetDelimiterItems(right.items, roundTexPt(left.width + params.width), 0);
  const items = [
    ...left.items,
    bodyChild,
    ...shiftedRight,
  ];
  const width = roundTexPt(left.width + params.width + right.width);
  const height = Math.max(
    params.height,
    ...left.items.map((item) => 0 - item.y + item.height),
    ...shiftedRight.map((item) => 0 - item.y + item.height)
  );
  const depth = Math.max(
    params.depth,
    ...left.items.map((item) => item.y + item.depth),
    ...shiftedRight.map((item) => item.y + item.depth)
  );

  return mathAtomLayout({
    items,
    width,
    height: roundTexPt(height),
    depth: roundTexPt(Math.max(0, depth)),
    italicCorrection: 0,
    isCharacterNucleus: false,
    sourceSpan: params.sourceSpan,
  });
}

function layoutFractionList(
  list: TexMathList,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  cramped: boolean,
  baseAtPt: TexLength,
  alphabet?: TexMathAlphabetCommand
): TexMathHList | null {
  const result = layoutTexMathList(list, { fontProfile, style, cramped, baseAtPt, ...(alphabet !== undefined ? { alphabet: alphabet } : {}) });
  return result.supported ? omitSingleCharacterCleanBoxItalicCorrection(result.hlist, list) : null;
}

function hlistWithMinimumHeightDepth(
  hlist: TexMathHList,
  minHeight: number,
  minDepth: number
): TexMathHList {
  return mathHList({
    ...hlist,
    height: roundTexPt(Math.max(hlist.height, minHeight)),
    depth: roundTexPt(Math.max(hlist.depth, minDepth)),
  });
}

function numeratorAlignmentOffset(
  alignment: "left" | "center" | "right",
  fractionWidth: number,
  numeratorWidth: number
): number {
  if (alignment === "left") {
    return 0;
  }
  if (alignment === "right") {
    return roundTexPt(fractionWidth - numeratorWidth);
  }
  return roundTexPt((fractionWidth - numeratorWidth) / 2);
}

function layoutRadicalNucleus(
  nucleus: Extract<TexMathNucleus, { readonly kind: "radical" }>,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  _cramped: boolean,
  baseAtPt: TexLength,
  alphabet?: TexMathAlphabetCommand
): TexMathAtomLayout | null {
  if (alphabet === "bm") {
    return layoutRadicalNucleus(nucleus, boldMathVersion(fontProfile, baseAtPt), style, _cramped, baseAtPt, "boldsymbol");
  }
  // Indexed roots build both degree and radicand in fresh math boxes;
  // the primitive unindexed square root keeps the ambient family.
  const innerAlphabet = nucleus.degree ? freshFormulaAlphabet(alphabet) : alphabet;
  const radicand = layoutRadicandList(nucleus.radicand, fontProfile, style, true, baseAtPt, innerAlphabet);
  if (!radicand) {
    return null;
  }

  const thickness = mathExtensionParameterToPt(fontProfile, "defaultRuleThickness", style, baseAtPt);
  let clearance = radicalInitialClearance(fontProfile, style, baseAtPt, thickness);
  const targetHeight = radicand.height + radicand.depth + clearance + thickness;
  const delimiter = selectRadicalDelimiter(fontProfile, style, baseAtPt, targetHeight, nucleus.sourceSpan);
  if (!delimiter) {
    return null;
  }
  const delta = delimiter.depth - (radicand.height + radicand.depth + clearance);
  if (delta > 0) {
    clearance += delta / 2;
  }
  const overbarThickness = delimiter.height;
  const radicalY = roundTexPt(-(radicand.height + clearance));
  const ruleY = roundTexPt(radicalY - overbarThickness);
  const radicalItems = delimiter.items.map((item) => mathGlyphLayoutItem({
    ...item,
    y: roundTexPt(item.y + radicalY),
  }));
  const rule = mathRuleLayoutItem({
    kind: "rule",
    role: "radical-rule",
    x: delimiter.width,
    y: ruleY,
    width: radicand.width,
    height: roundTexPt(overbarThickness),
    sourceSpan: nucleus.sourceSpan,
  });
  const radicandChild = childHList(
    "nucleus",
    delimiter.width,
    0,
    radicand,
    nucleus.radicand.sourceSpan
  );
  const height = Math.max(
    radicand.height,
    ...radicalItems.map((item) => 0 - item.y + item.height),
    // TeX overbar adds a top kern of default_rule_thickness, which can
    // differ from the selected radical glyph's painted bar thickness.
    0 - rule.y + thickness
  );
  const depth = Math.max(
    radicand.depth,
    ...radicalItems.map((item) => item.y + item.depth)
  );
  const squareRootLayout = mathAtomLayout({
    items: [...radicalItems, rule, radicandChild],
    width: roundTexPt(delimiter.width + radicand.width),
    height: roundTexPt(height),
    depth: roundTexPt(Math.max(0, depth)),
    italicCorrection: 0,
    isCharacterNucleus: false,
    sourceSpan: nucleus.sourceSpan,
  });

  if (!nucleus.degree) {
    return squareRootLayout;
  }

  const degree = layoutTexMathList(nucleus.degree, {
    fontProfile,
    style: "scriptscript",
    cramped: false,
    baseAtPt,
    ...(innerAlphabet !== undefined ? { alphabet: innerAlphabet } : {}),
  });
  if (!degree.supported) {
    return null;
  }

  const degreeHList = omitSingleCharacterCleanBoxItalicCorrection(degree.hlist, nucleus.degree);
  const leadKern = muToPt(fontProfile, style, baseAtPt, 5);
  const backKern = muToPt(fontProfile, style, baseAtPt, -10);
  const degreeRaise = roundTexPt(0.6 * (squareRootLayout.height - squareRootLayout.depth));
  const radicalX = roundTexPt(leadKern + degreeHList.width + backKern);
  const items = [
    mathKernLayoutItem({
      kind: "kern",
      x: 0,
      width: leadKern,
      reason: "operator-kern",
      sourceSpan: nucleus.degree.sourceSpan,
    }),
    childHList("radical-degree", leadKern, -degreeRaise, degreeHList, nucleus.degree.sourceSpan),
    mathKernLayoutItem({
      kind: "kern",
      x: roundTexPt(leadKern + degreeHList.width),
      width: backKern,
      reason: "operator-kern",
      sourceSpan: nucleus.degree.sourceSpan,
    }),
    ...squareRootLayout.items.map((item) =>
      offsetMathLayoutItem(item, texHBoxOffsetX(radicalX))
    ),
  ];

  return mathAtomLayout({
    items,
    width: roundTexPt(radicalX + squareRootLayout.width),
    height: roundTexPt(Math.max(squareRootLayout.height, degreeRaise + degreeHList.height)),
    depth: roundTexPt(Math.max(squareRootLayout.depth, degreeHList.depth - degreeRaise, 0)),
    italicCorrection: 0,
    isCharacterNucleus: false,
    sourceSpan: nucleus.sourceSpan,
  });
}

function layoutRadicandList(
  list: TexMathList,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  cramped: boolean,
  baseAtPt: TexLength,
  alphabet?: TexMathAlphabetCommand
): TexMathHList | null {
  const result = layoutTexMathList(list, { fontProfile, style, cramped, baseAtPt, ...(alphabet !== undefined ? { alphabet: alphabet } : {}) });
  return result.supported ? omitSingleCharacterCleanBoxItalicCorrection(result.hlist, list) : null;
}

function layoutBoxedNucleus(
  nucleus: TexMathBoxedNucleus,
  fontProfile: TexMathFontProfile,
  baseAtPt: TexLength,
  alphabet?: TexMathAlphabetCommand
): TexMathAtomLayout | null {
  const body = layoutTexMathList(nucleus.body, {
    fontProfile,
    style: "display",
    cramped: false,
    baseAtPt,
    ...(alphabet !== undefined ? { alphabet: alphabet } : {}),
  });
  if (!body.supported) {
    return null;
  }
  const rule = TEX_LATEX_FBOX_RULE_PT;
  const sep = TEX_LATEX_FBOX_SEP_PT;
  const width = roundTexPt(body.hlist.width + 2 * (rule + sep));
  const height = roundTexPt(body.hlist.height + sep + rule);
  const depth = roundTexPt(body.hlist.depth + sep + rule);
  const sideHeight = roundTexPt(height + depth);
  const bodyChild = childHList(
    "boxed-body",
    roundTexPt(rule + sep),
    0,
    body.hlist,
    nucleus.body.sourceSpan
  );
  const frameRules: TexMathRuleLayoutItem[] = [
    mathRuleLayoutItem({
      kind: "rule",
      role: "boxed-rule",
      x: 0,
      y: -height,
      width,
      height: rule,
      sourceSpan: nucleus.commandSourceSpan,
    }),
    mathRuleLayoutItem({
      kind: "rule",
      role: "boxed-rule",
      x: 0,
      y: -height,
      width: rule,
      height: sideHeight,
      sourceSpan: nucleus.commandSourceSpan,
    }),
    mathRuleLayoutItem({
      kind: "rule",
      role: "boxed-rule",
      x: roundTexPt(width - rule),
      y: -height,
      width: rule,
      height: sideHeight,
      sourceSpan: nucleus.commandSourceSpan,
    }),
    mathRuleLayoutItem({
      kind: "rule",
      role: "boxed-rule",
      x: 0,
      y: roundTexPt(body.hlist.depth + sep),
      width,
      height: rule,
      sourceSpan: nucleus.commandSourceSpan,
    }),
  ];
  return mathAtomLayout({
    items: [requireArrayValue(frameRules, 0), requireArrayValue(frameRules, 1), bodyChild, requireArrayValue(frameRules, 2), requireArrayValue(frameRules, 3)],
    width,
    height,
    depth,
    italicCorrection: 0,
    isCharacterNucleus: false,
    sourceSpan: nucleus.sourceSpan,
  });
}

function layoutSmashNucleus(
  nucleus: TexMathSmashNucleus,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  cramped: boolean,
  baseAtPt: TexLength,
  alphabet?: TexMathAlphabetCommand
): TexMathAtomLayout | null {
  const body = layoutTexMathList(nucleus.body, {
    fontProfile,
    style,
    cramped,
    baseAtPt,
    ...(alphabet !== undefined ? { alphabet: alphabet } : {}),
  });
  if (!body.supported) {
    return null;
  }
  const bodyChild = childHList("nucleus", 0, 0, body.hlist, nucleus.body.sourceSpan);
  return mathAtomLayout({
    items: [bodyChild],
    width: body.hlist.width,
    height: nucleus.smashHeight ? 0 : body.hlist.height,
    depth: nucleus.smashDepth ? 0 : body.hlist.depth,
    italicCorrection: 0,
    isCharacterNucleus: false,
    sourceSpan: nucleus.sourceSpan,
  });
}

function layoutPhantomNucleus(
  nucleus: TexMathPhantomNucleus,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  cramped: boolean,
  baseAtPt: TexLength,
  alphabet?: TexMathAlphabetCommand
): TexMathAtomLayout | null {
  const body = layoutTexMathList(nucleus.body, {
    fontProfile,
    style,
    cramped,
    baseAtPt,
    ...(alphabet !== undefined ? { alphabet: alphabet } : {}),
  });
  if (!body.supported) {
    return null;
  }
  return mathAtomLayout({
    items: [],
    width: nucleus.preserveWidth ? body.hlist.width : 0,
    height: nucleus.preserveVertical ? body.hlist.height : 0,
    depth: nucleus.preserveVertical ? body.hlist.depth : 0,
    italicCorrection: 0,
    isCharacterNucleus: false,
    sourceSpan: nucleus.sourceSpan,
  });
}

function layoutShiftBoxNucleus(
  nucleus: TexMathShiftBoxNucleus,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  cramped: boolean,
  baseAtPt: TexLength,
  alphabet?: TexMathAlphabetCommand
): TexMathAtomLayout | null {
  const body = layoutTexMathList(nucleus.body, {
    fontProfile,
    style,
    cramped,
    baseAtPt,
    ...(alphabet !== undefined ? { alphabet: alphabet } : {}),
  });
  if (!body.supported) {
    return null;
  }
  const shift = nucleus.direction === "raise" ? 0 - nucleus.amount : nucleus.amount;
  const bodyChild = childHList("nucleus", 0, roundTexPt(shift), body.hlist, nucleus.body.sourceSpan);
  return mathAtomLayout({
    items: [bodyChild],
    width: body.hlist.width,
    height: roundTexPt(Math.max(0, 0 - bodyChild.y + body.hlist.height)),
    depth: roundTexPt(Math.max(0, bodyChild.y + body.hlist.depth)),
    italicCorrection: 0,
    isCharacterNucleus: false,
    sourceSpan: nucleus.sourceSpan,
  });
}

function layoutVCenterNucleus(
  nucleus: TexMathVCenterNucleus,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  cramped: boolean,
  baseAtPt: TexLength,
  alphabet?: TexMathAlphabetCommand
): TexMathAtomLayout | null {
  if (!isSupportedVCenterHBoxBody(nucleus.body)) {
    return null;
  }
  const body = layoutTexMathList(nucleus.body, {
    fontProfile,
    style,
    cramped,
    baseAtPt,
    ...(alphabet !== undefined ? { alphabet: alphabet } : {}),
  });
  if (!body.supported) {
    return null;
  }
  const naturalHeight = roundTexPt(body.hlist.height + body.hlist.depth);
  const axis = mathParameterToPt(fontProfile, "axisHeight", style, baseAtPt);
  const height = roundTexPt(naturalHeight / 2 + axis);
  const depth = roundTexPt(Math.max(0, naturalHeight - height));
  const bodyChild = childHList(
    "vcenter-body",
    0,
    roundTexPt(-height + body.hlist.height),
    body.hlist,
    nucleus.body.sourceSpan
  );
  return mathAtomLayout({
    items: [bodyChild],
    width: body.hlist.width,
    height,
    depth,
    italicCorrection: 0,
    isCharacterNucleus: false,
    sourceSpan: nucleus.sourceSpan,
  });
}

function isSupportedVCenterHBoxBody(list: TexMathList): boolean {
  if (list.items.length !== 1) {
    return false;
  }
  const item = list.items[0];
  return item?.kind === "atom" &&
    item.subscript === undefined &&
    item.superscript === undefined &&
    item.nucleus.kind === "text" &&
    item.nucleus.command === "hbox";
}

function layoutRuleNucleus(nucleus: TexMathRuleNucleus): TexMathAtomLayout {
  const width = roundTexPt(nucleus.width);
  const ruleHeight = roundTexPt(nucleus.height);
  const raisedHeight = nucleus.height + nucleus.raise;
  const rule = mathRuleLayoutItem({
    kind: "rule",
    role: "literal-rule",
    x: 0,
    y: roundTexPt(0 - raisedHeight),
    width,
    height: ruleHeight,
    sourceSpan: nucleus.sourceSpan,
  });
  return mathAtomLayout({
    items: [rule],
    width,
    height: roundTexPt(Math.max(0, raisedHeight)),
    depth: roundTexPt(Math.max(0, 0 - nucleus.raise)),
    italicCorrection: 0,
    isCharacterNucleus: false,
    sourceSpan: nucleus.sourceSpan,
  });
}

function layoutLineNucleus(
  nucleus: TexMathLineNucleus,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  cramped: boolean,
  baseAtPt: TexLength,
  alphabet?: TexMathAlphabetCommand
): TexMathAtomLayout | null {
  const thickness = mathExtensionParameterToPt(fontProfile, "defaultRuleThickness", style, baseAtPt);
  if (nucleus.command === "overline") {
    return layoutOverlineNucleus(nucleus, fontProfile, style, baseAtPt, thickness, alphabet);
  }
  return layoutUnderlineNucleus(nucleus, fontProfile, style, cramped, baseAtPt, thickness, alphabet);
}

function layoutOverlineNucleus(
  nucleus: TexMathLineNucleus,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  baseAtPt: TexLength,
  thickness: number,
  alphabet?: TexMathAlphabetCommand
): TexMathAtomLayout | null {
  const body = layoutLineBody(nucleus.body, fontProfile, style, true, baseAtPt, alphabet);
  if (!body) {
    return null;
  }
  const ruleY = roundTexPt(-(body.height + 4 * thickness));
  const height = roundTexPt(body.height + 5 * thickness);
  const rule = mathRuleLayoutItem({
    kind: "rule",
    role: "overline-rule",
    x: 0,
    y: ruleY,
    width: body.width,
    height: roundTexPt(thickness),
    sourceSpan: nucleus.commandSourceSpan,
  });
  const bodyChild = childHList("nucleus", 0, 0, body, nucleus.body.sourceSpan);
  return mathAtomLayout({
    items: [rule, bodyChild],
    width: body.width,
    height,
    depth: body.depth,
    italicCorrection: 0,
    isCharacterNucleus: false,
    sourceSpan: nucleus.sourceSpan,
  });
}

function layoutUnderlineNucleus(
  nucleus: TexMathLineNucleus,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  cramped: boolean,
  baseAtPt: TexLength,
  thickness: number,
  alphabet?: TexMathAlphabetCommand
): TexMathAtomLayout | null {
  const body = layoutLineBody(nucleus.body, fontProfile, style, cramped, baseAtPt, alphabet);
  if (!body) {
    return null;
  }
  const ruleY = roundTexPt(body.depth + 3 * thickness);
  const rule = mathRuleLayoutItem({
    kind: "rule",
    role: "underline-rule",
    x: 0,
    y: ruleY,
    width: body.width,
    height: roundTexPt(thickness),
    sourceSpan: nucleus.commandSourceSpan,
  });
  const bodyChild = childHList("nucleus", 0, 0, body, nucleus.body.sourceSpan);
  return mathAtomLayout({
    items: [bodyChild, rule],
    width: body.width,
    height: body.height,
    depth: roundTexPt(body.depth + 5 * thickness),
    italicCorrection: 0,
    isCharacterNucleus: false,
    sourceSpan: nucleus.sourceSpan,
  });
}

function layoutLineBody(
  list: TexMathList,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  cramped: boolean,
  baseAtPt: TexLength,
  alphabet?: TexMathAlphabetCommand
): TexMathHList | null {
  const result = layoutTexMathList(list, { fontProfile, style, cramped, baseAtPt, ...(alphabet !== undefined ? { alphabet: alphabet } : {}) });
  return result.supported ? omitSingleCharacterCleanBoxItalicCorrection(result.hlist, list) : null;
}

function layoutVerticalDotsNucleus(
  nucleus: Extract<TexMathNucleus, { readonly kind: "vertical-dots" | "diagonal-dots" }>,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  baseAtPt: TexLength
): TexMathAtomLayout {
  const font = fontProfile.resolveMathFont({ family: "letters", style, baseAtPt });
  const metric = requiredCharMetric(font, 58);
  const dotWidth = roundTexPt(tfmToPt(font, metric.width));
  const dotHeight = roundTexPt(tfmToPt(font, metric.height));
  const dotDepth = roundTexPt(tfmToPt(font, metric.depth));
  const makeDot = (x: number, y: number): TexMathGlyphLayoutItem => mathGlyphLayoutItem({
    kind: "glyph",
    fontId: font.id,
    atPt: font.atPt,
    family: "letters",
    code: 58,
    text: nucleus.kind === "vertical-dots" ? "\\vdots" : "\\ddots",
    x: roundTexPt(x),
    y: roundTexPt(y),
    width: dotWidth,
    height: dotHeight,
    depth: dotDepth,
    italicCorrection: 0,
    sourceSpan: nucleus.commandSourceSpan,
  });
  if (nucleus.kind === "vertical-dots") {
    return mathAtomLayout({
      items: [makeDot(0, -8), makeDot(0, -4), makeDot(0, 0)],
      width: dotWidth,
      height: roundTexPt(14 + dotHeight),
      depth: dotDepth,
      italicCorrection: 0,
      isCharacterNucleus: false,
      sourceSpan: nucleus.sourceSpan,
    });
  }
  const oneMu = muToPt(fontProfile, style, baseAtPt, 1);
  const twoMu = muToPt(fontProfile, style, baseAtPt, 2);
  const firstX = oneMu;
  const secondX = roundTexPt(firstX + dotWidth + twoMu);
  const thirdX = roundTexPt(secondX + dotWidth + twoMu);
  return mathAtomLayout({
    items: [makeDot(firstX, -7), makeDot(secondX, -4), makeDot(thirdX, -1)],
    width: roundTexPt(thirdX + dotWidth + oneMu),
    height: roundTexPt(14 + dotHeight),
    depth: Math.max(0, roundTexPt(dotDepth - 1)),
    italicCorrection: 0,
    isCharacterNucleus: false,
    sourceSpan: nucleus.sourceSpan,
  });
}

function layoutBraceNucleus(
  nucleus: Extract<TexMathNucleus, { readonly kind: "brace" }>,
  fontProfile: TexMathFontProfile,
  baseAtPt: TexLength,
  alphabet?: TexMathAlphabetCommand
): TexMathAtomLayout | null {
  // LaTeX opens a fresh $...$ formula in the brace's alignment box,
  // resetting an inherited math alphabet. Bold math versions still apply.
  const bodyResult = layoutTexMathList(nucleus.body, {
    fontProfile,
    style: "display",
    baseAtPt,
    ...((alphabet === "boldsymbol" || alphabet === "bm") ? { alphabet } : {}),
  });
  if (!bodyResult.supported) {
    return null;
  }
  const body = omitSingleCharacterCleanBoxItalicCorrection(bodyResult.hlist, nucleus.body);
  const font = fontProfile.resolveMathFont({ family: "extension", style: "display", baseAtPt });
  const codes = nucleus.command === "overbrace" ? [122, 125, 124, 123] : [124, 123, 122, 125];
  const metrics = codes.map((code) => requiredCharMetric(font, code));
  const widths = metrics.map((metric) => roundTexPt(tfmToPt(font, metric.width)));
  const minimumWidth = roundTexPt(widths.reduce((sum, width) => sum + width, 0));
  const width = roundTexPt(Math.max(body.width, minimumWidth));
  const bodyX = roundTexPt((width - body.width) / 2);
  const braceHeight = Math.max(...metrics.map((metric) => roundTexPt(tfmToPt(font, metric.height))));
  const braceDepth = Math.max(...metrics.map((metric) => roundTexPt(tfmToPt(font, metric.depth))));
  const braceY = nucleus.command === "overbrace"
    ? roundTexPt(-(body.height + 3 + braceDepth))
    : roundTexPt(body.depth + 3 + braceHeight);
  const halfWidth = roundTexPt(width / 2);
  const leftRuleWidth = roundTexPt(Math.max(0, halfWidth - requireArrayValue(widths, 0) - requireArrayValue(widths, 1)));
  const rightRuleWidth = roundTexPt(Math.max(0, width - halfWidth - requireArrayValue(widths, 2) - requireArrayValue(widths, 3)));
  const positions = [
    0,
    roundTexPt(requireArrayValue(widths, 0) + leftRuleWidth),
    halfWidth,
    roundTexPt(width - requireArrayValue(widths, 3)),
  ];
  const glyphs = codes.map((code, index): TexMathGlyphLayoutItem => mathGlyphLayoutItem({
    kind: "glyph",
    fontId: font.id,
    atPt: font.atPt,
    family: "extension",
    code,
    text: `\\${nucleus.command}`,
    x: positions[index] ?? 0,
    y: braceY,
    width: widths[index] ?? 0,
    height: roundTexPt(tfmToPt(font, metrics[index]?.height ?? 0)),
    depth: roundTexPt(tfmToPt(font, metrics[index]?.depth ?? 0)),
    italicCorrection: 0,
    sourceSpan: nucleus.commandSourceSpan,
  }));
  const ruleY = roundTexPt(braceY - braceHeight);
  const rules: TexMathRuleLayoutItem[] = [
    mathRuleLayoutItem({
      kind: "rule",
      role: "brace-rule",
      x: widths[0] ?? 0,
      y: ruleY,
      width: leftRuleWidth,
      height: braceHeight,
      sourceSpan: nucleus.commandSourceSpan,
    }),
    mathRuleLayoutItem({
      kind: "rule",
      role: "brace-rule",
      x: roundTexPt(halfWidth + (widths[2] ?? 0)),
      y: ruleY,
      width: rightRuleWidth,
      height: braceHeight,
      sourceSpan: nucleus.commandSourceSpan,
    }),
  ];
  // Both reference the body row's baseline. The outer vbox retains its last
  // row's depth, and the stock definitions include a further 3pt outside kern.
  const bodyChild = childHList("nucleus", bodyX, 0, body, nucleus.body.sourceSpan);
  return mathAtomLayout({
    items: [bodyChild, ...rules, ...glyphs],
    width,
    height: nucleus.command === "overbrace"
      ? roundTexPt(body.height + 6 + braceHeight + braceDepth)
      : body.height,
    depth: nucleus.command === "underbrace" ? roundTexPt(body.depth + 6 + braceHeight + braceDepth) : body.depth,
    italicCorrection: 0,
    isCharacterNucleus: false,
    sourceSpan: nucleus.sourceSpan,
  });
}

function layoutVarLimitNucleus(
  nucleus: TexMathVarLimitNucleus,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  baseAtPt: TexLength,
  alphabet?: TexMathAlphabetCommand
): TexMathAtomLayout | null {
  const lim = layoutVarLimitLimHList(nucleus.commandSourceSpan, fontProfile, style, baseAtPt);
  if (!lim) {
    return null;
  }
  const thickness = mathExtensionParameterToPt(fontProfile, "defaultRuleThickness", style, baseAtPt);
  switch (nucleus.command) {
    case "varliminf":
      return layoutVarLimitInfSup(nucleus, lim, "underline", thickness);
    case "varlimsup":
      return layoutVarLimitInfSup(nucleus, lim, "overline", thickness);
    case "varinjlim":
      return layoutVarLimitArrow(nucleus, lim, "xrightarrow", fontProfile, baseAtPt, alphabet);
    case "varprojlim":
      return layoutVarLimitArrow(nucleus, lim, "xleftarrow", fontProfile, baseAtPt, alphabet);
  }
}

function layoutVarLimitLimHList(
  sourceSpan: TexMathSourceSpan,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  baseAtPt: TexLength
): TexMathHList | null {
  const lim = layoutOperatorNameNucleus({
    kind: "operator-name",
    parts: [
      { kind: "text", text: "l", sourceSpan },
      { kind: "text", text: "i", sourceSpan },
      { kind: "text", text: "m", sourceSpan },
    ],
    commandSourceSpan: sourceSpan,
    nameSourceSpan: sourceSpan,
    sourceSpan,
  }, fontProfile, style, baseAtPt);
  return lim ? atomLayoutToHList(lim, style, sourceSpan) : null;
}

function layoutVarLimitInfSup(
  nucleus: TexMathVarLimitNucleus,
  lim: TexMathHList,
  command: "underline" | "overline",
  thickness: number
): TexMathAtomLayout {
  if (command === "overline") {
    const ruleY = roundTexPt(-(lim.height + 4 * thickness));
    return mathAtomLayout({
      items: [
        mathRuleLayoutItem({
          kind: "rule",
          role: "var-limit-rule",
          x: 0,
          y: ruleY,
          width: lim.width,
          height: roundTexPt(thickness),
          sourceSpan: nucleus.commandSourceSpan,
        }),
        childHList("var-limit-row", 0, 0, lim, nucleus.commandSourceSpan),
      ],
      width: lim.width,
      height: roundTexPt(lim.height + 5 * thickness),
      depth: lim.depth,
      italicCorrection: 0,
      isCharacterNucleus: false,
      sourceSpan: nucleus.sourceSpan,
    });
  }
  const ruleY = roundTexPt(lim.depth + 3.5 * thickness);
  return mathAtomLayout({
    items: [
      childHList("var-limit-row", 0, 0, lim, nucleus.commandSourceSpan),
      mathRuleLayoutItem({
        kind: "rule",
        role: "var-limit-rule",
        x: 0,
        y: ruleY,
        width: lim.width,
        height: roundTexPt(thickness),
        sourceSpan: nucleus.commandSourceSpan,
      }),
    ],
    width: lim.width,
    height: lim.height,
    depth: roundTexPt(lim.depth + 5.5 * thickness),
    italicCorrection: 0,
    isCharacterNucleus: false,
    sourceSpan: nucleus.sourceSpan,
  });
}

function layoutVarLimitArrow(
  nucleus: TexMathVarLimitNucleus,
  lim: TexMathHList,
  command: TexMathExtensibleArrowNucleus["command"],
  fontProfile: TexMathFontProfile,
  baseAtPt: TexLength,
  alphabet?: TexMathAlphabetCommand
): TexMathAtomLayout | null {
  void alphabet;
  const arrow = layoutVarLimitArrowBody(command, fontProfile, baseAtPt, nucleus.commandSourceSpan);
  const arrowHList = atomLayoutToHList(arrow, "text", nucleus.commandSourceSpan);
  const xHeight = mathXHeight(fontProfile, "text", baseAtPt);
  const arrowY = roundTexPt(1.2 * xHeight);
  const width = lim.width;
  return mathAtomLayout({
    items: [
      childHList("var-limit-row", 0, 0, lim, nucleus.commandSourceSpan),
      childHList("var-limit-row", 0, arrowY, arrowHList, nucleus.commandSourceSpan),
    ],
    width,
    height: lim.height,
    depth: roundTexPt(Math.max(
      lim.depth,
      arrowY + arrowHList.depth - TEX_AMSOPN_VARLIM_ARROW_DEPTH_EX_CORRECTION * xHeight
    )),
    italicCorrection: 0,
    isCharacterNucleus: false,
    sourceSpan: nucleus.sourceSpan,
  });
}

function layoutVarLimitArrowBody(
  command: TexMathExtensibleArrowNucleus["command"],
  fontProfile: TexMathFontProfile,
  baseAtPt: TexLength,
  sourceSpan: TexMathSourceSpan
): TexMathAtomLayout {
  const font = fontProfile.resolveMathFont({ family: "symbols", style: "text", baseAtPt });
  const relbarCode = 0;
  const leftArrowCode = 32;
  const rightArrowCode = 33;
  const joinRel = muToPt(fontProfile, "text", baseAtPt, -7);
  const items: TexMathHListItem[] = [];
  const glyph = (code: number, text: string, x: number): TexMathGlyphLayoutItem => {
    const metric = requiredCharMetric(font, code);
    return mathGlyphLayoutItem({
      kind: "glyph",
      fontId: font.id,
      atPt: font.atPt,
      family: "symbols",
      code,
      text,
      x: roundTexPt(x),
      y: 0,
      width: roundTexPt(tfmToPt(font, metric.width)),
      height: roundTexPt(tfmToPt(font, metric.height)),
      depth: roundTexPt(tfmToPt(font, metric.depth)),
      italicCorrection: roundTexPt(tfmToPt(font, metric.italicCorrection)),
      sourceSpan,
    });
  };
  const kern = (x: number): TexMathKernLayoutItem => mathKernLayoutItem({
    kind: "kern",
    x: roundTexPt(x),
    width: joinRel,
    reason: "operator-kern",
    sourceSpan,
  });
  const relbarMetric = requiredCharMetric(font, relbarCode);
  const relbarWidth = roundTexPt(tfmToPt(font, relbarMetric.width));
  const arrowCode = command === "xleftarrow" ? leftArrowCode : rightArrowCode;
  const arrowMetric = requiredCharMetric(font, arrowCode);
  const arrowWidth = roundTexPt(tfmToPt(font, arrowMetric.width));
  if (command === "xleftarrow") {
    items.push(
      glyph(leftArrowCode, "\\leftarrow", 0),
      kern(arrowWidth),
      kern(roundTexPt(arrowWidth + joinRel)),
      glyph(relbarCode, "\\relbar", roundTexPt(arrowWidth + joinRel))
    );
  } else {
    items.push(
      glyph(relbarCode, "\\relbar", 0),
      kern(relbarWidth),
      kern(roundTexPt(relbarWidth + joinRel)),
      glyph(rightArrowCode, "\\rightarrow", roundTexPt(relbarWidth + joinRel))
    );
  }
  const rightEdge = Math.max(...items.map((item) => item.x + (item.kind === "glyph" ? item.width : 0)));
  return mathAtomLayout({
    items,
    width: roundTexPt(rightEdge),
    height: roundTexPt(Math.max(...items.map((item) => item.kind === "glyph" ? item.height : 0))),
    depth: roundTexPt(Math.max(...items.map((item) => item.kind === "glyph" ? item.depth : 0))),
    italicCorrection: 0,
    isCharacterNucleus: false,
    sourceSpan,
  });
}

function atomLayoutToHList(
  layout: TexMathAtomLayout,
  style: TexMathStyle,
  sourceSpan: TexMathSourceSpan
): TexMathHList {
  return mathHList({
    kind: "math-hlist",
    style,
    width: layout.width,
    height: layout.height,
    depth: layout.depth,
    sourceSpan,
    items: layout.items,
  });
}

function layoutAccentBase(
  list: TexMathList,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  cramped: boolean,
  baseAtPt: TexLength,
  alphabet?: TexMathAlphabetCommand,
  suppressAmsNestedAccentAdjustment = false
): TexMathHList | null {
  const item = list.items.length === 1 ? list.items[0] : null;
  if (
    item?.kind === "atom" &&
    !item.subscript &&
    !item.superscript &&
    item.nucleus.kind === "glyph"
  ) {
    const nucleus = layoutGlyphNucleus(item.nucleus, fontProfile, style, baseAtPt, alphabet);
    if (!nucleus) {
      return null;
    }
    return mathHList({
      kind: "math-hlist",
      style,
      width: roundTexPt(nucleus.width + nucleus.italicCorrection),
      height: nucleus.height,
      depth: nucleus.depth,
      sourceSpan: list.sourceSpan,
      items: nucleus.items,
    });
  }

  const result = layoutTexMathList(list, {
    fontProfile,
    style,
    cramped,
    baseAtPt,
    ...(alphabet !== undefined ? { alphabet: alphabet } : {}),
    suppressAmsNestedAccentAdjustment,
  });
  return result.supported ? result.hlist : null;
}

function layoutAccentNucleus(
  nucleus: Extract<TexMathNucleus, { readonly kind: "accent" }>,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  _cramped: boolean,
  baseAtPt: TexLength,
  alphabet?: TexMathAlphabetCommand,
  suppressAmsNestedAccentAdjustment = false
): TexMathAtomLayout | null {
  if (nucleus.command === "dddot" || nucleus.command === "ddddot") {
    return layoutMultiDotAccentNucleus(nucleus, fontProfile, style, baseAtPt, alphabet);
  }
  const base = layoutAccentBase(nucleus.base, fontProfile, style, true, baseAtPt, alphabet, true);
  if (!base) {
    return null;
  }
  let accent = resolveMathAccent(
    nucleus.command,
    fontProfile,
    style,
    baseAtPt,
    nucleus.commandSourceSpan,
    alphabet
  );
  if (!accent) {
    return null;
  }

  if (fontProfile.amsWideAccents && (nucleus.command === "widehat" || nucleus.command === "widetilde")) {
    // amsfonts measures a fresh textstyle formula against two ambient ems,
    // then chooses an AMSb accent before TeX follows its size chain.
    const measureAlphabet = alphabet === "boldsymbol" || alphabet === "bm" ? alphabet : undefined;
    const measured = layoutAccentBase(nucleus.base, fontProfile, "text", false, baseAtPt, measureAlphabet, true);
    if (!measured) return null;
    const textFont = fontProfile.textFontProfile.resolveTextFont(
      fontProfile.textFontProfile.defaultFontState, baseAtPt, fontProfile.metricProvider);
    if (measured.width > 2 * tfmToPt(textFont, textFont.data.fontdimen.quad)) {
      accent = resolvedMathGlyph({ ...accent, family: "amsSymbolsB",
        font: fontProfile.resolveMathFont({ family: "amsSymbolsB", style, baseAtPt }),
        code: nucleus.command === "widehat" ? 91 : 93 });
    }
  }
  if (!accent.font.data.chars[String(accent.code)]) {
    // TeX omits an absent accent and leaves the underlying noad intact.
    const unwrapped = layoutSingleAtomGroupNucleus(nucleus.base, fontProfile, style, true, baseAtPt, alphabet);
    if (unwrapped) return mathAtomLayout({ ...unwrapped, sourceSpan: nucleus.sourceSpan });
    return mathAtomLayout({ items: [childHList("nucleus", 0, 0, base, nucleus.base.sourceSpan)],
      width: base.width, height: base.height, depth: base.depth, italicCorrection: 0,
      isCharacterNucleus: false, sourceSpan: nucleus.sourceSpan });
  }
  const metric = selectAccentMetric(accent.font, accent.code, base.width);
  const accentWidth = roundTexPt(tfmToPt(accent.font, metric.width));
  const accentCenterWidth = roundTexPt(accentWidth + tfmToPt(accent.font, metric.italicCorrection));
  const accentHeight = roundTexPt(tfmToPt(accent.font, metric.height));
  const accentDepth = roundTexPt(tfmToPt(accent.font, metric.depth));
  const accentItalicCorrection = roundTexPt(tfmToPt(accent.font, metric.italicCorrection));
  const skew = accentBaseSkew(nucleus.base, fontProfile, style, baseAtPt, alphabet);
  const amsNestedAdjustment = suppressAmsNestedAccentAdjustment
    ? { overlayXShift: texHBoxOffsetX(0), baseGlue: null }
    : amsNestedAccentAdjustment(nucleus, fontProfile, style, baseAtPt, alphabet);
  const scriptGlyphBase = amsNestedAccentScriptGlyphMetrics(nucleus, fontProfile, style, baseAtPt, alphabet) ??
    accentBaseSingleGlyphMetrics(nucleus.base, fontProfile, style, baseAtPt, alphabet);
  const delta = Math.min(base.height, accentXHeight(accent.font));
  const accentX = roundTexPt(skew + amsNestedAdjustment.overlayXShift + (base.width - accentCenterWidth) / 2);
  const accentY = roundTexPt(delta - base.height - accentDepth);
  const accentItem = mathGlyphLayoutItem({
    kind: "glyph",
    fontId: accent.font.id,
    atPt: accent.font.atPt,
    family: accent.family,
    code: metric.code,
    text: `\\${nucleus.command}`,
    x: accentX,
    y: accentY,
    width: accentWidth,
    height: accentHeight,
    depth: accentDepth,
    italicCorrection: accentItalicCorrection,
    sourceSpan: nucleus.commandSourceSpan,
  });
  const adjustedBase = applyAmsNestedAccentAdjustment(base, amsNestedAdjustment);
  const baseChild = childHList("nucleus", 0, 0, adjustedBase, nucleus.base.sourceSpan);

  return mathAtomLayout({
    items: [accentItem, baseChild],
    width: adjustedBase.width,
    height: roundTexPt(Math.max(base.height, -accentY + accentHeight)),
    depth: base.depth,
    // Accent boxes have no operator italic correction; scripts retain the
    // underlying character correction through their attachment metrics.
    italicCorrection: 0,
    isCharacterNucleus: false,
    ...(scriptGlyphBase && { scriptAttachment: {
      shiftBasis: "character",
      advance: scriptGlyphBase.width,
      superscriptOffset: scriptGlyphBase.italicCorrection,
    } }),
    sourceSpan: nucleus.sourceSpan,
  });
}

interface AmsNestedAccentAdjustment {
  readonly overlayXShift: TexHBoxOffsetX;
  readonly baseGlue: TexMathGlueLayoutItem | null;
}

function isPlainAmsMathFontProfile(fontProfile: TexMathFontProfile): boolean {
  return fontProfile.id === luaLatexAmsMathFontProfile.id || fontProfile.id === luaLatexAmsType1cmMathFontProfile.id;
}

function amsNestedAccentAdjustment(
  nucleus: Extract<TexMathNucleus, { readonly kind: "accent" }>,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  baseAtPt: TexLength,
  alphabet?: TexMathAlphabetCommand
): AmsNestedAccentAdjustment {
  if (!isPlainAmsMathFontProfile(fontProfile) || !hasNestedAccentBase(nucleus.base)) {
    return { overlayXShift: texHBoxOffsetX(0), baseGlue: null };
  }
  const deepestBase = innermostNestedAccentBase(nucleus.base);
  const skewKern = hasMultipleLayoutAtoms(deepestBase)
    ? trailingSkewKern(deepestBase, fontProfile, style, baseAtPt, alphabet)
    : 0;
  return {
    overlayXShift: texHBoxOffsetX(skewKern),
    baseGlue: amsNestedAccentBaseGlue(deepestBase, fontProfile, style, baseAtPt),
  };
}

function hasNestedAccentBase(base: TexMathList): boolean {
  const item = base.items.length === 1 ? base.items[0] : null;
  return item?.kind === "atom" &&
    !item.subscript &&
    !item.superscript &&
    item.nucleus.kind === "accent";
}

function innermostNestedAccentBase(base: TexMathList): TexMathList {
  let current = base;
  while (hasNestedAccentBase(current)) {
    const item = current.items[0];
    if (item?.kind !== "atom" || item.nucleus.kind !== "accent") {
      break;
    }
    current = item.nucleus.base;
  }
  return current;
}

function hasMultipleLayoutAtoms(list: TexMathList): boolean {
  return list.items.filter((item) => item.kind === "atom").length > 1;
}

function trailingSkewKern(
  list: TexMathList,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  baseAtPt: TexLength,
  alphabet?: TexMathAlphabetCommand
): number {
  for (let index = list.items.length - 1; index >= 0; index -= 1) {
    const item = list.items[index];
    if (item?.kind !== "atom") {
      continue;
    }
    if (item.subscript || item.superscript) {
      return 0;
    }
    if (item.nucleus.kind === "accent") {
      return trailingSkewKern(item.nucleus.base, fontProfile, style, baseAtPt, alphabet);
    }
    if (item.nucleus.kind === "list") {
      return trailingSkewKern(item.nucleus.list, fontProfile, style, baseAtPt, alphabet);
    }
    if (item.nucleus.kind !== "glyph") {
      return 0;
    }
    const glyph = resolveMathGlyph(item.nucleus, fontProfile, style, baseAtPt, alphabet);
    if (!glyph) {
      return 0;
    }
    const kern = glyph.font.data.ligKerns.find((rule) =>
      rule[0] === "kern" &&
      rule[1] === glyph.code &&
      rule[2] === mathFontSkewChar(glyph.font)
    );
    return kern ? roundTexPt(tfmToPt(glyph.font, kern[3])) : 0;
  }
  return 0;
}

function amsNestedAccentBaseGlue(
  deepestBase: TexMathList,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  baseAtPt: TexLength
): TexMathGlueLayoutItem | null {
  const firstAtom = deepestBase.items.find((item): item is TexMathAtom => item.kind === "atom");
  if (!firstAtom) {
    return null;
  }
  const left = {
    ...firstAtom,
    atomClass: "ord" as const,
    sourceSpan: {
      start: firstAtom.sourceSpan.start,
      end: firstAtom.sourceSpan.start,
    },
  } satisfies TexMathAtom;
  const glue = texMathSpacingBetween(left, firstAtom, style);
  if (!glue) {
    return null;
  }
  return mathGlueLayoutItem({
    kind: "glue",
    x: 0,
    width: muToPt(fontProfile, style, baseAtPt, glue.mu),
    mu: glue.mu,
    stretch: muToPt(fontProfile, style, baseAtPt, glue.stretchMu),
    shrink: muToPt(fontProfile, style, baseAtPt, glue.shrinkMu),
    source: glue.source,
    sourceSpan: glue.sourceSpan,
  });
}

function amsNestedAccentScriptGlyphMetrics(
  nucleus: Extract<TexMathNucleus, { readonly kind: "accent" }>,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  baseAtPt: TexLength,
  alphabet?: TexMathAlphabetCommand
): { readonly width: TexLength; readonly italicCorrection: TexLength } | null {
  if (!isPlainAmsMathFontProfile(fontProfile) || !hasNestedAccentBase(nucleus.base)) {
    return null;
  }
  const deepestBase = innermostNestedAccentBase(nucleus.base);
  const item = deepestBase.items.length === 1 ? deepestBase.items[0] : null;
  if (
    item?.kind !== "atom" ||
    item.atomClass !== "ord" ||
    item.subscript ||
    item.superscript ||
    item.nucleus.kind !== "glyph"
  ) {
    return null;
  }
  const glyph = resolveMathGlyph(item.nucleus, fontProfile, style, baseAtPt, alphabet);
  if (!glyph) {
    return null;
  }
  const metric = requiredCharMetric(glyph.font, glyph.code);
  return {
    width: roundTexPt(tfmToPt(glyph.font, metric.width)),
    italicCorrection: roundTexPt(tfmToPt(glyph.font, metric.italicCorrection)),
  };
}

function applyAmsNestedAccentAdjustment(
  hlist: TexMathHList,
  adjustment: AmsNestedAccentAdjustment
): TexMathHList {
  if (adjustment.overlayXShift === 0 && !adjustment.baseGlue) {
    return hlist;
  }
  const overlayShifted = adjustment.overlayXShift === 0
    ? hlist
    : shiftNestedAccentOverlay(hlist, adjustment.overlayXShift);
  return adjustment.baseGlue
    ? insertNestedAccentBaseGlue(overlayShifted, adjustment.baseGlue)
    : overlayShifted;
}

function shiftNestedAccentOverlay(
  hlist: TexMathHList,
  xShift: TexHBoxOffsetX
): TexMathHList {
  return {
    ...hlist,
    items: shiftNestedAccentOverlayItems(hlist.items, xShift),
  };
}

function shiftNestedAccentOverlayItems(
  items: readonly TexMathHListItem[],
  xShift: TexHBoxOffsetX
): readonly TexMathHListItem[] {
  const isAccentOverlay = isNestedAccentOverlayItems(items);
  return items.map((item): TexMathHListItem => {
    if (isAccentOverlay && item.kind === "glyph") {
      return offsetMathLayoutItem(item, xShift);
    }
    if (item.kind === "hlist" && item.role === "nucleus") {
      return mathChildHListLayoutItem({
        ...item,
        items: shiftNestedAccentOverlayItems(item.items, xShift),
      });
    }
    return item;
  });
}

function insertNestedAccentBaseGlue(
  hlist: TexMathHList,
  glue: TexMathGlueLayoutItem
): TexMathHList {
  return mathHList({
    ...hlist,
    width: roundTexPt(hlist.width + glue.width),
    items: insertNestedAccentBaseGlueItems(hlist.items, glue),
  });
}

function insertNestedAccentBaseGlueItems(
  items: readonly TexMathHListItem[],
  glue: TexMathGlueLayoutItem
): readonly TexMathHListItem[] {
  const isAccentOverlay = isNestedAccentOverlayItems(items);
  let inserted = false;
  const adjusted: TexMathHListItem[] = [];
  for (const item of items) {
    if (isAccentOverlay && item.kind === "hlist" && item.role === "nucleus") {
      if (isNestedAccentOverlayItems(item.items)) {
        adjusted.push(mathChildHListLayoutItem({
          ...item,
          width: roundTexPt(item.width + glue.width),
          items: insertNestedAccentBaseGlueItems(item.items, glue),
        }));
      } else {
        adjusted.push(glue);
        adjusted.push(mathChildHListLayoutItem({
          ...item,
          x: roundTexPt(item.x + glue.width),
        }));
      }
      inserted = true;
      continue;
    }
    adjusted.push(item);
  }
  return inserted ? adjusted : items;
}

function isNestedAccentOverlayItems(items: readonly TexMathHListItem[]): boolean {
  return items.some((item) => item.kind === "glyph") &&
    items.some((item) => item.kind === "hlist" && item.role === "nucleus");
}

function layoutMultiDotAccentNucleus(
  nucleus: Extract<TexMathNucleus, { readonly kind: "accent" }>,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  baseAtPt: TexLength,
  alphabet?: TexMathAlphabetCommand
): TexMathAtomLayout | null {
  const base = layoutAccentBase(nucleus.base, fontProfile, style, true, baseAtPt, alphabet);
  if (!base) {
    return null;
  }
  const font = fontProfile.textFontProfile.resolveTextFont(
    fontProfile.textFontProfile.defaultFontState,
    fontProfile.resolveMathStyleAtPt(style, baseAtPt),
    fontProfile.metricProvider
  );
  let shapedDot: ReturnType<typeof fontProfile.metricProvider.shapeText>;
  try {
    shapedDot = fontProfile.metricProvider.shapeText(".", font, {
      sourceStart: nucleus.commandSourceSpan.start,
    });
  } catch {
    return null;
  }
  const dotItem = shapedDot.items.find((item): item is Extract<TexShapedItem, { readonly kind: "glyph" }> =>
    item.kind === "glyph"
  );
  if (!dotItem) {
    return null;
  }
  const dotWidth = dotItem.width;
  const dotHeight = dotItem.height;
  const dotDepth = dotItem.depth;
  const leadingThinSpace = roundTexPt(font.atPt / 6);
  const dotCount = nucleus.command === "ddddot" ? 4 : 3;
  const accentWidth = roundTexPt(leadingThinSpace + dotWidth * dotCount);
  const width = roundTexPt(Math.max(base.width, accentWidth));
  const accentX = roundTexPt((width - accentWidth) / 2);
  const textEx = roundTexPt(tfmToPt(font, font.data.fontdimen.xheight));
  const accentY = roundTexPt(
    0 - base.height - 0.6 * textEx + dotHeight - TEX_AMSMATH_MULTIDOT_LIMIT_CORRECTION_PT
  );
  const baseX = roundTexPt((width - base.width) / 2);
  const items: TexMathHListItem[] = [];
  items.push(mathKernLayoutItem({
    kind: "kern",
    x: accentX,
    width: leadingThinSpace,
    reason: "operator-kern",
    sourceSpan: nucleus.commandSourceSpan,
  }));
  for (let index = 0; index < dotCount; index++) {
    items.push(mathGlyphLayoutItem({
      kind: "glyph",
      fontId: font.id,
      atPt: font.atPt,
      family: "text",
      code: dotItem.code,
      text: `\\${nucleus.command}`,
      x: roundTexPt(accentX + leadingThinSpace + dotWidth * index),
      y: accentY,
      width: dotWidth,
      height: dotHeight,
      depth: dotDepth,
      italicCorrection: dotItem.italicCorrection,
      sourceSpan: nucleus.commandSourceSpan,
    }));
  }
  const baseChild = childHList("nucleus", baseX, 0, base, nucleus.base.sourceSpan);

  return mathAtomLayout({
    items: [...items, baseChild],
    width,
    height: roundTexPt(Math.max(base.height, -accentY + dotHeight)),
    depth: base.depth,
    italicCorrection: 0,
    isCharacterNucleus: false,
    sourceSpan: nucleus.sourceSpan,
  });
}

function layoutOperatorNucleus(
  nucleus: Extract<TexMathNucleus, { readonly kind: "operator" }>,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  baseAtPt: TexLength,
  alphabet?: TexMathAlphabetCommand
): TexMathAtomLayout | null {
  if (nucleus.command === "lim") {
    return layoutTextOperatorNucleus(nucleus, fontProfile, style, baseAtPt, "lim", alphabet);
  }
  // bm's fallback for a font without a bold extension is a synthetic pmb
  // construction. Keep it explicit until that three-copy paint is supported.
  if (alphabet === "bm") return null;
  return layoutLargeOperatorNucleus(nucleus, fontProfile, style, baseAtPt);
}

function layoutTextOperatorNucleus(
  nucleus: Extract<TexMathNucleus, { readonly kind: "operator" }>,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  baseAtPt: TexLength,
  text: string,
  alphabet?: TexMathAlphabetCommand
): TexMathAtomLayout | null {
  const font = alphabet === "boldsymbol" || alphabet === "bm"
    ? resolveBoldMathFont(fontProfile, "operators", style, baseAtPt, alphabet)
    : fontProfile.resolveMathFont({ family: "operators", style, baseAtPt });
  const items: TexMathGlyphLayoutItem[] = [];
  let cursor = 0;
  let height = 0;
  let depth = 0;
  for (const char of text) {
    const code = char.charCodeAt(0);
    const metric = requiredCharMetric(font, code);
    const width = roundTexPt(tfmToPt(font, metric.width));
    const item = mathGlyphLayoutItem({
      kind: "glyph",
      fontId: font.id,
      atPt: font.atPt,
      family: "operators",
      code,
      text: char,
      x: cursor,
      y: 0,
      width,
      height: roundTexPt(tfmToPt(font, metric.height)),
      depth: roundTexPt(tfmToPt(font, metric.depth)),
      italicCorrection: roundTexPt(tfmToPt(font, metric.italicCorrection)),
      sourceSpan: nucleus.sourceSpan,
    });
    items.push(item);
    cursor = roundTexPt(cursor + width);
    height = Math.max(height, item.height);
    depth = Math.max(depth, item.depth);
  }
  return mathAtomLayout({
    items,
    width: cursor,
    height: roundTexPt(height),
    depth: roundTexPt(depth),
    italicCorrection: 0,
    isCharacterNucleus: false,
    sourceSpan: nucleus.sourceSpan,
  });
}

function layoutOperatorNameNucleus(
  nucleus: TexMathOperatorNameNucleus,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  baseAtPt: TexLength,
  alphabet?: TexMathAlphabetCommand
): TexMathAtomLayout | null {
  const font = alphabet === "boldsymbol" || alphabet === "bm"
    ? resolveBoldMathFont(fontProfile, "operators", style, baseAtPt, alphabet)
    : fontProfile.resolveMathFont({ family: "operators", style, baseAtPt });
  const items: TexMathHListItem[] = [];
  let cursor = 0;
  let height = 0;
  let depth = 0;
  let textRun = "";
  let textRunSourceStart = 0;

  const flushTextRun = (): boolean => {
    if (!textRun) {
      return true;
    }
    let shaped: ReturnType<typeof fontProfile.metricProvider.shapeText>;
    try {
      shaped = fontProfile.metricProvider.shapeText(textRun, font, {
        sourceStart: textRunSourceStart,
      });
    } catch {
      return false;
    }
    for (const shapedItem of shaped.items) {
      const layoutItem = textShapedItemToMathLayoutItem(shapedItem, font, cursor, "operators");
      items.push(layoutItem);
      cursor = roundTexPt(cursor + layoutItem.width);
      if (layoutItem.kind === "glyph") {
        height = Math.max(height, layoutItem.height);
        depth = Math.max(depth, layoutItem.depth);
      }
    }
    textRun = "";
    textRunSourceStart = 0;
    return true;
  };

  for (const part of nucleus.parts) {
    if (part.kind === "spacing") {
      if (!flushTextRun()) {
        return null;
      }
      const previous = items.at(-1);
      if (previous?.kind === "glyph" && previous.italicCorrection !== 0) {
        items.push(mathKernLayoutItem({
          kind: "kern",
          x: cursor,
          width: previous.italicCorrection,
          reason: "italic-correction",
          sourceSpan: previous.sourceSpan,
        }));
        cursor = roundTexPt(cursor + previous.italicCorrection);
      }
      const dimensions = resolveExplicitMathGlue({
        kind: "glue",
        command: part.command,
        sourceSpan: part.sourceSpan,
      });
      if (!dimensions) {
        return null;
      }
      const width = muToPt(fontProfile, style, baseAtPt, dimensions.mu);
      items.push(mathGlueLayoutItem({
        kind: "glue",
        x: cursor,
        width,
        mu: dimensions.mu,
        stretch: muToPt(fontProfile, style, baseAtPt, dimensions.stretchMu),
        shrink: muToPt(fontProfile, style, baseAtPt, dimensions.shrinkMu),
        source: "explicit",
        sourceSpan: part.sourceSpan,
      }));
      cursor = roundTexPt(cursor + width);
      continue;
    }
    if (!textRun) {
      textRunSourceStart = part.sourceSpan.start;
    }
    textRun += part.text;
  }
  if (!flushTextRun()) {
    return null;
  }
  const previous = items.at(-1);
  if (previous?.kind === "glyph" && previous.italicCorrection !== 0) {
    items.push(mathKernLayoutItem({
      kind: "kern",
      x: cursor,
      width: previous.italicCorrection,
      reason: "italic-correction",
      sourceSpan: previous.sourceSpan,
    }));
    cursor = roundTexPt(cursor + previous.italicCorrection);
  }
  return mathAtomLayout({
    items,
    width: cursor,
    height: roundTexPt(height),
    depth: roundTexPt(depth),
    italicCorrection: 0,
    isCharacterNucleus: false,
    sourceSpan: nucleus.sourceSpan,
  });
}

function layoutExtensibleArrowNucleus(
  nucleus: TexMathExtensibleArrowNucleus,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  cramped: boolean,
  baseAtPt: TexLength,
  alphabet?: TexMathAlphabetCommand
): TexMathAtomLayout | null {
  if (alphabet === "bm") {
    // bm's grouped mathop construction uses its boldmath box fallback, so
    // the arrow assembly and its fontdimens belong to the bold math version.
    return layoutExtensibleArrowNucleus(nucleus, boldMathVersion(fontProfile, baseAtPt), style, cramped, baseAtPt, "boldsymbol");
  }
  // Measurement happens in fresh scriptstyle formulas, which reset an
  // inherited math alphabet. The actual limits retain the outer alphabet.
  const measureAlphabet = alphabet === "boldsymbol" ? alphabet : undefined;
  const measuredAbove = layoutLimitList(nucleus.above, fontProfile, "script", false, baseAtPt, measureAlphabet);
  const measuredBelow = nucleus.below
    ? layoutLimitList(nucleus.below, fontProfile, "script", false, baseAtPt, measureAlphabet)
    : null;
  const aboveStyle = supStyle(style);
  const above = nucleus.above.items.length > 0
    ? aboveStyle === "script" && !cramped && measureAlphabet === alphabet
      ? measuredAbove
      : layoutLimitList(nucleus.above, fontProfile, aboveStyle, cramped, baseAtPt, alphabet)
    : null;
  const below = nucleus.below && nucleus.below.items.length > 0
    ? layoutLimitList(nucleus.below, fontProfile, subStyle(style), true, baseAtPt, alphabet)
    : null;
  if (!measuredAbove || (nucleus.below && !measuredBelow)
    || (nucleus.above.items.length > 0 && !above)
    || (nucleus.below && nucleus.below.items.length > 0 && !below)) {
    return null;
  }
  const padding = extensibleArrowPadding(nucleus.command, fontProfile, "script", baseAtPt);
  const targetWidth = roundTexPt(Math.max(
    extensibleArrowMinimumWidth(nucleus.command, fontProfile, "display", baseAtPt),
    measuredAbove.width + padding.measureLeft + padding.measureRight,
    (measuredBelow?.width ?? 0) + padding.measureLeft + padding.measureRight
  ));
  const body = layoutExtensibleArrowBody(
    nucleus.command,
    fontProfile,
    "display",
    baseAtPt,
    texLength(targetWidth),
    nucleus.commandSourceSpan
  );
  const limitPadding = extensibleArrowPadding(nucleus.command, fontProfile, supStyle(style), baseAtPt);
  const width = roundTexPt(Math.max(
    body.width,
    above ? above.width + limitPadding.limitLeft + limitPadding.limitRight : 0,
    below ? below.width + limitPadding.limitLeft + limitPadding.limitRight : 0
  ));
  const bodyX = roundTexPt((width - body.width) / 2);
  const items: TexMathHListItem[] = body.items.map((item) =>
    offsetMathLayoutItem(item, texHBoxOffsetX(bodyX))
  );

  const aboveShift = above ? roundTexPt(Math.max(
    mathExtensionParameterToPt(fontProfile, "bigOpSpacing3", style, baseAtPt) - above.depth,
    mathExtensionParameterToPt(fontProfile, "bigOpSpacing1", style, baseAtPt)
  )) : 0;
  if (above) items.unshift(childHList(
    "limit-superscript",
    roundTexPt((width - above.width + limitPadding.limitLeft - limitPadding.limitRight) / 2),
    roundTexPt(-(body.height + aboveShift + above.depth)),
    above,
    nucleus.aboveSourceSpan
  ));
  const height = above ? roundTexPt(body.height +
    mathExtensionParameterToPt(fontProfile, "bigOpSpacing5", style, baseAtPt) +
    above.height +
    above.depth +
    aboveShift) : body.height;

  const belowShift = below
    ? roundTexPt(Math.max(
      mathExtensionParameterToPt(fontProfile, "bigOpSpacing4", style, baseAtPt) - below.height,
      mathExtensionParameterToPt(fontProfile, "bigOpSpacing2", style, baseAtPt)
    ))
    : 0;
  if (below) {
    items.push(childHList(
      "limit-subscript",
      roundTexPt((width - below.width + limitPadding.limitLeft - limitPadding.limitRight) / 2),
      roundTexPt(body.depth + belowShift + below.height),
      below,
      nucleus.belowSourceSpan ?? nucleus.sourceSpan
    ));
  }
  const depth = below
    ? roundTexPt(body.depth +
      belowShift +
      below.height +
      below.depth +
      mathExtensionParameterToPt(fontProfile, "bigOpSpacing5", style, baseAtPt))
    : body.depth;

  return mathAtomLayout({
    items,
    width,
    height,
    depth: roundTexPt(depth),
    italicCorrection: 0,
    isCharacterNucleus: false,
    sourceSpan: nucleus.sourceSpan,
  });
}

function layoutLargeOperatorNucleus(
  nucleus: Extract<TexMathNucleus, { readonly kind: "operator" }>,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  baseAtPt: TexLength
): TexMathAtomLayout | null {
  const spec = largeOperatorSpec(nucleus.command);
  if (!spec) {
    return null;
  }
  const font = fontProfile.resolveMathFont({ family: "extension", style, baseAtPt });
  const axis = mathParameterToPt(fontProfile, "axisHeight", style, baseAtPt);
  const items: TexMathHListItem[] = [];
  let cursor = 0;
  let height = 0;
  let depth = 0;
  let italicCorrection = 0;
  for (const part of spec.parts) {
    if (part.kind === "kern") {
      const width = multiIntegralKernPt(fontProfile, style, baseAtPt);
      items.push(mathKernLayoutItem({
        kind: "kern",
        x: cursor,
        width,
        reason: "operator-kern",
        sourceSpan: nucleus.sourceSpan,
      }));
      cursor = roundTexPt(cursor + width);
      continue;
    }
    if (part.kind === "dots") {
      const dotExtent = appendIntegralDots(items, fontProfile, style, baseAtPt, nucleus.sourceSpan, cursor);
      cursor = roundTexPt(cursor + dotExtent.width);
      height = Math.max(height, dotExtent.height);
      depth = Math.max(depth, dotExtent.depth);
      continue;
    }
    const code = largeOperatorCode(font, part.code, style);
    const metric = requiredCharMetric(font, code);
    const glyphWidth = roundTexPt(tfmToPt(font, metric.width));
    const glyphItalicCorrection = roundTexPt(tfmToPt(font, metric.italicCorrection));
    const glyphHeight = roundTexPt(tfmToPt(font, metric.height));
    const glyphDepth = roundTexPt(tfmToPt(font, metric.depth));
    const y = roundTexPt((glyphHeight - glyphDepth) / 2 - axis);
    items.push(mathGlyphLayoutItem({
      kind: "glyph",
      fontId: font.id,
      atPt: font.atPt,
      family: "extension",
      code,
      text: `\\${nucleus.command}`,
      x: cursor,
      y,
      width: glyphWidth,
      height: glyphHeight,
      depth: glyphDepth,
      italicCorrection: glyphItalicCorrection,
      sourceSpan: nucleus.sourceSpan,
    }));
    cursor = roundTexPt(cursor + glyphWidth);
    height = Math.max(height, Math.max(0, -y + glyphHeight));
    depth = Math.max(depth, Math.max(0, y + glyphDepth));
    italicCorrection = glyphItalicCorrection;
  }
  return mathAtomLayout({
    items,
    width: roundTexPt(cursor + italicCorrection),
    height: roundTexPt(height),
    depth: roundTexPt(depth),
    italicCorrection,
    isCharacterNucleus: false,
    scriptAttachment: { shiftBasis: "box", advance: roundTexPt(cursor), superscriptOffset: italicCorrection },
    sourceSpan: nucleus.sourceSpan,
  });
}

function layoutLeftRightNucleus(
  nucleus: Extract<TexMathNucleus, { readonly kind: "left-right" }>,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  cramped: boolean,
  baseAtPt: TexLength,
  alphabet?: TexMathAlphabetCommand
): TexMathAtomLayout | null {
  const delimiterStyle = delimiterSizeStyle(style);
  const axis = mathParameterToPt(fontProfile, "axisHeight", delimiterStyle, baseAtPt);
  const rawBody = layoutLeftRightBody(nucleus.body, fontProfile, style, cramped, baseAtPt, alphabet,
    nucleus.open ? undefined : nucleus.rightDelimiterSourceSpan);
  if (!rawBody) {
    return null;
  }
  // An open `\left` (no `\right` typed yet) would grow over the rest of the
  // formula, which it is not meant to enclose: it keeps its natural size.
  const targetHeight = nucleus.open ? 0 : leftRightDelimiterTarget(rawBody.height, rawBody.depth, axis);
  const body = expandMiddleDelimitersInHList(
    rawBody,
    fontProfile,
    delimiterStyle,
    baseAtPt,
    targetHeight
  );
  if (!body) {
    return null;
  }
  const left = layoutMathDelimiter(
    nucleus.leftDelimiter,
    fontProfile,
    delimiterStyle,
    baseAtPt,
    targetHeight,
    nucleus.leftDelimiterSourceSpan
  );
  const right = layoutMathDelimiter(
    nucleus.rightDelimiter,
    fontProfile,
    delimiterStyle,
    baseAtPt,
    targetHeight,
    nucleus.rightDelimiterSourceSpan
  );
  if (!left || !right) {
    return null;
  }

  const bodyChild = childHList("nucleus", left.width, 0, body, nucleus.body.sourceSpan);
  const shiftedRight = offsetDelimiterItems(right.items, roundTexPt(left.width + body.width), 0);
  const items = [
    ...left.items,
    bodyChild,
    ...shiftedRight,
  ];
  const width = roundTexPt(left.width + body.width + right.width);
  const height = Math.max(
    body.height,
    ...left.items.map((item) => 0 - item.y + item.height),
    ...shiftedRight.map((item) => 0 - item.y + item.height)
  );
  const depth = Math.max(
    body.depth,
    ...left.items.map((item) => item.y + item.depth),
    ...shiftedRight.map((item) => item.y + item.depth)
  );

  return mathAtomLayout({
    items,
    width,
    height: roundTexPt(height),
    depth: roundTexPt(Math.max(0, depth)),
    italicCorrection: 0,
    isCharacterNucleus: false,
    sourceSpan: nucleus.sourceSpan,
  });
}

function layoutLeftRightBody(
  list: TexMathList,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  cramped: boolean,
  baseAtPt: TexLength,
  alphabet?: TexMathAlphabetCommand,
  closingSpan?: TexMathSourceSpan
): TexMathHList | null {
  const result = layoutTexMathList(list, {
    fontProfile,
    style,
    cramped,
    baseAtPt,
    ...(alphabet !== undefined ? { alphabet: alphabet } : {}),
    allowMiddleDelimiters: true,
  });
  if (!result.supported) return null;
  if (!closingSpan) return result.hlist;
  // The right delimiter is a Close noad. Punctuation before it still gets
  // TeX's thin inter-atom glue, including after explicit kerns and skips.
  let last: TexMathAtom | null = null;
  let finalStyle = style;
  for (const item of list.items) {
    if (item.kind === "atom") last = item;
    else if (item.kind === "style-change") finalStyle = item.style;
    else if (item.kind === "middle-delimiter" || item.kind === "unsupported") last = null;
  }
  if (last?.atomClass !== "punct") return result.hlist;
  const glue = texMathSpacingBetween(last, { ...last, atomClass: "close", sourceSpan: closingSpan }, finalStyle);
  if (!glue) return result.hlist;
  const width = muToPt(fontProfile, finalStyle, baseAtPt, glue.mu);
  return mathHList({
    ...result.hlist,
    width: roundTexPt(result.hlist.width + width),
    items: [...result.hlist.items, mathGlueLayoutItem({
      kind: "glue", x: result.hlist.width, width,
      mu: glue.mu,
      stretch: muToPt(fontProfile, finalStyle, baseAtPt, glue.stretchMu),
      shrink: muToPt(fontProfile, finalStyle, baseAtPt, glue.shrinkMu),
      source: glue.source, sourceSpan: glue.sourceSpan,
    })],
  });
}

function expandMiddleDelimitersInHList(
  hlist: TexMathHList,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  baseAtPt: TexLength,
  targetHeight: number
): TexMathHList | null {
  if (!hlist.items.some((item) => item.kind === "middle-delimiter")) {
    return hlist;
  }
  const items: TexMathHListItem[] = [];
  let addedWidth = 0;
  let height: number = hlist.height;
  let depth: number = hlist.depth;
  for (const item of hlist.items) {
    if (item.kind !== "middle-delimiter") {
      items.push(offsetMathLayoutItem(item, texHBoxOffsetX(addedWidth)));
      continue;
    }
    const delimiter = layoutMathDelimiter(
      item.delimiter,
      fontProfile,
      style,
      baseAtPt,
      targetHeight,
      item.delimiterSourceSpan
    );
    if (!delimiter) {
      return null;
    }
    const x = roundTexPt(item.x + addedWidth);
    const delimiterItems = offsetDelimiterItems(delimiter.items, x, 0);
    items.push(...delimiterItems);
    addedWidth = roundTexPt(addedWidth + delimiter.width);
    height = Math.max(height, ...delimiterItems.map((delimiterItem) => 0 - delimiterItem.y + delimiterItem.height));
    depth = Math.max(depth, ...delimiterItems.map((delimiterItem) => delimiterItem.y + delimiterItem.depth));
  }
  return mathHList({
    ...hlist,
    items,
    width: roundTexPt(hlist.width + addedWidth),
    height: roundTexPt(height),
    depth: roundTexPt(Math.max(0, depth)),
  });
}

function selectRadicalDelimiter(
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  baseAtPt: TexLength,
  targetHeight: number,
  sourceSpan: TexMathSourceSpan
): TexMathDelimiterLayout | null {
  const small = fontProfile.resolveMathFont({
    family: "symbols",
    style,
    baseAtPt,
  });
  const smallCandidate = selectDelimiterFromChain(small, "symbols", 112, targetHeight, sourceSpan);
  if (smallCandidate?.largeEnough) {
    return smallCandidate.delimiter;
  }

  const extension = fontProfile.resolveMathFont({ family: "extension", style, baseAtPt });
  const largeCandidate = selectDelimiterFromChain(extension, "extension", 112, targetHeight, sourceSpan);
  return largeCandidate?.delimiter ?? smallCandidate?.delimiter ?? null;
}

function layoutMathDelimiter(
  delimiter: TexMathDelimiter,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  baseAtPt: TexLength,
  targetHeight: number,
  sourceSpan: TexMathSourceSpan
): TexMathDelimiterLayout | null {
  if (delimiter === ".") {
    return mathDelimiterLayout({
      items: [],
      width: TEX_NULL_DELIMITER_SPACE_PT,
      height: 0,
      depth: 0,
    });
  }
  const spec = delimiterSpec(delimiter);
  if (!spec) {
    return null;
  }
  // LuaTeX tries both delimiter chains in the current math size.
  const candidate = (family: TexMathFontFamily, code: number) =>
    selectDelimiterFromChain(fontProfile.resolveMathFont({ family, style, baseAtPt }),
      family, code, targetHeight, sourceSpan);
  const small = candidate(spec.smallFamily, spec.smallCode);
  const large = small?.largeEnough || spec.largeCode === null ? null : candidate("extension", spec.largeCode);
  const selected = large && (!small || delimiterTotalHeight(large.delimiter) > delimiterTotalHeight(small.delimiter))
    ? large : small;
  if (!selected) {
    return null;
  }
  const shiftAxis = mathParameterToPt(fontProfile, "axisHeight", style, baseAtPt);
  const shift = roundTexPt((selected.delimiter.height - selected.delimiter.depth) / 2 - shiftAxis);
  return mathDelimiterLayout({
    ...selected.delimiter,
    items: offsetDelimiterItems(selected.delimiter.items, 0, shift),
  });
}

function delimiterTotalHeight(delimiter: TexMathDelimiterLayout): number {
  return delimiter.height + delimiter.depth;
}

function delimiterSpec(
  delimiter: Exclude<TexMathDelimiter, ".">
): {
  readonly smallFamily: TexMathFontFamily;
  readonly smallCode: number;
  readonly largeCode: number | null;
} | null {
  switch (delimiter) {
    case "(":
      return { smallFamily: "operators", smallCode: 40, largeCode: 0 };
    case ")":
      return { smallFamily: "operators", smallCode: 41, largeCode: 1 };
    case "[":
      return { smallFamily: "operators", smallCode: 91, largeCode: 2 };
    case "]":
      return { smallFamily: "operators", smallCode: 93, largeCode: 3 };
    case "lfloor":
      return { smallFamily: "symbols", smallCode: 98, largeCode: 4 };
    case "rfloor":
      return { smallFamily: "symbols", smallCode: 99, largeCode: 5 };
    case "lceil":
      return { smallFamily: "symbols", smallCode: 100, largeCode: 6 };
    case "rceil":
      return { smallFamily: "symbols", smallCode: 101, largeCode: 7 };
    case "ulcorner":
      return { smallFamily: "amsSymbolsA", smallCode: 0x70, largeCode: null };
    case "urcorner":
      return { smallFamily: "amsSymbolsA", smallCode: 0x71, largeCode: null };
    case "llcorner":
      return { smallFamily: "amsSymbolsA", smallCode: 0x78, largeCode: null };
    case "lrcorner":
      return { smallFamily: "amsSymbolsA", smallCode: 0x79, largeCode: null };
    case "lbrace":
      return { smallFamily: "symbols", smallCode: 102, largeCode: 8 };
    case "rbrace":
      return { smallFamily: "symbols", smallCode: 103, largeCode: 9 };
    case "langle":
      return { smallFamily: "symbols", smallCode: 104, largeCode: 10 };
    case "rangle":
      return { smallFamily: "symbols", smallCode: 105, largeCode: 11 };
    case "vert":
      return { smallFamily: "symbols", smallCode: 106, largeCode: 12 };
    case "Vert":
      return { smallFamily: "symbols", smallCode: 107, largeCode: 13 };
    case "slash":
      return { smallFamily: "operators", smallCode: 47, largeCode: 14 };
    case "backslash":
      return { smallFamily: "symbols", smallCode: 110, largeCode: 15 };
  }
  return null;
}

function largeOperatorSpec(
  command: TexMathOperatorCommand
): {
  readonly parts: readonly (
    | { readonly kind: "glyph"; readonly code: number }
    | { readonly kind: "dots" }
    | { readonly kind: "kern" }
  )[];
} | null {
  switch (command) {
    case "bigcap":
      return { parts: [{ kind: "glyph", code: 84 }] };
    case "bigcup":
      return { parts: [{ kind: "glyph", code: 83 }] };
    case "coprod":
      return { parts: [{ kind: "glyph", code: 96 }] };
    case "idotsint":
      return { parts: [{ kind: "glyph", code: 82 }, { kind: "dots" }, { kind: "glyph", code: 82 }] };
    case "iint":
      return multiIntegralSpec(2);
    case "iiint":
      return multiIntegralSpec(3);
    case "iiiint":
      return multiIntegralSpec(4);
    case "int":
      return { parts: [{ kind: "glyph", code: 82 }] };
    case "oint":
      return { parts: [{ kind: "glyph", code: 72 }] };
    case "prod":
      return { parts: [{ kind: "glyph", code: 81 }] };
    case "sum":
      return { parts: [{ kind: "glyph", code: 80 }] };
    case "lim":
      return null;
  }
  return null;
}

function multiIntegralSpec(count: 2 | 3 | 4): NonNullable<ReturnType<typeof largeOperatorSpec>> {
  const parts: Array<
    | { readonly kind: "glyph"; readonly code: number }
    | { readonly kind: "dots" }
    | { readonly kind: "kern" }
  > = [];
  for (let index = 0; index < count; index += 1) {
    if (index > 0) {
      parts.push({ kind: "kern" });
    }
    parts.push({ kind: "glyph", code: 82 });
  }
  return { parts };
}

function multiIntegralKernPt(
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  baseAtPt: TexLength
): number {
  const extraDisplayMu = style === "display" ? -3 : 0;
  return muToPt(fontProfile, style, baseAtPt, -6 + extraDisplayMu);
}

function appendIntegralDots(
  items: TexMathHListItem[],
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  baseAtPt: TexLength,
  sourceSpan: TexMathSourceSpan,
  startX: number
): { readonly width: TexLength; readonly height: TexLength; readonly depth: TexLength } {
  const font = fontProfile.resolveMathFont({ family: "symbols", style, baseAtPt });
  const dotMetric = requiredCharMetric(font, 1);
  const dotWidth = roundTexPt(tfmToPt(font, dotMetric.width));
  const dotHeight = roundTexPt(tfmToPt(font, dotMetric.height));
  const dotDepth = roundTexPt(tfmToPt(font, dotMetric.depth));
  const dotItalicCorrection = roundTexPt(tfmToPt(font, dotMetric.italicCorrection));
  const kernMu = style === "display" ? 3 : style === "text" ? 1.5 : 1;
  const kernWidth = muToPt(fontProfile, style, baseAtPt, kernMu);
  let cursor = startX;
  for (let index = 0; index < 3; index += 1) {
    items.push(mathGlyphLayoutItem({
      kind: "glyph",
      fontId: font.id,
      atPt: font.atPt,
      family: "symbols",
      code: 1,
      text: String.raw`\idotsint`,
      x: cursor,
      y: 0,
      width: dotWidth,
      height: dotHeight,
      depth: dotDepth,
      italicCorrection: dotItalicCorrection,
      sourceSpan,
    }));
    cursor = roundTexPt(cursor + dotWidth);
    if (index < 2) {
      items.push(mathKernLayoutItem({
        kind: "kern",
        x: cursor,
        width: kernWidth,
        reason: "operator-kern",
        sourceSpan,
      }));
      cursor = roundTexPt(cursor + kernWidth);
    }
  }
  return {
    width: texLength(roundTexPt(cursor - startX)),
    height: texLength(dotHeight),
    depth: texLength(dotDepth),
  };
}

function extensibleArrowPadding(
  command: TexMathExtensibleArrowNucleus["command"],
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  baseAtPt: TexLength
): {
  readonly measureLeft: TexLength;
  readonly measureRight: TexLength;
  readonly limitLeft: TexLength;
  readonly limitRight: TexLength;
} {
  if (command === "xleftarrow") {
    return {
      measureLeft: texLength(muToPt(fontProfile, style, baseAtPt, 9)),
      measureRight: texLength(muToPt(fontProfile, style, baseAtPt, 5)),
      limitLeft: texLength(muToPt(fontProfile, style, baseAtPt, 3)),
      limitRight: texLength(0),
    };
  }
  return {
    measureLeft: texLength(muToPt(fontProfile, style, baseAtPt, 5)),
    measureRight: texLength(muToPt(fontProfile, style, baseAtPt, 9)),
    limitLeft: texLength(0),
    limitRight: texLength(muToPt(fontProfile, style, baseAtPt, 3)),
  };
}

function extensibleArrowMinimumWidth(
  command: TexMathExtensibleArrowNucleus["command"],
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  baseAtPt: TexLength
): number {
  const font = fontProfile.resolveMathFont({ family: "symbols", style, baseAtPt });
  const relbarWidth = roundTexPt(tfmToPt(font, requiredCharMetric(font, 0).width));
  const arrowWidth = roundTexPt(tfmToPt(font, requiredCharMetric(font, command === "xleftarrow" ? 32 : 33).width));
  // The leaders' hfill has zero natural width; only the two endpoints advance.
  return roundTexPt(relbarWidth + arrowWidth + muToPt(fontProfile, style, baseAtPt, -14));
}

// A tiny font around normally sized labels can otherwise expand leaders into
// millions of glyph objects. Report unsupported layout rather than exhausting
// the editor or fuzz worker's memory.
const MAX_MATH_ASSEMBLY_GLYPHS = 10_000;

class TexMathAssemblyLimitError extends Error {
  constructor(readonly sourceSpan: TexMathSourceSpan) {
    super("Extensible math assembly exceeds the glyph budget.");
  }
}

function layoutExtensibleArrowBody(
  command: TexMathExtensibleArrowNucleus["command"],
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  baseAtPt: TexLength,
  targetWidth: TexLength,
  sourceSpan: TexMathSourceSpan
): TexMathAtomLayout {
  const font = fontProfile.resolveMathFont({ family: "symbols", style, baseAtPt });
  const relbarCode = 0;
  const leftArrowCode = 32;
  const rightArrowCode = 33;
  const headCode = command === "xleftarrow" ? leftArrowCode : rightArrowCode;
  const relbarMetric = requiredCharMetric(font, relbarCode);
  const headMetric = requiredCharMetric(font, headCode);
  const relbarWidth = roundTexPt(tfmToPt(font, relbarMetric.width));
  const headWidth = roundTexPt(tfmToPt(font, headMetric.width));
  const headKern = muToPt(fontProfile, style, baseAtPt, -7);
  const leaderSideKern = muToPt(fontProfile, style, baseAtPt, -2);
  const leaderUnitWidth = roundTexPt(relbarWidth + 2 * leaderSideKern);
  const minimumWidth = roundTexPt(relbarWidth + 2 * headKern + headWidth);
  const leaderWidth = Math.max(0, targetWidth - minimumWidth);
  const repeatCount = leaderUnitWidth > 0 ? Math.floor(leaderWidth / leaderUnitWidth) : 0;
  if (repeatCount > MAX_MATH_ASSEMBLY_GLYPHS) throw new TexMathAssemblyLimitError(sourceSpan);
  const leaderMargin = roundTexPt((leaderWidth - repeatCount * leaderUnitWidth) / 2);
  const items: TexMathHListItem[] = [];
  let cursor = 0;
  let height = 0;
  let depth = 0;

  const appendGlyph = (code: number, text: string): void => {
    const metric = requiredCharMetric(font, code);
    const item = mathGlyphLayoutItem({
      kind: "glyph",
      fontId: font.id,
      atPt: font.atPt,
      family: "symbols",
      code,
      text,
      x: roundTexPt(cursor),
      y: 0,
      width: roundTexPt(tfmToPt(font, metric.width)),
      // amsmath's relbar is smashed: retain its paint, omit its logical extents.
      height: code === relbarCode ? 0 : roundTexPt(tfmToPt(font, metric.height)),
      depth: code === relbarCode ? 0 : roundTexPt(tfmToPt(font, metric.depth)),
      italicCorrection: roundTexPt(tfmToPt(font, metric.italicCorrection)),
      sourceSpan,
    });
    items.push(item);
    cursor = roundTexPt(cursor + item.width);
    height = Math.max(height, item.height);
    depth = Math.max(depth, item.depth);
  };
  const appendKern = (width: number): void => {
    items.push(mathKernLayoutItem({
      kind: "kern",
      x: roundTexPt(cursor),
      width,
      reason: "operator-kern",
      sourceSpan,
    }));
    cursor = roundTexPt(cursor + width);
  };
  const appendLeader = (): void => {
    appendKern(leaderSideKern);
    appendGlyph(relbarCode, "\\relbar");
    appendKern(leaderSideKern);
  };

  if (command === "xleftarrow") {
    appendGlyph(leftArrowCode, "\\leftarrow");
    appendKern(headKern);
    appendKern(leaderMargin);
    for (let index = 0; index < repeatCount; index += 1) {
      appendLeader();
    }
    appendKern(leaderMargin);
    appendKern(headKern);
    appendGlyph(relbarCode, "\\relbar");
  } else {
    appendGlyph(relbarCode, "\\relbar");
    appendKern(headKern);
    appendKern(leaderMargin);
    for (let index = 0; index < repeatCount; index += 1) {
      appendLeader();
    }
    appendKern(leaderMargin);
    appendKern(headKern);
    appendGlyph(rightArrowCode, "\\rightarrow");
  }

  const extra = roundTexPt(targetWidth - cursor);
  if (extra > 0) {
    appendKern(extra);
  }
  return mathAtomLayout({
    items,
    width: roundTexPt(Math.max(targetWidth, cursor)),
    height: roundTexPt(height),
    depth: roundTexPt(depth),
    italicCorrection: 0,
    isCharacterNucleus: false,
    sourceSpan,
  });
}

function largeOperatorCode(
  font: ResolvedTexFont,
  code: number,
  style: TexMathStyle
): number {
  if (style !== "display") {
    return code;
  }
  const metric = requiredCharMetric(font, code);
  return metric.nextLarger ?? code;
}

function offsetDelimiterItems(
  items: readonly TexMathGlyphLayoutItem[],
  x: number,
  y: number
): readonly TexMathGlyphLayoutItem[] {
  return items.map((item) => mathGlyphLayoutItem({
    ...item,
    x: roundTexPt(item.x + x),
    y: roundTexPt(item.y + y),
  }));
}

function selectDelimiterFromChain(
  font: ResolvedTexFont,
  family: TexMathFontFamily,
  startCode: number,
  targetHeight: number,
  sourceSpan: TexMathSourceSpan
): {
  readonly delimiter: TexMathDelimiterLayout;
  readonly largeEnough: boolean;
} | null {
  let code = startCode;
  let best: TexMathDelimiterLayout | null = null;
  let bestHeight = 0;
  const seen = new Set<number>();
  while (!seen.has(code)) {
    seen.add(code);
    const metric = font.data.chars[String(code)];
    if (!metric) {
      break;
    }
    if (metric.varchar) {
      const delimiter = layoutExtensibleDelimiter(font, family, metric.varchar, targetHeight, sourceSpan);
      return { delimiter, largeEnough: true };
    }
    const height = charHeightPlusDepth(font, metric);
    if (height > bestHeight) {
      best = layoutSingleDelimiterGlyph(font, family, code, metric, sourceSpan);
      bestHeight = height;
      if (height >= targetHeight) {
        return { delimiter: best, largeEnough: true };
      }
    }
    if (metric.nextLarger === undefined) {
      break;
    }
    code = metric.nextLarger;
  }
  return best ? { delimiter: best, largeEnough: false } : null;
}

function layoutSingleDelimiterGlyph(
  font: ResolvedTexFont,
  family: TexMathFontFamily,
  code: number,
  metric: GeneratedTexCharMetric,
  sourceSpan: TexMathSourceSpan
): TexMathDelimiterLayout {
  const width = roundTexPt(tfmToPt(font, metric.width) + tfmToPt(font, metric.italicCorrection));
  const height = roundTexPt(tfmToPt(font, metric.height));
  const depth = roundTexPt(tfmToPt(font, metric.depth));
  return mathDelimiterLayout({
    items: [delimiterGlyphItem(font, family, code, metric, 0, sourceSpan)],
    width,
    height,
    depth,
  });
}

function layoutExtensibleDelimiter(
  font: ResolvedTexFont,
  family: TexMathFontFamily,
  recipe: GeneratedTexExtensibleRecipe,
  targetHeight: number,
  sourceSpan: TexMathSourceSpan
): TexMathDelimiterLayout {
  const repCode = recipe.rep;
  if (repCode === undefined) {
    return mathDelimiterLayout({ items: [], width: 0, height: 0, depth: 0 });
  }
  const repMetric = requiredCharMetric(font, repCode);
  const repSize = charHeightPlusDepth(font, repMetric);
  const fixedCodes = [recipe.bot, recipe.mid, recipe.top].filter((code): code is number => code !== undefined);
  let totalSize = fixedCodes.reduce((sum, code) => sum + charHeightPlusDepth(font, requiredCharMetric(font, code)), 0);
  let repeatCount = 0;
  if (repSize <= 0 && totalSize < targetHeight) throw new TexMathAssemblyLimitError(sourceSpan);
  if (repSize > 0) {
    while (totalSize < targetHeight) {
      totalSize += repSize;
      repeatCount += 1;
      if (repeatCount * (recipe.mid !== undefined ? 2 : 1) + fixedCodes.length > MAX_MATH_ASSEMBLY_GLYPHS) throw new TexMathAssemblyLimitError(sourceSpan);
      if (recipe.mid !== undefined) {
        totalSize += repSize;
      }
    }
  }

  const componentCodes: number[] = [];
  if (recipe.top !== undefined) {
    componentCodes.push(recipe.top);
  }
  for (let index = 0; index < repeatCount; index++) {
    componentCodes.push(repCode);
  }
  if (recipe.mid !== undefined) {
    componentCodes.push(recipe.mid);
    for (let index = 0; index < repeatCount; index++) {
      componentCodes.push(repCode);
    }
  }
  if (recipe.bot !== undefined) {
    componentCodes.push(recipe.bot);
  }

  const width = roundTexPt(tfmToPt(font, repMetric.width) + tfmToPt(font, repMetric.italicCorrection));
  const firstMetric = requiredCharMetric(font, componentCodes[0] ?? repCode);
  const boxHeight = roundTexPt(tfmToPt(font, firstMetric.height));
  const items: TexMathGlyphLayoutItem[] = [];
  let currentTop = 0 - boxHeight;
  for (const code of componentCodes) {
    const metric = requiredCharMetric(font, code);
    const y = roundTexPt(currentTop + tfmToPt(font, metric.height));
    items.push(delimiterGlyphItem(font, family, code, metric, y, sourceSpan));
    currentTop = roundTexPt(currentTop + charHeightPlusDepth(font, metric));
  }

  return mathDelimiterLayout({
    items,
    width,
    height: boxHeight,
    depth: roundTexPt(totalSize - boxHeight),
  });
}

function delimiterGlyphItem(
  font: ResolvedTexFont,
  family: TexMathFontFamily,
  code: number,
  metric: GeneratedTexCharMetric,
  y: number,
  sourceSpan: TexMathSourceSpan
): TexMathGlyphLayoutItem {
  return mathGlyphLayoutItem({
    kind: "glyph",
    fontId: font.id,
    atPt: font.atPt,
    family,
    code,
    text: "\\sqrt",
    x: 0,
    y,
    width: roundTexPt(tfmToPt(font, metric.width)),
    height: roundTexPt(tfmToPt(font, metric.height)),
    depth: roundTexPt(tfmToPt(font, metric.depth)),
    italicCorrection: roundTexPt(tfmToPt(font, metric.italicCorrection)),
    sourceSpan,
  });
}

function layoutGlyphNucleus(
  nucleus: TexMathGlyphNucleus,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  baseAtPt: TexLength,
  alphabet?: TexMathAlphabetCommand,
  ordGlyph?: ResolvedMathGlyph
): TexMathAtomLayout | null {
  const parts = ordGlyph ? [ordGlyph] : resolveMathSymbolParts(nucleus, fontProfile, style, baseAtPt, alphabet);
  if (parts.length === 0) {
    return null;
  }
  const items: TexMathHListItem[] = [];
  let cursor = 0;
  let height = 0;
  let depth = 0;
  let italicCorrection = 0;
  let glyphCount = 0;
  for (const glyph of parts) {
    if (glyph.kind === "kern") {
      items.push(mathKernLayoutItem({
        kind: "kern",
        x: roundTexPt(cursor + glyph.xOffset),
        width: glyph.width,
        reason: "italic-correction",
        sourceSpan: glyph.sourceSpan,
      }));
      cursor = roundTexPt(cursor + glyph.width);
      continue;
    }
    const metric = requiredCharMetric(glyph.font, glyph.code);
    const width = roundTexPt(tfmToPt(glyph.font, metric.width));
    const glyphHeight = roundTexPt(tfmToPt(glyph.font, metric.height));
    const glyphDepth = roundTexPt(tfmToPt(glyph.font, metric.depth));
    italicCorrection = roundTexPt(tfmToPt(glyph.font, metric.italicCorrection));
    glyphCount += 1;
    items.push(mathGlyphLayoutItem({
      kind: "glyph",
      fontId: glyph.font.id,
      atPt: glyph.font.atPt,
      family: glyph.family,
      code: glyph.code,
      text: glyph.text,
      x: roundTexPt(cursor + glyph.xOffset),
      y: glyph.yOffset,
      width,
      height: glyphHeight,
      depth: glyphDepth,
      italicCorrection,
      sourceSpan: glyph.sourceSpan,
      ...(glyph.sourceCharacterSpans ? { sourceCharacterSpans: glyph.sourceCharacterSpans } : {}),
    }));
    cursor = roundTexPt(cursor + glyph.advance);
    height = Math.max(height, roundTexPt(0 - glyph.yOffset + glyphHeight));
    // LaTeX notin is an ooalign: its last row (in) sets the logical depth.
    // The slash remains painted below that box, without moving nearby scripts.
    depth = nucleus.text === String.raw`\notin`
      ? roundTexPt(glyph.yOffset + glyphDepth)
      : Math.max(depth, roundTexPt(glyph.yOffset + glyphDepth));
  }
  return mathAtomLayout({
    items,
    width: cursor,
    height: roundTexPt(height),
    depth: roundTexPt(depth),
    italicCorrection: glyphCount === 1 ? italicCorrection : 0,
    isCharacterNucleus: glyphCount === 1,
    sourceSpan: nucleus.sourceSpan,
  });
}

export function resolveMathGlyph(
  nucleus: TexMathGlyphNucleus,
  fontProfile: TexMathFontProfile = defaultTexMathFontProfile,
  style: TexMathStyle = "text",
  baseAtPt = 10,
  alphabet?: TexMathAlphabetCommand
): ResolvedMathGlyph | null {
  return resolveMathGlyphs(nucleus, fontProfile, style, baseAtPt, alphabet)[0] ?? null;
}

export function resolveMathGlyphs(
  nucleus: TexMathGlyphNucleus,
  fontProfile: TexMathFontProfile = defaultTexMathFontProfile,
  style: TexMathStyle = "text",
  baseAtPt = 10,
  alphabet?: TexMathAlphabetCommand
): readonly ResolvedMathGlyph[] {
  return resolveMathSymbolParts(
    nucleus,
    fontProfile,
    style,
    texLength(baseAtPt),
    alphabet
  )
    .filter((part): part is ResolvedMathGlyph => part.kind !== "kern");
}

function resolveMathSymbolParts(
  nucleus: TexMathGlyphNucleus,
  fontProfile: TexMathFontProfile = defaultTexMathFontProfile,
  style: TexMathStyle = "text",
  baseAtPt: TexLength = texLength(10),
  alphabet?: TexMathAlphabetCommand
): readonly ResolvedMathSymbolPart[] {
  // The RSFS family supplied by mathrsfs contains only uppercase Latin letters.
  // Lowercase letters must trigger an honest fallback; digits and symbols are
  // not part of the alphabet selection and retain their ordinary math fonts.
  if (alphabet === "mathscr" && /^[a-z]$/.test(nucleus.text)) {
    return [];
  }
  // bbm, dsfont, bbold and pifont: U-encoded fonts that hold a character
  // (or leave it out, as TeX does a missing character) by its slot.
  const bold = fontProfile.mathVersion === "bold";
  if (alphabet && (isTexMathPackageAlphabet(alphabet) || (alphabet === "mathbb" && fontProfile.mathFontPackages?.bbold === true))) {
    const code = texMathPackageAlphabetCode(alphabet, nucleus.text, fontProfile.mathFontPackages);
    if (code !== null) {
      const resolved = resolveTexMathPackageAlphabetFont(alphabet, code, fontProfile.resolveMathStyleAtPt(style, baseAtPt), fontProfile.mathFontPackages, fontProfile.metricProvider, bold);
      if (!resolved) return [];
      const metric = requiredCharMetric(resolved.font, resolved.code);
      return [resolvedMathGlyph({
        kind: "glyph",
        font: resolved.font,
        family: "alphabet",
        code: resolved.code,
        text: nucleus.text,
        xOffset: 0,
        yOffset: 0,
        advance: roundTexPt(tfmToPt(resolved.font, metric.width)),
        sourceSpan: nucleus.sourceSpan,
      })];
    }
  }
  const appliesAlphabet = alphabet !== "mathscr" || /^[A-Z]$/.test(nucleus.text);
  // LaTeX's bold math version sets \mathrm, \mathcal and \mathfrak in their bold symbol fonts.
  const versionAlphabet = alphabet && bold ? boldVersionMathAlphabet(alphabet) : alphabet;
  const alphabetGlyph = versionAlphabet && appliesAlphabet
    ? defaultLuaLatexMathAlphabetGlyph(nucleus.text, versionAlphabet, style, bold)
    : null;
  const profileAlphabetFont = alphabet && appliesAlphabet
    ? fontProfile.resolveMathAlphabetFont?.({
        alphabet,
        style,
        baseAtPt,
        text: nucleus.text,
        ...(bold ? { mathVersion: "bold" as const } : {}),
      }) ?? null
    : null;
  if (alphabetGlyph || profileAlphabetFont) {
    const font = profileAlphabetFont ??
      defaultMathFont(
        fontProfile,
        versionAlphabet === "mathcal" ? "cmsy10" : alphabetGlyph?.fontId ?? "cmr10",
        fontProfile.resolveMathStyleAtPt(style, baseAtPt)
      );
    const code = alphabetGlyph?.code ?? nucleus.text.charCodeAt(0);
    const metric = requiredCharMetric(font, code);
    const width = roundTexPt(tfmToPt(font, metric.width));
    return [resolvedMathGlyph({
      kind: "glyph",
      font,
      family: "alphabet",
      code,
      text: nucleus.text,
      xOffset: 0,
      yOffset: 0,
      advance: width,
      sourceSpan: nucleus.sourceSpan,
    })];
  }
  const resolved = defaultLuaLatexMathSymbols(nucleus.text);
  if (resolved.length === 0) {
    return [];
  }
  return resolved.map((glyph) => {
    if (glyph.kind === "kern") {
      const scale = fontProfile.resolveMathStyleAtPt(style, baseAtPt) / 10;
      return resolvedMathKern({
        kind: "kern",
        width: roundTexPt(glyph.width * scale),
        xOffset: roundTexPt((glyph.xOffset ?? 0) * scale),
        sourceSpan: nucleus.sourceSpan,
      });
    }
    const font = alphabet === "boldsymbol" || alphabet === "bm"
      ? resolveBoldMathFont(fontProfile, glyph.family, style, baseAtPt, alphabet, nucleus.text)
      : fontProfile.resolveMathFont({
        family: glyph.family,
        style,
        baseAtPt,
        symbolText: nucleus.text,
      });
    const metric = requiredCharMetric(font, glyph.code);
    const width = roundTexPt(tfmToPt(font, metric.width));
    return resolvedMathGlyph({
      kind: "glyph",
      font,
      family: glyph.family,
      code: glyph.code,
      text: nucleus.text,
      xOffset: glyph.xOffset !== undefined
        ? roundTexPt(glyph.xOffset * (
            fontProfile.resolveMathStyleAtPt(style, baseAtPt) / 10
          ))
        : 0,
      yOffset: glyph.yOffset !== undefined
        ? roundTexPt(glyph.yOffset * (
            fontProfile.resolveMathStyleAtPt(style, baseAtPt) / 10
          ))
        : 0,
      advance: glyph.advance !== undefined
        ? roundTexPt(glyph.advance * (
            fontProfile.resolveMathStyleAtPt(style, baseAtPt) / 10
          ))
        : width,
      sourceSpan: nucleus.sourceSpan,
    });
  });
}

/** A new math version supplies both glyphs and the font parameters used by the box. */
export function boldMathVersion(profile: TexMathFontProfile, baseAtPt: TexLength): TexMathFontProfile {
  if (profile.mathVersion === "bold") return profile;
  return {
    ...profile,
    mathVersion: "bold",
    resolveMathFont: request => resolveBoldMathFont(profile, request.family, request.style,
      texLength(request.baseAtPt ?? baseAtPt), "boldsymbol", request.symbolText),
  };
}

/** The alphabet LaTeX's bold math version sets a default alphabet in (fontmath.ltx, amsfonts.sty). */
function boldVersionMathAlphabet(alphabet: TexMathAlphabetCommand): TexMathAlphabetCommand {
  return alphabet === "mathrm" ? "boldmathrm" : alphabet === "mathcal" ? "boldmathcal" : alphabet === "mathfrak" ? "boldmathfrak" : alphabet;
}

function resolveBoldMathFont(
  fontProfile: TexMathFontProfile,
  family: TexMathFontFamily,
  style: TexMathStyle,
  baseAtPt: TexLength,
  alphabet?: TexMathAlphabetCommand,
  symbolText?: string
): ResolvedTexFont {
  // bm caches symbol family replacements when the package loads, before
  // Beamer's begin-document substitutions. amsbsy selects the active version.
  const profileFont = alphabet === "bm" ? null : fontProfile.resolveBoldMathFont?.({ family, style, baseAtPt, ...(symbolText !== undefined ? { symbolText } : {}) });
  if (profileFont) return profileFont;
  if (family === "operators") {
    // The bold version's operators are OT1/cmr/bx/n, cmbx by size.
    return defaultMathFont(fontProfile, "cmbx10", fontProfile.resolveMathStyleAtPt(style, baseAtPt));
  }
  if (family === "letters" || family === "symbols") {
    // OML/cmm/b/it and OMS/cmsy/b/n, the design and size NFSS loads for the
    // style's size (omlcmm.fd and omscmsy.fd: gen*cmmib at 5-9pt; type1cm's ranges).
    return defaultMathFont(
      fontProfile,
      family === "letters" ? "cmmib10" : "cmbsy10",
      fontProfile.resolveMathStyleAtPt(style, baseAtPt)
    );
  }
  // CM has no genuine bold extension or AMS symbol fonts. amsbsy leaves those
  // families alone; \pmb is the explicitly synthetic alternative.
  return fontProfile.resolveMathFont({ family, style, baseAtPt });
}

function resolveMathAccent(
  command: TexMathAccentCommand,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  baseAtPt: TexLength,
  sourceSpan: TexMathSourceSpan,
  alphabet?: TexMathAlphabetCommand
): ResolvedMathGlyph | null {
  const resolved = defaultLuaLatexMathAccent(command);
  if (!resolved) {
    return null;
  }
  let font = alphabet === "boldsymbol" || alphabet === "bm"
    ? resolveBoldMathFont(fontProfile, resolved.family, style, baseAtPt, alphabet)
    : fontProfile.resolveMathFont({ family: resolved.family, style, baseAtPt });
  if (resolved.family === "operators" && alphabet && alphabet !== "boldsymbol" && alphabet !== "bm") {
    const bold = fontProfile.mathVersion === "bold";
    const versionAlphabet = bold ? boldVersionMathAlphabet(alphabet) : alphabet;
    font = fontProfile.resolveMathAlphabetFont?.({ alphabet, style, baseAtPt, text: "A", ...(bold ? { mathVersion: "bold" as const } : {}) }) ??
      defaultMathFont(
        fontProfile,
        versionAlphabet === "mathcal" ? "cmsy10" : defaultLuaLatexMathAlphabetFontId(versionAlphabet, style, "A", bold),
        fontProfile.resolveMathStyleAtPt(style, baseAtPt)
      );
  }
  return resolvedMathGlyph({
    kind: "glyph",
    font,
    family: resolved.family,
    code: resolved.code,
    text: `\\${command}`,
    xOffset: 0,
    yOffset: 0,
    advance: 0,
    sourceSpan,
  });
}

function defaultLuaLatexMathAccent(
  command: TexMathAccentCommand
): { family: TexMathFontFamily; code: number } | null {
  switch (command) {
    case "bar":
      return { family: "operators", code: 22 };
    case "dot":
      return { family: "operators", code: 95 };
    case "ddot":
      return { family: "operators", code: 127 };
    case "dddot":
    case "ddddot":
      return null;
    case "hat":
      return { family: "operators", code: 94 };
    case "mathring":
      return { family: "operators", code: 23 };
    case "tilde":
      return { family: "operators", code: 126 };
    case "vec":
      return { family: "letters", code: 126 };
    case "widehat":
      return { family: "extension", code: 98 };
    case "widetilde":
      return { family: "extension", code: 101 };
  }
  return null;
}

function defaultLuaLatexMathAlphabetGlyph(
  text: string,
  alphabet: TexMathAlphabetCommand,
  style: TexMathStyle,
  bold = false
): { fontId: string; code: number } | null {
  if (!/^[A-Za-z0-9]$/.test(text)) {
    return null;
  }
  return {
    fontId: defaultLuaLatexMathAlphabetFontId(alphabet, style, text, bold),
    code: text.charCodeAt(0),
  };
}

/**
 * A font of LaTeX's own math defaults (fontmath.ltx's and amsfonts' Computer
 * Modern) at a math style's size, as the profile's math fonts replace it
 * (lmodern's, latin-modern-math.ts).
 */
function defaultMathFont(fontProfile: TexMathFontProfile, fontId: string, atPt: TexLength): ResolvedTexFont {
  const font = fontProfile.metricProvider.resolveFont(defaultMathAlphabetFont(fontProfile, fontId, atPt));
  return fontProfile.replaceDefaultMathFont?.(font, atPt) ?? font;
}

/**
 * The font of a default math alphabet (or \mathcal's cmsy) at a math style's
 * size: the design and size NFSS loads under the profile's size
 * declarations (LaTeX's .fd files or type1cm), not the 10pt article's
 * style-keyed designs.
 */
function defaultMathAlphabetFont(fontProfile: TexMathFontProfile, fontId: string, atPt: TexLength): { readonly fontId: string; readonly atPt: TexLength } {
  if (fontId === "cmsy10") {
    const sizes = fontProfile.computerModernSizes ?? "latex";
    const loaded = sizes === "latex" ? nearestNfssSize(atPt, LATEX_COMPUTER_MODERN_SIZES) : atPt;
    return { fontId: resolveComputerModernMathOpticalFont("symbols", loaded, false, sizes), atPt: loaded };
  }
  return resolveComputerModernAlphabetFont(fontId, atPt, fontProfile.computerModernSizes);
}

function defaultLuaLatexMathAlphabetFontId(
  alphabet: TexMathAlphabetCommand,
  style: TexMathStyle,
  text?: string,
  bold = false
): string {
  // fontmath.ltx's bold version: \SetMathAlphabet\mathit{bold}{OT1}{cmr}{bx}{it}
  // and \mathsf{bold}{OT1}{cmss}{bx}{n}, one design at every size.
  if (bold && alphabet === "mathit") return "cmbxti10";
  if (bold && alphabet === "mathsf") return "cmssbx10";
  switch (alphabet) {
    case "boldmathcal":
      if (style === "script") return "cmbsy7";
      if (style === "scriptscript") return "cmbsy5";
      return "cmbsy10";
    case "boldmathfrak":
      if (style === "script") return "eufb7";
      if (style === "scriptscript") return "eufb5";
      return "eufb10";
    case "bm":
    case "boldsymbol":
      if (text !== undefined && /^\d$/.test(text)) {
        if (style === "script") return "cmbx7";
        if (style === "scriptscript") return "cmbx5";
        return "cmbx10";
      }
      if (style === "script") return "cmmib7";
      if (style === "scriptscript") return "cmmib5";
      return "cmmib10";
    case "boldmathrm":
    case "mathbf":
      if (style === "script") {
        return "cmbx7";
      }
      if (style === "scriptscript") {
        return "cmbx5";
      }
      return "cmbx10";
    case "mathbb":
      if (style === "script") {
        return "msbm7";
      }
      if (style === "scriptscript") {
        return "msbm5";
      }
      return "msbm10";
    case "mathcal":
      if (style === "script") {
        return "cmsy7";
      }
      if (style === "scriptscript") {
        return "cmsy5";
      }
      return "cmsy10";
    case "mathfrak":
      if (style === "script") {
        return "eufm7";
      }
      if (style === "scriptscript") {
        return "eufm5";
      }
      return "eufm10";
    case "mathscr":
      if (style === "script") return "rsfs7";
      if (style === "scriptscript") return "rsfs5";
      return "rsfs10";
    case "mathbbm":
    case "mathbbmss":
    case "mathbbmtt":
    case "mathds":
    case "pzd":
    case "psy":
      // Resolved by package-fonts.ts before the default alphabet fonts.
      return "cmr10";
    case "mathit":
      if (style === "text" || style === "display") {
        return "cmti10";
      }
      return "cmti7";
    case "mathrm":
      if (style === "script") {
        return "cmr7";
      }
      if (style === "scriptscript") {
        return "cmr5";
      }
      return "cmr10";
    case "mathsf":
      if (style === "text" || style === "display") {
        return "cmss10";
      }
      return "cmss8";
    case "mathtt":
      if (style === "text" || style === "display") {
        return "cmtt10";
      }
      return "cmtt8";
  }
}

function selectAccentMetric(
  font: ResolvedTexFont,
  code: number,
  baseWidth: number
): GeneratedTexCharMetric {
  let metric = requiredCharMetric(font, code);
  while (metric.nextLarger !== undefined) {
    const next = requiredCharMetric(font, metric.nextLarger);
    if (tfmToPt(font, next.width) > baseWidth) {
      break;
    }
    metric = next;
  }
  return metric;
}

function accentXHeight(font: ResolvedTexFont): number {
  return tfmToPt(font, font.data.fontdimen.xheight);
}

function mathFontSkewChar(font: ResolvedTexFont): number {
  // LaTeX assigns skewchar 48 to CM's and LM's symbol families and 127 to math italic.
  return /^(?:tex:)?(?:cm|cmb|lm|lmb)sy\d/u.test(font.id) ? 48 : TEX_DEFAULT_SKEW_CHAR;
}

function accentBaseSkew(
  base: TexMathList,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  baseAtPt: TexLength,
  alphabet?: TexMathAlphabetCommand
): number {
  if (base.items.length !== 1) {
    return 0;
  }
  const item = base.items[0];
  if (
    item?.kind !== "atom" ||
    item.subscript ||
    item.superscript
  ) {
    return 0;
  }
  if (item.nucleus.kind === "accent") {
    return accentBaseSkew(item.nucleus.base, fontProfile, style, baseAtPt, alphabet);
  }
  if (item.nucleus.kind === "list" && item.nucleus.leadingKern === undefined && !item.nucleus.operator) {
    return accentBaseSkew(item.nucleus.list, fontProfile, style, baseAtPt, alphabet);
  }
  if (item.nucleus.kind === "alphabet" && item.nucleus.alphabet !== "boldsymbol") {
    return accentBaseSkew(item.nucleus.list, fontProfile, style, baseAtPt,
      nestedMathAlphabet(item.nucleus.alphabet, alphabet));
  }
  if (item.nucleus.kind !== "glyph") {
    return 0;
  }
  const glyph = resolveMathGlyph(item.nucleus, fontProfile, style, baseAtPt, alphabet);
  if (!glyph) {
    return 0;
  }
  const kern = glyph.font.data.ligKerns.find((rule) =>
    rule[0] === "kern" &&
    rule[1] === glyph.code &&
    rule[2] === mathFontSkewChar(glyph.font)
  );
  return kern ? roundTexPt(tfmToPt(glyph.font, kern[3])) : 0;
}

function accentBaseSingleGlyphMetrics(
  base: TexMathList,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  baseAtPt: TexLength,
  alphabet?: TexMathAlphabetCommand
): { readonly width: TexLength; readonly italicCorrection: TexLength } | null {
  if (base.items.length !== 1) {
    return null;
  }
  const item = base.items[0];
  if (
    item?.kind !== "atom" ||
    item.atomClass !== "ord" ||
    item.subscript ||
    item.superscript
  ) {
    return null;
  }
  if (item.nucleus.kind === "list" && item.nucleus.leadingKern === undefined && !item.nucleus.operator) {
    return accentBaseSingleGlyphMetrics(item.nucleus.list, fontProfile, style, baseAtPt, alphabet);
  }
  if (item.nucleus.kind === "alphabet" && item.nucleus.alphabet !== "boldsymbol") {
    return accentBaseSingleGlyphMetrics(item.nucleus.list, fontProfile, style, baseAtPt,
      nestedMathAlphabet(item.nucleus.alphabet, alphabet));
  }
  if (item.nucleus.kind !== "glyph") {
    return null;
  }
  const glyph = resolveMathGlyph(item.nucleus, fontProfile, style, baseAtPt, alphabet);
  if (!glyph) {
    return null;
  }
  return {
    width: glyph.advance,
    italicCorrection: roundTexPt(tfmToPt(glyph.font, requiredCharMetric(glyph.font, glyph.code).italicCorrection)),
  };
}

function defaultLuaLatexMathSymbols(
  text: string
): readonly MathGlyphSpec[] {
  if (!text.startsWith("\\")) {
    const character = texMathCharacterDeclaration(text);
    return character ? [{ family: character.family, code: character.code }] : [];
  }
  const command = text.slice(1);
  const declaration = texMathSymbolDeclaration(command);
  if (declaration) {
    return [{ family: declaration.family, code: declaration.code }];
  }
  if (command.startsWith("not\\")) {
    const target = defaultLuaLatexMathSymbols(`\\${command.slice("not\\".length)}`);
    if (target.length > 0) {
      return [
        { family: "symbols", code: 54 },
        ...target,
      ];
    }
  }
  switch (command) {
    // LaTeX declares \% with \chardef: in math it keeps character 37 in
    // the operators family rather than entering a text box or a comment.
    case "%":
      return [{ family: "operators", code: 37 }];
    case "Gamma":
      return [{ family: "operators", code: 0 }];
    case "Delta":
      return [{ family: "operators", code: 1 }];
    case "Theta":
      return [{ family: "operators", code: 2 }];
    case "Lambda":
      return [{ family: "operators", code: 3 }];
    case "Xi":
      return [{ family: "operators", code: 4 }];
    case "Pi":
      return [{ family: "operators", code: 5 }];
    case "Sigma":
      return [{ family: "operators", code: 6 }];
    case "Upsilon":
      return [{ family: "operators", code: 7 }];
    case "Phi":
      return [{ family: "operators", code: 8 }];
    case "Psi":
      return [{ family: "operators", code: 9 }];
    case "Omega":
      return [{ family: "operators", code: 10 }];
    case "alpha":
      return [{ family: "letters", code: 11 }];
    case "beta":
      return [{ family: "letters", code: 12 }];
    case "gamma":
      return [{ family: "letters", code: 13 }];
    case "delta":
      return [{ family: "letters", code: 14 }];
    case "epsilon":
      return [{ family: "letters", code: 15 }];
    case "zeta":
      return [{ family: "letters", code: 16 }];
    case "eta":
      return [{ family: "letters", code: 17 }];
    case "theta":
      return [{ family: "letters", code: 18 }];
    case "iota":
      return [{ family: "letters", code: 19 }];
    case "kappa":
      return [{ family: "letters", code: 20 }];
    case "lambda":
      return [{ family: "letters", code: 21 }];
    case "mu":
      return [{ family: "letters", code: 22 }];
    case "nu":
      return [{ family: "letters", code: 23 }];
    case "xi":
      return [{ family: "letters", code: 24 }];
    case "pi":
      return [{ family: "letters", code: 25 }];
    case "rho":
      return [{ family: "letters", code: 26 }];
    case "sigma":
      return [{ family: "letters", code: 27 }];
    case "tau":
      return [{ family: "letters", code: 28 }];
    case "upsilon":
      return [{ family: "letters", code: 29 }];
    case "phi":
      return [{ family: "letters", code: 30 }];
    case "chi":
      return [{ family: "letters", code: 31 }];
    case "psi":
      return [{ family: "letters", code: 32 }];
    case "omega":
      return [{ family: "letters", code: 33 }];
    case "varepsilon":
      return [{ family: "letters", code: 34 }];
    case "vartheta":
      return [{ family: "letters", code: 35 }];
    case "varpi":
      return [{ family: "letters", code: 36 }];
    case "varrho":
      return [{ family: "letters", code: 37 }];
    case "varsigma":
      return [{ family: "letters", code: 38 }];
    case "varphi":
      return [{ family: "letters", code: 39 }];
    case "lbrace":
    case "{":
      return [{ family: "symbols", code: 102 }];
    case "rbrace":
    case "}":
      return [{ family: "symbols", code: 103 }];
    case "langle":
      return [{ family: "symbols", code: 104 }];
    case "rangle":
      return [{ family: "symbols", code: 105 }];
    case "lfloor":
      return [{ family: "symbols", code: 98 }];
    case "rfloor":
      return [{ family: "symbols", code: 99 }];
    case "lceil":
      return [{ family: "symbols", code: 100 }];
    case "rceil":
      return [{ family: "symbols", code: 101 }];
    case "ulcorner":
      return [{ family: "amsSymbolsA", code: 0x70 }];
    case "urcorner":
      return [{ family: "amsSymbolsA", code: 0x71 }];
    case "llcorner":
      return [{ family: "amsSymbolsA", code: 0x78 }];
    case "lrcorner":
      return [{ family: "amsSymbolsA", code: 0x79 }];
    case "square":
      return [{ family: "amsSymbolsA", code: 0x03 }];
    case "blacksquare":
      return [{ family: "amsSymbolsA", code: 0x04 }];
    case "partial":
      return [{ family: "letters", code: 64 }];
    case "ell":
      return [{ family: "letters", code: 96 }];
    case "wp":
      return [{ family: "letters", code: 125 }];
    case "imath":
      return [{ family: "letters", code: 123 }];
    case "jmath":
      return [{ family: "letters", code: 124 }];
    case "flat":
      return [{ family: "letters", code: 91 }];
    case "natural":
      return [{ family: "letters", code: 92 }];
    case "sharp":
      return [{ family: "letters", code: 93 }];
    case "aleph":
      return [{ family: "symbols", code: 64 }];
    case "prime":
      return [{ family: "symbols", code: 48 }];
    case "emptyset":
      return [{ family: "symbols", code: 59 }];
    case "nabla":
      return [{ family: "symbols", code: 114 }];
    case "top":
      return [{ family: "symbols", code: 62 }];
    case "bot":
      return [{ family: "symbols", code: 63 }];
    case "triangle":
      return [{ family: "symbols", code: 52 }];
    case "Re":
      return [{ family: "symbols", code: 60 }];
    case "Im":
      return [{ family: "symbols", code: 61 }];
    case "cdot":
      return [{ family: "symbols", code: 1 }];
    case "times":
      return [{ family: "symbols", code: 2 }];
    case "ast":
      return [{ family: "symbols", code: 3 }];
    case "div":
      return [{ family: "symbols", code: 4 }];
    case "diamond":
      return [{ family: "symbols", code: 5 }];
    case "pm":
      return [{ family: "symbols", code: 6 }];
    case "mp":
      return [{ family: "symbols", code: 7 }];
    case "boxdot":
      return [{ family: "amsSymbolsA", code: 0x00 }];
    case "dotplus":
      return [{ family: "amsSymbolsA", code: 0x75 }];
    case "circleddash":
      return [{ family: "amsSymbolsA", code: 0x7f }];
    case "oplus":
      return [{ family: "symbols", code: 8 }];
    case "ominus":
      return [{ family: "symbols", code: 9 }];
    case "otimes":
      return [{ family: "symbols", code: 10 }];
    case "oslash":
      return [{ family: "symbols", code: 11 }];
    case "odot":
      return [{ family: "symbols", code: 12 }];
    case "bigcirc":
      return [{ family: "symbols", code: 13 }];
    case "circ":
      return [{ family: "symbols", code: 14 }];
    case "bullet":
      return [{ family: "symbols", code: 15 }];
    case "asymp":
      return [{ family: "symbols", code: 16 }];
    case "vcentcolon":
      return [{ family: "operators", code: 58, yOffset: -0.347229 }];
    case "colon":
      return [{ family: "operators", code: 58 }];
    case "equiv":
      return [{ family: "symbols", code: 17 }];
    case "subseteq":
      return [{ family: "symbols", code: 18 }];
    case "supseteq":
      return [{ family: "symbols", code: 19 }];
    case "le":
    case "leq":
      return [{ family: "symbols", code: 20 }];
    case "ge":
    case "geq":
      return [{ family: "symbols", code: 21 }];
    case "approx":
      return [{ family: "symbols", code: 25 }];
    case "subset":
      return [{ family: "symbols", code: 26 }];
    case "supset":
      return [{ family: "symbols", code: 27 }];
    case "ll":
      return [{ family: "symbols", code: 28 }];
    case "gg":
      return [{ family: "symbols", code: 29 }];
    case "lesssim":
      return [{ family: "amsSymbolsA", code: 0x2e }];
    case "gtrsim":
      return [{ family: "amsSymbolsA", code: 0x26 }];
    case "leqslant":
      return [{ family: "amsSymbolsA", code: 0x36 }];
    case "geqslant":
      return [{ family: "amsSymbolsA", code: 0x3e }];
    case "Subset":
      return [{ family: "amsSymbolsA", code: 0x62 }];
    case "Supset":
      return [{ family: "amsSymbolsA", code: 0x63 }];
    case "Vdash":
      return [{ family: "amsSymbolsA", code: 0x0d }];
    case "prec":
      return [{ family: "symbols", code: 30 }];
    case "succ":
      return [{ family: "symbols", code: 31 }];
    case "leftarrow":
    case "gets":
      return [{ family: "symbols", code: 32 }];
    case "rightarrow":
    case "to":
      return [{ family: "symbols", code: 33 }];
    case "leftrightarrow":
      return [{ family: "symbols", code: 36 }];
    case "nearrow":
      return [{ family: "symbols", code: 37 }];
    case "searrow":
      return [{ family: "symbols", code: 38 }];
    case "Leftarrow":
      return [{ family: "symbols", code: 40 }];
    case "Rightarrow":
      return [{ family: "symbols", code: 41 }];
    case "Longrightarrow":
    case "implies":
      return [
        { family: "operators", code: 61 },
        { kind: "kern", width: -1.66667 },
        { family: "symbols", code: 41 },
      ];
    case "Longleftarrow":
    case "impliedby":
      return [
        { family: "symbols", code: 40 },
        { kind: "kern", width: -1.66667 },
        { family: "operators", code: 61 },
      ];
    case "longrightarrow":
      return [
        { family: "symbols", code: 0 },
        { kind: "kern", width: -1.66667 },
        { family: "symbols", code: 33 },
      ];
    case "longleftarrow":
      return [
        { family: "symbols", code: 32 },
        { kind: "kern", width: -1.66667 },
        { family: "symbols", code: 0 },
      ];
    case "dasharrow":
    case "dashrightarrow":
      return [
        { family: "amsSymbolsA", code: 0x39 },
        { family: "amsSymbolsA", code: 0x39 },
        { family: "amsSymbolsA", code: 0x4b },
      ];
    case "dashleftarrow":
      return [
        { family: "amsSymbolsA", code: 0x4c },
        { family: "amsSymbolsA", code: 0x39 },
        { family: "amsSymbolsA", code: 0x39 },
      ];
    case "Uparrow":
      return [{ family: "symbols", code: 42 }];
    case "Downarrow":
      return [{ family: "symbols", code: 43 }];
    case "Leftrightarrow":
      return [{ family: "symbols", code: 44 }];
    case "Longleftrightarrow":
    case "iff":
      return [
        { family: "symbols", code: 40 },
        { kind: "kern", width: -1.66667 },
        { family: "symbols", code: 41 },
      ];
    case "nwarrow":
      return [{ family: "symbols", code: 45 }];
    case "swarrow":
      return [{ family: "symbols", code: 46 }];
    case "infty":
      return [{ family: "symbols", code: 49 }];
    case "in":
      return [{ family: "symbols", code: 50 }];
    case "ni":
    case "owns":
      return [{ family: "symbols", code: 51 }];
    case "propto":
      return [{ family: "symbols", code: 47 }];
    case "smile":
      return [{ family: "letters", code: 0x5e }];
    case "frown":
      return [{ family: "letters", code: 0x5f }];
    case "nleqslant":
      return [{ family: "amsSymbolsB", code: 0x0a }];
    case "ngeqslant":
      return [{ family: "amsSymbolsB", code: 0x0b }];
    case "nVdash":
      return [{ family: "amsSymbolsB", code: 0x31 }];
    case "varnothing":
      return [{ family: "amsSymbolsB", code: 0x3f }];
    case "thickapprox":
      return [{ family: "amsSymbolsB", code: 0x74 }];
    case "thicksim":
      return [{ family: "amsSymbolsB", code: 0x73 }];
    case "approxeq":
      return [{ family: "amsSymbolsB", code: 0x75 }];
    case "digamma":
      return [{ family: "amsSymbolsB", code: 0x7a }];
    case "Bbbk":
      return [{ family: "amsSymbolsB", code: 0x7c }];
    case "not":
      return [{ family: "symbols", code: 54 }];
    case "Join":
      return [
        { family: "amsSymbolsB", code: 0x6f },
        { kind: "kern", width: -7.66667 },
        { family: "amsSymbolsB", code: 0x6e },
      ];
    case "notin":
      return [
        { kind: "kern", xOffset: 0.555565, width: 0.555542 },
        { family: "letters", code: 61, xOffset: 0.555565, advance: -0.555542 },
        { family: "symbols", code: 50 },
      ];
    case "mapsto":
      return [
        { family: "symbols", code: 55 },
        { family: "symbols", code: 33 },
      ];
    case "forall":
      return [{ family: "symbols", code: 56 }];
    case "exists":
      return [{ family: "symbols", code: 57 }];
    case "neg":
    case "lnot":
      return [{ family: "symbols", code: 58 }];
    case "simeq":
      return [{ family: "symbols", code: 39 }];
    case "preceq":
      return [{ family: "symbols", code: 22 }];
    case "succeq":
      return [{ family: "symbols", code: 23 }];
    case "sim":
      return [{ family: "symbols", code: 24 }];
    case "dashv":
      return [{ family: "symbols", code: 97 }];
    case "vdash":
      return [{ family: "symbols", code: 96 }];
    case "mid":
    case "vert":
    case "lvert":
    case "rvert":
      return [{ family: "symbols", code: 106 }];
    case "parallel":
    case "Vert":
    case "|":
    case "lVert":
    case "rVert":
      return [{ family: "symbols", code: 107 }];
    case "uparrow":
      return [{ family: "symbols", code: 34 }];
    case "downarrow":
      return [{ family: "symbols", code: 35 }];
    case "updownarrow":
      return [{ family: "symbols", code: 108 }];
    case "Updownarrow":
      return [{ family: "symbols", code: 109 }];
    case "perp":
      return [{ family: "symbols", code: 63 }];
    case "cup":
      return [{ family: "symbols", code: 91 }];
    case "cap":
      return [{ family: "symbols", code: 92 }];
    case "uplus":
      return [{ family: "symbols", code: 93 }];
    case "wedge":
      return [{ family: "symbols", code: 94 }];
    case "vee":
      return [{ family: "symbols", code: 95 }];
    case "sqcup":
      return [{ family: "symbols", code: 116 }];
    case "sqcap":
      return [{ family: "symbols", code: 117 }];
    case "dagger":
      return [{ family: "symbols", code: 121 }];
    case "ddagger":
      return [{ family: "symbols", code: 122 }];
    case "amalg":
      return [{ family: "symbols", code: 113 }];
    case "wr":
      return [{ family: "symbols", code: 111 }];
    case "bigtriangleup":
      return [{ family: "symbols", code: 52 }];
    case "bigtriangledown":
      return [{ family: "symbols", code: 53 }];
    case "triangleleft":
      return [{ family: "symbols", code: 47 }];
    case "triangleright":
      return [{ family: "symbols", code: 46 }];
    case "star":
      return [{ family: "letters", code: 63 }];
    case "setminus":
      return [{ family: "symbols", code: 110 }];
    case "ne":
    case "neq":
    case "not=":
      return [
        { family: "symbols", code: 54 },
        { family: "operators", code: 61 },
      ];
    case "not\\in":
      return [
        { family: "symbols", code: 54 },
        { family: "symbols", code: 50 },
      ];
    case "not\\subset":
      return [
        { family: "symbols", code: 54 },
        { family: "symbols", code: 26 },
      ];
    case "not\\le":
    case "not\\leq":
      return [
        { family: "symbols", code: 54 },
        { family: "symbols", code: 20 },
      ];
    default:
      return [];
  }
}

function muToPt(
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  baseAtPt: TexLength,
  mu: number
): number {
  const symbols = fontProfile.resolveMathFont({
    family: "symbols",
    style,
    baseAtPt: texLength(baseAtPt),
  });
  return roundTexPt((tfmToPt(symbols, symbols.data.fontdimen.quad) / 18) * mu);
}

function texMathTextSpaceWidth(
  fontProfile: TexMathFontProfile,
  baseAtPt: TexLength
): number {
  const textFont = fontProfile.textFontProfile.resolveTextFont(
    fontProfile.textFontProfile.defaultFontState,
    texLength(baseAtPt),
    fontProfile.metricProvider
  );
  return roundTexPt(tfmToPt(textFont, textFont.data.fontdimen.space));
}

function layoutScriptList(
  list: TexMathList,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  cramped: boolean,
  baseAtPt: TexLength,
  alphabet?: TexMathAlphabetCommand
): TexMathHList | null {
  const result = layoutTexMathList(list, { fontProfile, style, cramped, baseAtPt, ...(alphabet !== undefined ? { alphabet: alphabet } : {}) });
  if (!result.supported) {
    return null;
  }
  const clean = omitSingleCharacterCleanBoxItalicCorrection(result.hlist, list);
  const width = roundTexPt(clean.width + TEX_SCRIPT_SPACE_PT);
  return mathHList({
    ...expandSingleLineRuleCleanBox(clean, list, width),
    width,
  });
}

function expandSingleLineRuleCleanBox(
  hlist: TexMathHList,
  list: TexMathList,
  width: number
): TexMathHList {
  const item = list.items.length === 1 ? list.items[0] : null;
  if (
    item?.kind !== "atom" ||
    item.subscript ||
    item.superscript ||
    item.nucleus.kind !== "line"
  ) {
    return hlist;
  }

  return mathHList({
    ...hlist,
    items: hlist.items.map((layoutItem) => {
      if (layoutItem.kind !== "rule" || (layoutItem.role !== "overline-rule" && layoutItem.role !== "underline-rule")) {
        return layoutItem;
      }
      return mathRuleLayoutItem({
        ...layoutItem,
        width,
      });
    }),
  });
}

function layoutLimitList(
  list: TexMathList,
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  cramped: boolean,
  baseAtPt: TexLength,
  alphabet?: TexMathAlphabetCommand
): TexMathHList | null {
  const result = layoutTexMathList(list, { fontProfile, style, cramped, baseAtPt, ...(alphabet !== undefined ? { alphabet: alphabet } : {}) });
  return result.supported ? omitSingleCharacterCleanBoxItalicCorrection(result.hlist, list) : null;
}

function omitSingleCharacterCleanBoxItalicCorrection(
  hlist: TexMathHList,
  list: TexMathList
): TexMathHList {
  if (!isSingleCharacterCleanBoxList(list)) {
    return hlist;
  }
  const last = hlist.items.at(-1);
  if (last?.kind !== "kern" || last.reason !== "italic-correction") {
    return hlist;
  }
  return mathHList({
    ...hlist,
    items: hlist.items.slice(0, -1),
  });
}

function reboxSingleCharacterItalicCorrection(hlist: TexMathHList, targetWidth: TexLength): TexMathHList {
  if (hlist.width === targetWidth || hlist.items.length !== 1) {
    return hlist;
  }
  const glyph = hlist.items[0];
  if (glyph?.kind !== "glyph") {
    return hlist;
  }
  const italicCorrection = roundTexPt(hlist.width - glyph.width);
  if (italicCorrection === 0) {
    return hlist;
  }
  return mathHList({
    ...hlist,
    items: [
      glyph,
      mathKernLayoutItem({
        kind: "kern",
        x: roundTexPt(glyph.x + glyph.width),
        width: italicCorrection,
        reason: "italic-correction",
        sourceSpan: glyph.sourceSpan,
      }),
    ],
  });
}

function isSingleCharacterCleanBoxList(list: TexMathList): boolean {
  const item = list.items[0];
  return list.items.length === 1 &&
    item?.kind === "atom" &&
    !item.subscript &&
    !item.superscript &&
    (item.nucleus.kind === "glyph" ||
      (item.atomClass === "ord" && item.nucleus.kind === "list" && item.nucleus.leadingKern === undefined &&
        isSingleCharacterCleanBoxList(item.nucleus.list)));
}

function childHList(
  role: TexMathChildHListLayoutItem["role"],
  x: number,
  y: number,
  hlist: TexMathHList,
  sourceSpan: TexMathSourceSpan
): TexMathChildHListLayoutItem {
  return mathChildHListLayoutItem({
    kind: "hlist",
    role,
    x: roundTexPt(x),
    y: roundTexPt(y),
    width: hlist.width,
    height: hlist.height,
    depth: hlist.depth,
    sourceSpan,
    ...(hlist.atPt !== undefined ? { atPt: hlist.atPt } : {}),
    items: hlist.items,
  });
}

function appendTrailingItalicCorrection(
  layout: TexMathAtomLayout,
  italicCorrection: number,
  sourceSpan: TexMathSourceSpan
): TexMathAtomLayout {
  if (italicCorrection === 0) {
    return layout;
  }
  return mathAtomLayout({
    ...layout,
    items: [
      ...layout.items,
      mathKernLayoutItem({
        kind: "kern",
        x: layout.width,
        width: italicCorrection,
        reason: "italic-correction",
        sourceSpan,
      }),
    ],
    width: roundTexPt(layout.width + italicCorrection),
  });
}

function offsetMathLayoutItem(item: TexMathHListItem, x: TexHBoxOffsetX): TexMathHListItem {
  return mathLayoutItem({
    ...item,
    x: texHBoxLocalX(roundTexPt(offsetTexHBoxLocalX(item.x, x))),
  });
}

/** Repositions an already-laid-out item within its containing math HBox. */
export function offsetTexMathHListItem(
  item: TexMathHListItem,
  offsetX: TexHBoxOffsetX,
  offsetY: TexHBoxOffsetY = texHBoxOffsetY(0)
): TexMathHListItem {
  return mathLayoutItem({
    ...item,
    x: texHBoxLocalX(roundTexPt(offsetTexHBoxLocalX(item.x, offsetX))),
    ...(item.kind === "glyph" || item.kind === "rule" || item.kind === "hlist"
      ? { y: texHBoxLocalY(roundTexPt(offsetTexHBoxLocalY(item.y, offsetY))) }
      : {}),
  });
}

function spanUnion(
  left: TexMathSourceSpan,
  right: TexMathSourceSpan
): TexMathSourceSpan {
  return {
    start: Math.min(left.start, right.start),
    end: Math.max(left.end, right.end),
  };
}

function superscriptShiftUp(
  sup: TexMathHList,
  initialShiftUp: number,
  style: TexMathStyle,
  cramped: boolean,
  fontProfile: TexMathFontProfile,
  baseAtPt: TexLength
): number {
  let shiftUp = Math.max(initialShiftUp, superscriptMinimumShift(fontProfile, style, cramped, baseAtPt));
  shiftUp = Math.max(shiftUp, sup.depth + mathXHeight(fontProfile, style, baseAtPt) / 4);
  return roundTexPt(shiftUp);
}

function subscriptShiftDown(
  sub: TexMathHList,
  initialShiftDown: number,
  hasSuperscript: boolean,
  style: TexMathStyle,
  fontProfile: TexMathFontProfile,
  baseAtPt: TexLength
): number {
  let shiftDown = Math.max(initialShiftDown, mathParameterToPt(fontProfile, hasSuperscript ? "sub2" : "sub1", style, baseAtPt));
  if (!hasSuperscript) {
    shiftDown = Math.max(shiftDown, sub.height - (mathXHeight(fontProfile, style, baseAtPt) * 4) / 5);
  }
  return roundTexPt(shiftDown);
}

function combinedScriptShifts(
  sup: TexMathHList,
  sub: TexMathHList,
  initialShifts: { readonly shiftUp: TexLength; readonly shiftDown: TexLength },
  style: TexMathStyle,
  cramped: boolean,
  fontProfile: TexMathFontProfile,
  baseAtPt: TexLength
): { readonly shiftUp: TexLength; readonly shiftDown: TexLength } {
  let shiftUp = superscriptShiftUp(sup, initialShifts.shiftUp, style, cramped, fontProfile, baseAtPt);
  let shiftDown = subscriptShiftDown(sub, initialShifts.shiftDown, true, style, fontProfile, baseAtPt);
  const defaultRuleThickness = mathExtensionParameterToPt(fontProfile, "defaultRuleThickness", style, baseAtPt);
  const clearance = 4 * defaultRuleThickness - ((shiftUp - sup.depth) - (sub.height - shiftDown));
  if (clearance > 0) {
    shiftDown += clearance;
    const xHeightClearance = (mathXHeight(fontProfile, style, baseAtPt) * 4) / 5 - (shiftUp - sup.depth);
    if (xHeightClearance > 0) {
      shiftUp += xHeightClearance;
      shiftDown -= xHeightClearance;
    }
  }
  return {
    shiftUp: texLength(roundTexPt(shiftUp)),
    shiftDown: texLength(roundTexPt(shiftDown)),
  };
}

function initialScriptShifts(
  nucleus: TexMathAtomLayout,
  style: TexMathStyle,
  fontProfile: TexMathFontProfile,
  baseAtPt: TexLength
): { readonly shiftUp: TexLength; readonly shiftDown: TexLength } {
  if (nucleus.isCharacterNucleus || nucleus.scriptAttachment?.shiftBasis === "character") {
    return { shiftUp: texLength(0), shiftDown: texLength(0) };
  }
  return {
    shiftUp: texLength(roundTexPt(Math.max(
      0,
      nucleus.height - mathParameterToPt(fontProfile, "supDrop", scriptSizeStyle(style), baseAtPt)
    ))),
    shiftDown: texLength(roundTexPt(Math.max(
      0,
      nucleus.depth + mathParameterToPt(fontProfile, "subDrop", scriptSizeStyle(style), baseAtPt)
    ))),
  };
}

function superscriptMinimumShift(
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  cramped: boolean,
  baseAtPt: TexLength
): number {
  if (cramped) {
    return mathParameterToPt(fontProfile, "sup3", style, baseAtPt);
  }
  if (style === "display") {
    return mathParameterToPt(fontProfile, "sup1", style, baseAtPt);
  }
  return mathParameterToPt(fontProfile, "sup2", style, baseAtPt);
}

function mathParameterToPt(
  fontProfile: TexMathFontProfile,
  name:
    | "axisHeight"
    | "num1"
    | "num2"
    | "num3"
    | "denom1"
    | "denom2"
    | "delim1"
    | "delim2"
    | "sup1"
    | "sup2"
    | "sup3"
    | "sub1"
    | "sub2"
    | "supDrop"
    | "subDrop",
  style: TexMathStyle,
  baseAtPt: TexLength
): number {
  const symbols = fontProfile.resolveMathFont({
    family: "symbols",
    style,
    baseAtPt,
  });
  return tfmToPt(symbols, requiredFontdimen(symbols, mathParameterFontdimenName(name)));
}

function mathExtensionParameterToPt(
  fontProfile: TexMathFontProfile,
  name:
    | "defaultRuleThickness"
    | "bigOpSpacing1"
    | "bigOpSpacing2"
    | "bigOpSpacing3"
    | "bigOpSpacing4"
    | "bigOpSpacing5",
  style: TexMathStyle,
  baseAtPt: TexLength
): number {
  const extension = fontProfile.resolveMathFont({
    family: "extension",
    style,
    baseAtPt,
  });
  return tfmToPt(extension, requiredFontdimen(extension, mathExtensionParameterFontdimenName(name)));
}

function mathStyleParameterToPt(
  fontProfile: TexMathFontProfile,
  name: "stackNumUp" | "stackDenomDown" | "stackVGap",
  style: TexMathStyle,
  baseAtPt: TexLength
): number {
  return roundTexPt(fontProfile.parameters[name][style] * (baseAtPt / 10));
}

function mathExtensionParameterFontdimenName(
  name:
    | "defaultRuleThickness"
    | "bigOpSpacing1"
    | "bigOpSpacing2"
    | "bigOpSpacing3"
    | "bigOpSpacing4"
    | "bigOpSpacing5"
): string {
  return {
    defaultRuleThickness: "defaultrulethickness",
    bigOpSpacing1: "bigopspacing1",
    bigOpSpacing2: "bigopspacing2",
    bigOpSpacing3: "bigopspacing3",
    bigOpSpacing4: "bigopspacing4",
    bigOpSpacing5: "bigopspacing5",
  }[name];
}

function charHeightPlusDepth(
  font: ResolvedTexFont,
  metric: GeneratedTexCharMetric
): number {
  return tfmToPt(font, metric.height) + tfmToPt(font, metric.depth);
}

function mathXHeight(
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  baseAtPt: TexLength
): number {
  const symbols = fontProfile.resolveMathFont({
    family: "symbols",
    style,
    baseAtPt,
  });
  return tfmToPt(symbols, symbols.data.fontdimen.xheight);
}

function radicalInitialClearance(
  fontProfile: TexMathFontProfile,
  style: TexMathStyle,
  baseAtPt: TexLength,
  defaultRuleThickness: number
): number {
  if (style === "display") {
    return defaultRuleThickness + Math.abs(mathXHeight(fontProfile, style, baseAtPt)) / 4;
  }
  return defaultRuleThickness + Math.abs(defaultRuleThickness) / 4;
}

function leftRightDelimiterTarget(
  height: number,
  depth: number,
  axis: number
): number {
  const maxDistanceFromAxis = Math.max(height - axis, depth + axis);
  const factored = (Math.floor((maxDistanceFromAxis * TEX_SP_PER_PT) / 500) * TEX_DELIMITER_FACTOR) / TEX_SP_PER_PT;
  const shortfallAdjusted = 2 * maxDistanceFromAxis - TEX_DELIMITER_SHORTFALL_PT;
  return Math.max(factored, shortfallAdjusted);
}

function supStyle(style: TexMathStyle): TexMathStyle {
  return style === "text" || style === "display" ? "script" : "scriptscript";
}

function subStyle(style: TexMathStyle): TexMathStyle {
  return style === "text" || style === "display" ? "script" : "scriptscript";
}

function numeratorStyle(style: TexMathStyle): TexMathStyle {
  return style === "display" ? "text" : supStyle(style);
}

function denominatorStyle(style: TexMathStyle): TexMathStyle {
  return style === "display" ? "text" : subStyle(style);
}

function scriptSizeStyle(style: TexMathStyle): TexMathStyle {
  return style === "script" || style === "scriptscript" ? "scriptscript" : "script";
}

function delimiterSizeStyle(style: TexMathStyle): TexMathStyle {
  return style === "script" || style === "scriptscript" ? style : "text";
}

function mathParameterFontdimenName(
  name:
    | "axisHeight"
    | "num1"
    | "num2"
    | "num3"
    | "denom1"
    | "denom2"
    | "delim1"
    | "delim2"
    | "sup1"
    | "sup2"
    | "sup3"
    | "sub1"
    | "sub2"
    | "supDrop"
    | "subDrop"
): string {
  if (name === "axisHeight") {
    return "axisheight";
  }
  if (name === "supDrop") {
    return "supdrop";
  }
  if (name === "subDrop") {
    return "subdrop";
  }
  return name;
}

function requiredFontdimen(font: ResolvedTexFont, name: string): number {
  const value = font.data.fontdimen[name];
  if (value === undefined) {
    throw new Error(`Font '${font.id}' is missing required math fontdimen '${name}'.`);
  }
  return value;
}

function requiredCharMetric(
  font: ResolvedTexFont,
  code: number
): GeneratedTexCharMetric {
  const metric = font.data.chars[String(code)];
  if (!metric) {
    throw new Error(`Font '${font.id}' has no TeX math metric for code ${code}.`);
  }
  return metric;
}
