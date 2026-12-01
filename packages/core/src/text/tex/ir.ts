import { requireDefined } from "../../utils/invariants.js";
import { enumerateTemplateText } from "./enumerate-template.js";
import { requireArrayValue } from "../../utils/collections.js";
import { parseTexTabular, tabularGroup } from "./tabular/parser.js";
import type { TexTabular, TexTabularAssignmentFont, TexTabularRegisters } from "./tabular/types.js";
import { TreeFragment, type SyntaxNode, type SyntaxNodeRef, type Tree } from "@lezer/common";
import { freezeTexCacheValue, TexWeightedLruCache } from "./cache.js";
import {
  beamerDocumentParser,
  texFragmentParser,
} from "@tikz-editor/lezer-tex";
import type { ParagraphAlignment } from "../knuth-plass/alignment.js";
import { parseOptionListRaw } from "../../options/parse.js";
import type { OptionListAst } from "../../options/types.js";
import { parseLength } from "../../semantic/coords/parse-length.js";
import {
  parseTexDimensionExpression,
  parseTexDimensionText,
  type TexDimensionExpression,
} from "./dimensions.js";
import { normalizeColor, resolveDefineColorModel, type ColorAliasResolver } from "../../semantic/style/colors.js";
import { DEFAULT_TEXT_FONT_SIZE, FONT_SIZE_COMMAND_FACTORS } from "../../semantic/style/constants.js";
import {
  texHBoxOffsetY,
  texLength,
  type TexHBoxOffsetY,
  type TexLength,
} from "./coordinates.js";
import { scanTexRecovery, texVirtualCloserAt, type TexVirtualCloser } from "./recovery.js";
import {
  getRecoveredTexSyntaxIndex,
  getTexSyntaxIndex,
  matchTexSyntaxEnvironments,
  type TexSyntaxIndex,
  type TexSyntaxMatchedEnvironment,
} from "./syntax-index.js";

export type TexParagraphAlignment = ParagraphAlignment;
export type TexAlignmentProfile = "latex-declaration" | "latex-quote";
export type TexSpaceGlueProfile = "font" | "font-fixed" | "tikz-fixed";
export type TexFontFamily = "roman" | "sans" | "typewriter" | "normal";
export type TexFontSeries = "medium" | "bold";
export type TexFontShape = "upright" | "italic" | "slanted" | "small-caps";
export const SIMPLE_TEX_TEXT_BOX_COMMAND_NAMES = [
  "framebox",
  "fcolorbox",
  "colorbox",
  "makebox",
  "underline",
  "mbox",
  "fbox",
  "llap",
  "rlap",
] as const;
export type SimpleTexTextBoxCommandName = (typeof SIMPLE_TEX_TEXT_BOX_COMMAND_NAMES)[number];
export type SimpleTexTextBoxAlignment = "natural" | "left" | "center" | "right" | "stretch";
export const SIMPLE_TEX_DIMENSION_BOX_COMMAND_NAMES = [
  "hphantom",
  "vphantom",
  "phantom",
  "smash",
] as const;
export type SimpleTexDimensionBoxCommandName = (typeof SIMPLE_TEX_DIMENSION_BOX_COMMAND_NAMES)[number];
const TEX_GRAPHICS_BARE_NUMBER_UNIT_PT = 72.27 / 72;
export const SIMPLE_TEX_FONT_COMMAND_NAMES = [
  "textnormal",
  "textit",
  "textbf",
  "textmd",
  "textsl",
  "texttt",
  "textup",
  "textrm",
  "textsf",
  "textsc",
  "emph",
] as const;
export type SimpleTexFontCommandName = (typeof SIMPLE_TEX_FONT_COMMAND_NAMES)[number];
export const SIMPLE_TEX_FONT_DECLARATION_NAMES = [
  "normalfont",
  "bfseries",
  "mdseries",
  "rmfamily",
  "sffamily",
  "ttfamily",
  "itshape",
  "slshape",
  "upshape",
  "scshape",
  "it",
  "bf",
  "rm",
  "sf",
  "sl",
  "sc",
  "tt",
  "em",
  "boldmath",
  "unboldmath",
  // \sfcode assignments, local to the group as a font's are.
  "frenchspacing",
  "nonfrenchspacing",
] as const;
export type SimpleTexFontDeclarationName = (typeof SIMPLE_TEX_FONT_DECLARATION_NAMES)[number];
export type SimpleTexQuoteEnvironmentName = "quote" | "quotation" | "verse";
export type SimpleTexTrivlistEnvironmentName = "center" | "flushleft" | "flushright";
export type SimpleTexEnvironmentName =
  | SimpleTexQuoteEnvironmentName
  | SimpleTexTrivlistEnvironmentName
  | "itemize"
  | "enumerate"
  | "description"
  | "bibliography";
export type SimpleTexListKind = "itemize" | "enumerate" | "description" | "bibliography";
export type SimpleTexVerticalGlueCommandName =
  | "vspace"
  | "vskip"
  | "smallskip"
  | "medskip"
  | "bigskip"
  | "vfill"
  | "vfil"
  | "nointerlineskip";
export type SimpleTexBoxCommandName = "parbox" | "minipage";
export type SimpleTexBoxAlignment = "top" | "center" | "bottom";

export type SimpleTexScopePathRole =
  | {
      readonly kind: "quote";
      readonly depth: number;
      /** The environment's `\begin`: consecutive quotes are separate boxes. */
      readonly sourceStart?: number;
      /** verse: \leftmargin 1.5em wider, every paragraph outdented 1.5em. */
      readonly variant?: "quotation" | "verse";
      /** It begins in vertical mode (after \par, a blank line or another environment), not after text. */
      readonly verticalStart?: true;
      /** Text runs straight into it: the box is set in the line of that text's last word. */
      readonly attached?: true;
      /** An attached box text runs straight on after (`\end{quote}After`): that text goes on in its line. */
      readonly continued?: true;
    }
  | {
      readonly kind: "trivlist";
      readonly noParList?: boolean;
      readonly envName: SimpleTexTrivlistEnvironmentName;
      readonly depth: number;
      readonly alignment: TexParagraphAlignment;
    }
  | {
      readonly kind: "list";
      readonly sourceStart?: number;
      readonly listKind: SimpleTexListKind;
      readonly depth: number;
      readonly labelDepth: number;
      readonly fontSizePt?: TexLength;
      readonly ownLeftMarginEm: number;
      readonly totalLeftMarginEm: number;
    }
  | {
      readonly kind: "list-item";
      readonly listKind: SimpleTexListKind;
      readonly depth: number;
      readonly labelDepth: number;
      readonly itemIndex: number;
    };

export interface SimpleTexFontState {
  readonly family: TexFontFamily;
  readonly series: TexFontSeries;
  readonly shape: TexFontShape;
  /** Absolute TeX point size selected by an inline declaration. */
  readonly sizePt?: TexLength;
  readonly baselineSkipPt?: TexLength;
  /** Beamer replaces LaTeX's toggling emphasis command with a scoped itshape. */
  readonly emphasisStyle?: "latex" | "beamer";
  /** CSS color normalized from the xcolor spelling in the source. */
  readonly color?: string;
  readonly tabularRegisters?: TexTabularRegisters;
  /** `\boldmath` (`\mathversion{bold}`): math in the group uses the bold version. */
  readonly mathVersion?: "bold";
  /** A TS1 symbol's font: the family's TS1 face, where the profile has one (SimpleTexTextNode.textCompanion). */
  readonly textCompanion?: TexCompanionSymbol;
  /**
   * \frenchspacing (true: sentence punctuation's \sfcode is 1000, or with
   * amsmath amsgen.sty's 1006 to 1001; layout-inline-items.ts)
   * or \nonfrenchspacing (false), where the text selects one; otherwise the
   * profile's.
   */
  readonly frenchSpacing?: boolean;
}

interface SimpleTexSourceRange {
  readonly sourceStart: number;
  readonly sourceEnd: number;
}

export interface SimpleTexTextNode extends SimpleTexSourceRange {
  readonly kind: "text";
  readonly text: string;
  readonly breakAfterPenalty?: number;
  /**
   * The TeX-ligature input (`--`, `` ` ``, ...) a dash or quote came from. A
   * font loaded without TeX ligatures (Latin Modern Mono in tulmtt.fd) sets
   * these characters as typed.
   */
  readonly texLigatureSource?: string;
  /**
   * A TS1 (textcomp) symbol: \textquotesingle or \textasciigrave, which
   * LaTeX sets in the current family's TS1 face (its slot 39 or 96).
   */
  readonly textCompanion?: TexCompanionSymbol;
}

/**
 * The TS1 symbols the preview sets in TS1 faces: \textquotesingle (slot 39)
 * and \textasciigrave (slot 96); and \asciispace, `\char32` of the current
 * font (the visible space of \verb* and verbatim*), which a typewriter face
 * without that slot takes from cmtt, as LaTeX's \verbvisiblespace does.
 */
export type TexCompanionSymbol = "quotesingle" | "asciigrave" | "visiblespace";

export interface SimpleTexSpaceNode extends SimpleTexSourceRange {
  readonly kind: "space";
  readonly text: string;
  /** TeX's active `~` space: visible glue without a line-break opportunity. */
  readonly nonBreaking?: boolean;
  /** TeX's control space uses font space without punctuation's space factor. */
  readonly controlSpace?: boolean;
}

/**
 * Horizontal space in text: `\hspace{len}`, `\hspace*{len}`, `\quad`, `\,`.
 * The width keeps its font-relative units until the font is known.
 */
export interface SimpleTexHorizontalSkipNode extends SimpleTexSourceRange {
  readonly kind: "hskip";
  readonly text: string;
  readonly width: TexDimensionExpression;
  /** `\kern`-like: no line break is allowed at it (`\enspace`, `\,`). */
  readonly kern?: true;
  /** `\hspace*`: the space is a box and survives line breaks. */
  readonly star?: true;
  /** Infinite stretch (`\hfil`, `\hfill`, `\hspace{\stretch{n}}`): coefficient and order (1 fil, 2 fill, 3 filll). */
  readonly infiniteStretch?: { readonly coefficient: number; readonly order: 1 | 2 | 3 };
}

export interface SimpleTexCommentNode extends SimpleTexSourceRange {
  readonly kind: "comment";
  readonly text: string;
}

export interface SimpleTexLineBreakNode extends SimpleTexSourceRange {
  readonly kind: "line-break";
  readonly text: string;
  readonly lineLeading?: string;
  /** LaTeX `\linebreak[n]`; omitted for forced `\\` and `\newline`. */
  readonly priority?: 0 | 1 | 2 | 3 | 4;
  /**
   * A `\\` that is LaTeX's `\@centercr` ends the paragraph: the lines
   * before it take the baselineskip in force here, not the one at `\par`.
   */
  readonly paragraphEndBaselineSkip?: TexLength;
}

export interface SimpleTexMathNode extends SimpleTexSourceRange {
  readonly kind: "math";
  readonly text: string;
  readonly delimiter: "dollar" | "paren";
  readonly content: string;
  readonly contentStart: number;
  readonly contentEnd: number;
}

export const SIMPLE_TEX_DISPLAY_MATH_DELIMITERS = [
  "bracket",
  "double-dollar",
  "equation",
  "equation-star",
  "align",
  "align-star",
  "flalign",
  "flalign-star",
  "gather",
  "gather-star",
  "multline",
  "multline-star",
] as const;
export type SimpleTexDisplayMathDelimiter = (typeof SIMPLE_TEX_DISPLAY_MATH_DELIMITERS)[number];

export interface SimpleTexDisplayMathNode extends SimpleTexSourceRange {
  readonly kind: "display-math";
  readonly text: string;
  readonly delimiter: SimpleTexDisplayMathDelimiter;
  readonly content: string;
  readonly contentStart: number;
  readonly contentEnd: number;
}

export interface SimpleTexFontCommandNode extends SimpleTexSourceRange {
  readonly kind: "font-command";
  readonly text: string;
  readonly command: SimpleTexFontCommandName;
  readonly contentStart: number;
  readonly contentEnd: number;
  readonly children: readonly SimpleTexInlineNode[];
}

export interface SimpleTexFontDeclarationNode extends SimpleTexSourceRange {
  readonly kind: "font-declaration";
  readonly text: string;
  readonly command: SimpleTexFontDeclarationName;
}

export interface SimpleTexTabularNode extends SimpleTexSourceRange {
  readonly kind: "tabular";
  readonly text: string;
  readonly table: TexTabular;
}
export type SimpleTexTransformCommandName = "rotatebox" | "scalebox" | "resizebox" | "reflectbox";
export interface SimpleTexTransformNode extends SimpleTexSourceRange {
  readonly kind: "transform-box";
  readonly command: SimpleTexTransformCommandName;
  readonly text: string;
  readonly content: string;
  readonly contentStart: number;
  readonly contentEnd: number;
  readonly children: readonly SimpleTexNode[];
  readonly parameters:
    | { readonly kind: "rotate"; readonly angle: number; readonly options?: OptionListAst }
    | { readonly kind: "scale"; readonly x: number; readonly y: number }
    | { readonly kind: "resize"; readonly width: string; readonly height: string; readonly totalHeight: boolean };
}

export interface SimpleTexStyleDeclarationNode extends SimpleTexSourceRange {
  readonly kind: "style-declaration";
  readonly text: string;
  readonly sizePt?: TexLength;
  readonly baselineSkipPt?: TexLength;
  readonly restoreColor?: string | null;
  readonly restoreFontDeclarations?: readonly SimpleTexFontDeclarationName[];
  readonly sizeScope?: { readonly boundary: "begin" | "end"; readonly name: string };
  readonly sizeCommand?: string;
  readonly listRegisters?: Partial<Record<"topsep" | "partopsep" | "itemsep" | "parsep" | "parskip", string>>;
  readonly color?: string;
  readonly tabularRegisters?: TexTabularRegisters;
}

export interface SimpleTexColorCommandNode extends SimpleTexSourceRange {
  readonly kind: "color-command";
  readonly text: string;
  readonly color: string;
  readonly contentStart: number;
  readonly contentEnd: number;
  readonly children: readonly SimpleTexInlineNode[];
}

export interface SimpleTexGroupNode extends SimpleTexSourceRange {
  readonly kind: "group";
  readonly text: string;
  readonly contentStart: number;
  readonly contentEnd: number;
  readonly children: readonly SimpleTexInlineNode[];
}

export interface SimpleTexMBoxNode extends SimpleTexSourceRange {
  readonly kind: "mbox";
  readonly command: SimpleTexTextBoxCommandName;
  readonly text: string;
  readonly content: string;
  readonly contentStart: number;
  readonly contentEnd: number;
  readonly children: readonly SimpleTexInlineNode[];
  readonly boxWidth?: TexLength;
  readonly boxAlign?: SimpleTexTextBoxAlignment;
  /** Background and frame colors normalized from xcolor syntax. */
  readonly backgroundColor?: string;
  readonly frameColor?: string;
}

export interface SimpleTexRuleNode extends SimpleTexSourceRange {
  readonly kind: "rule";
  readonly text: string;
  readonly raise: TexHBoxOffsetY;
  readonly width: TexLength;
  readonly height: TexLength;
  /** A strut reserves the active baseline's height/depth without painting. */
  readonly strut?: true;
  readonly strutBaselineSkipPt?: TexLength;
}

export interface SimpleTexIncludeGraphicsNode extends SimpleTexSourceRange {
  readonly kind: "includegraphics";
  readonly text: string;
  readonly filename: string;
  readonly filenameStart: number;
  readonly filenameEnd: number;
  readonly options: SimpleTexGraphicsOptions;
}

export interface SimpleTexGraphicsOptions {
  readonly optionList?: OptionListAst;
  readonly width?: TexDimensionExpression;
  readonly height?: TexDimensionExpression;
  readonly scale?: number;
  readonly keepAspectRatio?: boolean;
  readonly page?: SimpleTexGraphicsPageOption;
  readonly trim?: SimpleTexGraphicsTrim;
  readonly viewport?: SimpleTexGraphicsViewport;
  readonly clip?: boolean;
  /** graphicx's draft key: a framed box with the file name instead of the image. */
  readonly draft?: boolean;
  /** graphicx reads these left to right: size keys before an angle size the
   * image itself, an angle and later keys transform the result. */
  readonly sizeKeys?: SimpleTexGraphicsSizeKey[];
  /** Applies to every angle, wherever it appears (\Gin@erotate expands late). */
  readonly origin?: string;
  /** Keys that change LaTeX's output but not the preview's, in source order. */
  readonly ignored?: SimpleTexGraphicsIgnoredKey[];
  readonly raw: string;
}

export type SimpleTexGraphicsIgnoredKey = {
  readonly key: string;
  readonly raw: string;
  readonly span: { readonly from: number; readonly to: number };
  /** unknown: keyval error; driver: rejected by pdftex.def/luatex.def;
   * invalid: a value the preview cannot read; undrawn: valid but not applied. */
  readonly reason: "unknown" | "driver" | "invalid" | "undrawn";
};

export type SimpleTexGraphicsSizeKey =
  /** `null` is graphicx's `!`: reset to the natural size. */
  | { readonly key: "width" | "height" | "totalheight"; readonly value: TexDimensionExpression | null }
  | { readonly key: "scale" | "angle"; readonly value: number };

export type SimpleTexGraphicsPageOption =
  | {
      readonly status: "valid";
      readonly pageNumber: number;
    }
  | {
      readonly status: "invalid";
      readonly raw: string;
      readonly reason: string;
    };

export interface SimpleTexGraphicsTrim {
  readonly left: TexLength;
  readonly bottom: TexLength;
  readonly right: TexLength;
  readonly top: TexLength;
}

export interface SimpleTexGraphicsViewport {
  readonly llx: TexLength;
  readonly lly: TexLength;
  readonly urx: TexLength;
  readonly ury: TexLength;
}

export interface SimpleTexRaiseBoxNode extends SimpleTexSourceRange {
  readonly kind: "raisebox";
  readonly text: string;
  readonly lift: TexHBoxOffsetY;
  /** Lift relative to the surrounding text size. */
  readonly relativeLiftEm?: number;
  /** Child font scale relative to the surrounding text size. */
  readonly childFontScale?: number;
  /**
   * `\textsuperscript`/`\textsubscript`: the content is set at `\sf@size`
   * and shifted by the text-style math parameters (latex.ltx).
   */
  readonly script?: "superscript" | "subscript";
  readonly boxHeight?: TexLength;
  readonly boxDepth?: TexLength;
  readonly content: string;
  readonly contentStart: number;
  readonly contentEnd: number;
  readonly children: readonly SimpleTexInlineNode[];
}

export interface SimpleTexDimensionBoxNode extends SimpleTexSourceRange {
  readonly kind: "dimension-box";
  readonly command: SimpleTexDimensionBoxCommandName;
  readonly text: string;
  readonly content: string;
  readonly contentStart: number;
  readonly contentEnd: number;
  readonly children: readonly SimpleTexInlineNode[];
}

export interface SimpleTexParagraphBreakNode extends SimpleTexSourceRange {
  readonly kind: "paragraph-break";
  readonly text: string;
  readonly breakKind: "control" | "blank-line";
}

export interface SimpleTexNoIndentNode extends SimpleTexSourceRange {
  readonly kind: "noindent";
  readonly text: string;
}

export interface SimpleTexAlignmentNode extends SimpleTexSourceRange {
  readonly kind: "alignment";
  readonly text: string;
  readonly alignment: TexParagraphAlignment;
  readonly alignmentProfile: TexAlignmentProfile;
}

export interface SimpleTexUnsupportedCommandNode extends SimpleTexSourceRange {
  readonly kind: "unsupported-command";
  readonly text: string;
}

export type SimpleTexLiteralReason =
  | "unsupported-command"
  | "unsupported-character"
  | "malformed-input"
  | "math-error";

export interface SimpleTexLiteralNode extends SimpleTexSourceRange {
  readonly kind: "literal";
  readonly text: string;
  readonly reason: SimpleTexLiteralReason;
  readonly detail?: string;
}

export interface SimpleTexEnvironmentBoundaryNode extends SimpleTexSourceRange {
  readonly kind: "environment-boundary";
  readonly text: string;
  readonly boundary: "begin" | "end";
  readonly name: SimpleTexEnvironmentName;
  readonly enumerateTemplate?: string;
}

export interface SimpleTexItemNode extends SimpleTexSourceRange {
  readonly kind: "item";
  readonly text: string;
  readonly labelNodes?: readonly SimpleTexInlineNode[];
  readonly labelSourceStart?: number;
  readonly labelSourceEnd?: number;
}

export interface SimpleTexVerticalGlueNode extends SimpleTexSourceRange {
  readonly kind: "vertical-glue";
  readonly text: string;
  readonly command: SimpleTexVerticalGlueCommandName;
  readonly size: TexLength;
  readonly relativeSize?: {
    readonly value: number;
    readonly unit: "em" | "ex";
  };
  readonly stretch?: TexLength;
  readonly shrink?: TexLength;
  readonly stretchOrder?: "normal" | "fil" | "fill" | "filll";
  readonly shrinkOrder?: "normal" | "fil" | "fill" | "filll";
}

export interface SimpleTexVerticalRuleNode extends SimpleTexSourceRange {
  readonly kind: "vertical-rule";
  readonly text: string;
  readonly width: TexLength;
  readonly height: TexLength;
  readonly depth: TexLength;
}

export interface SimpleTexPenaltyNode extends SimpleTexSourceRange {
  readonly kind: "penalty";
  readonly text: string;
  readonly penalty: number;
}

export interface SimpleTexBoxNode extends SimpleTexSourceRange {
  readonly kind: "box";
  readonly text: string;
  readonly command: SimpleTexBoxCommandName;
  readonly width: TexLength;
  readonly height?: TexLength;
  readonly alignment: SimpleTexBoxAlignment;
  readonly content: string;
  readonly contentStart: number;
  readonly contentEnd: number;
  readonly body: SimpleTexParagraphIr;
}

export type SimpleTexInlineNode =
  | SimpleTexTextNode
  | SimpleTexSpaceNode
  | SimpleTexHorizontalSkipNode
  | SimpleTexCommentNode
  | SimpleTexLineBreakNode
  | SimpleTexMathNode
  | SimpleTexTabularNode
  | SimpleTexTransformNode
  | SimpleTexFontCommandNode
  | SimpleTexFontDeclarationNode
  | SimpleTexStyleDeclarationNode
  | SimpleTexColorCommandNode
  | SimpleTexGroupNode
  | SimpleTexMBoxNode
  | SimpleTexRuleNode
  | SimpleTexIncludeGraphicsNode
  | SimpleTexRaiseBoxNode
  | SimpleTexDimensionBoxNode
  | SimpleTexLiteralNode;

export type SimpleTexControlNode =
  | SimpleTexParagraphBreakNode
  | SimpleTexDisplayMathNode
  | SimpleTexNoIndentNode
  | SimpleTexAlignmentNode
  | SimpleTexEnvironmentBoundaryNode
  | SimpleTexItemNode
  | SimpleTexVerticalGlueNode
  | SimpleTexVerticalRuleNode
  | SimpleTexPenaltyNode
  | SimpleTexBoxNode
  | SimpleTexUnsupportedCommandNode;

export type SimpleTexNode = SimpleTexInlineNode | SimpleTexControlNode;

export const SIMPLE_TEX_INLINE_NODE_KINDS = [
  "text",
  "space",
  "hskip",
  "comment",
  "line-break",
  "math",
  "tabular",
  "transform-box",
  "font-command",
  "font-declaration",
  "style-declaration",
  "color-command",
  "group",
  "mbox",
  "rule",
  "includegraphics",
  "raisebox",
  "dimension-box",
  "literal",
] as const satisfies readonly SimpleTexInlineNode["kind"][];

export const SIMPLE_TEX_CONTROL_NODE_KINDS = [
  "paragraph-break",
  "display-math",
  "noindent",
  "alignment",
  "environment-boundary",
  "item",
  "vertical-glue",
  "vertical-rule",
  "penalty",
  "box",
  "unsupported-command",
] as const satisfies readonly SimpleTexControlNode["kind"][];

type MissingSimpleTexInlineNodeKind = Exclude<
  SimpleTexInlineNode["kind"],
  (typeof SIMPLE_TEX_INLINE_NODE_KINDS)[number]
>;
type MissingSimpleTexControlNodeKind = Exclude<
  SimpleTexControlNode["kind"],
  (typeof SIMPLE_TEX_CONTROL_NODE_KINDS)[number]
>;
const SIMPLE_TEX_NODE_KIND_REGISTRY_IS_COMPLETE: [
  MissingSimpleTexInlineNodeKind,
  MissingSimpleTexControlNodeKind,
] extends [never, never] ? true : never = true;
void SIMPLE_TEX_NODE_KIND_REGISTRY_IS_COMPLETE;

export interface SimpleTexToken {
  readonly kind: "text" | "space" | "hskip" | "forced-break" | "penalty" | "math" | "mbox" | "rule" | "includegraphics" | "raisebox" | "dimension-box" | "tabular" | "transform-box";
  readonly text: string;
  readonly sourceStart: number;
  readonly sourceEnd: number;
  readonly table?: TexTabular;
  readonly transformBox?: SimpleTexTransformNode;
  readonly delimiter?: "dollar" | "paren";
  readonly content?: string;
  readonly contentStart?: number;
  readonly contentEnd?: number;
  readonly children?: readonly SimpleTexInlineNode[];
  readonly command?: SimpleTexTextBoxCommandName;
  readonly dimensionCommand?: SimpleTexDimensionBoxCommandName;
  readonly boxWidth?: TexLength;
  readonly boxAlign?: SimpleTexTextBoxAlignment;
  readonly backgroundColor?: string;
  readonly frameColor?: string;
  readonly ruleRaise?: TexHBoxOffsetY;
  readonly ruleWidth?: TexLength;
  readonly ruleHeight?: TexLength;
  readonly ruleStrutBaselineSkipPt?: TexLength;
  readonly ruleIsStrut?: true;
  readonly graphicsFilename?: string;
  readonly graphicsFilenameStart?: number;
  readonly graphicsFilenameEnd?: number;
  readonly graphicsOptions?: SimpleTexGraphicsOptions;
  readonly lift?: TexHBoxOffsetY;
  readonly relativeLiftEm?: number;
  readonly childFontScale?: number;
  readonly script?: "superscript" | "subscript";
  readonly boxHeight?: TexLength;
  readonly boxDepth?: TexLength;
  readonly lineLeading?: string;
  readonly penalty?: number;
  readonly fontState: SimpleTexFontState;
  readonly nonBreaking?: boolean;
  readonly controlSpace?: boolean;
  readonly skipWidth?: TexDimensionExpression;
  readonly skipKern?: true;
  readonly skipStar?: true;
  readonly skipInfiniteStretch?: { readonly coefficient: number; readonly order: 1 | 2 | 3 };
  readonly italicCorrectionAfter?: boolean;
  /** An inner font command committed its correction before an enclosing group closed. */
  readonly italicCorrectionUnconditional?: boolean;
  readonly literal?: SimpleTexTokenLiteralInfo;
  /** See SimpleTexTextNode.texLigatureSource. */
  readonly texLigatureSource?: string;
}

export interface SimpleTexTokenLiteralInfo {
  readonly reason: SimpleTexLiteralReason;
  readonly detail?: string;
}

export interface SimpleTexParagraphBlock {
  /** Active font quad when TeX measures the line before a display. */
  readonly preDisplayFontSizePt?: TexLength;
  /** Active list identities, including ancestors flattened out of scopePath. */
  readonly listSourceStarts?: readonly number[];
  readonly hasTrivlistLabel?: boolean;
  readonly explicitFontSize?: boolean;
  readonly explicitBaselineSkip?: boolean;
  /** List-scoped declarations inherited before this source-owned paragraph. */
  readonly inheritedFontState?: Partial<SimpleTexFontState>;
  readonly inheritedFontDeclarations?: readonly SimpleTexFontDeclarationName[];
  readonly text: string;
  readonly sourceStart: number;
  readonly sourceEnd: number;
  readonly nodes: readonly SimpleTexInlineNode[];
  readonly fontSizePt?: TexLength;
  readonly baselineSkip?: TexLength;
  /**
   * `\baselineskip` when the first TeX paragraph ends. In centered and
   * ragged scopes `\\` is `\par`, so a size group closed before the block's
   * end still sets the interline glue above its first line.
   */
  readonly startingBaselineSkip?: TexLength;
  /**
   * LaTeX lowers `\vspace` encountered in horizontal mode to `\vadjust`.
   * Keep those adjustments attached to the unbroken paragraph so line
   * breaking remains independent from vertical-list placement.
   */
  readonly verticalAdjustments?: readonly SimpleTexVerticalGlueBlockItem[];
  readonly noIndent: boolean;
  readonly startsAfterExplicitPar?: boolean;
  readonly firstLineIndentEm?: number;
  /** A source space retained when horizontal mode resumes after display math. */
  readonly leadingInterwordSpace?: boolean;
  readonly quotationItemFirstParagraph?: boolean;
  readonly alignment?: TexParagraphAlignment;
  readonly alignmentProfile?: TexAlignmentProfile;
  readonly quoteDepth: number;
  /** Paragraph registers restored by an ordinary brace group. An empty
   * state restores the enclosing layout's ambient alignment. */
  readonly alignmentGroupState?: {
    readonly alignment?: TexParagraphAlignment;
    readonly alignmentProfile?: TexAlignmentProfile;
  };
  readonly quotationDepth: number;
  readonly ancestorListLabels?: readonly SimpleTexListContext[];
  readonly listContext?: SimpleTexListContext;
  readonly scopePath?: readonly SimpleTexScopePathRole[];
}

export interface SimpleTexParagraphBlockItem {
  readonly kind: "paragraph";
  readonly blockIndex: number;
  readonly block: SimpleTexParagraphBlock;
}

export interface SimpleTexVerticalGlueBlockItem extends SimpleTexSourceRange {
  readonly kind: "vertical-glue";
  readonly text: string;
  readonly command: SimpleTexVerticalGlueCommandName;
  readonly size: TexLength;
  readonly relativeSize?: {
    readonly value: number;
    readonly unit: "em" | "ex";
  };
  readonly stretch?: TexLength;
  readonly shrink?: TexLength;
  readonly stretchOrder?: "normal" | "fil" | "fill" | "filll";
  readonly shrinkOrder?: "normal" | "fil" | "fill" | "filll";
  readonly quoteDepth: number;
  readonly listScope?: SimpleTexListScope;
  readonly scopePath?: readonly SimpleTexScopePathRole[];
}

export interface SimpleTexVerticalRuleBlockItem extends SimpleTexSourceRange {
  readonly kind: "vertical-rule";
  readonly text: string;
  readonly width: TexLength;
  readonly height: TexLength;
  readonly depth: TexLength;
  readonly quoteDepth: number;
  readonly listScope?: SimpleTexListScope;
  readonly scopePath?: readonly SimpleTexScopePathRole[];
}

export interface SimpleTexPenaltyBlockItem extends SimpleTexSourceRange {
  readonly kind: "penalty";
  readonly text: string;
  readonly penalty: number;
  readonly quoteDepth: number;
  readonly listScope?: SimpleTexListScope;
  readonly scopePath?: readonly SimpleTexScopePathRole[];
}

export interface SimpleTexPlaceholderBlockItem extends SimpleTexSourceRange {
  readonly kind: "placeholder";
  readonly text: string;
  readonly reason: string;
  readonly quoteDepth: number;
  readonly listScope?: SimpleTexListScope;
  readonly scopePath?: readonly SimpleTexScopePathRole[];
}

export interface SimpleTexDisplayMathState {
  readonly startsAfterExplicitPar?: boolean;
  readonly fontSizePt?: TexLength;
  readonly baselineSkip?: TexLength;
  /** Only class size commands that assign display registers replace this state. */
  readonly displaySkipCommand?: "normalsize" | "small" | "footnotesize";
  readonly normalFontSizePt?: TexLength;
}

export interface SimpleTexDisplayMathBlockItem extends SimpleTexSourceRange, SimpleTexDisplayMathState {
  readonly kind: "display-math";
  readonly text: string;
  readonly delimiter: SimpleTexDisplayMathDelimiter;
  readonly content: string;
  readonly contentStart: number;
  readonly contentEnd: number;
  readonly quoteDepth: number;
  readonly listScope?: SimpleTexListScope;
  readonly scopePath?: readonly SimpleTexScopePathRole[];
}

export interface SimpleTexBoxBlockItem extends SimpleTexSourceRange {
  /** Labels still pending on entry, whether or not this box consumes them. */
  readonly pendingItemLabels?: readonly SimpleTexListContext[];
  readonly consumedItemLabels?: readonly SimpleTexListContext[];
  readonly kind: "box";
  readonly text: string;
  readonly command: SimpleTexBoxCommandName;
  readonly width: TexLength;
  readonly height?: TexLength;
  readonly alignment: SimpleTexBoxAlignment;
  readonly contentStart: number;
  readonly contentEnd: number;
  readonly quoteDepth: number;
  readonly listScope?: SimpleTexListScope;
  readonly scopePath?: readonly SimpleTexScopePathRole[];
  readonly items: readonly SimpleTexBlockItem[];
}

export interface SimpleTexListScope {
  readonly kind: SimpleTexListKind;
  readonly depth: number;
  readonly labelDepth: number;
  readonly itemIndex: number;
  readonly ownLeftMarginEm: number;
  readonly totalLeftMarginEm: number;
}

export type SimpleTexBlockItem =
  | SimpleTexParagraphBlockItem
  | SimpleTexVerticalGlueBlockItem
  | SimpleTexVerticalRuleBlockItem
  | SimpleTexPenaltyBlockItem
  | SimpleTexDisplayMathBlockItem
  | SimpleTexBoxBlockItem
  | SimpleTexPlaceholderBlockItem;

export interface SimpleTexListContext {
  /** Deferred label transferred from a surrounding minipage scope. */
  readonly inherited?: boolean;
  readonly originalItemCommandSpan?: { readonly start: number; readonly end: number };
  /** Itemize/enumerate nesting excludes descriptions (Beamer \@itemdepth). */
  readonly fontDepth?: number;
  readonly labelFontSizePt?: TexLength;
  readonly enumerateTemplate?: string;
  readonly enumerateCounters?: readonly number[];
  /** Distinguishes adjacent authored lists with the same kind and depth. */
  readonly listStart?: number;
  readonly kind: SimpleTexListKind;
  readonly depth: number;
  readonly labelDepth: number;
  readonly itemIndex: number;
  /** Enumerate's counter advances only for items without an authored label. */
  readonly labelCounter?: number;
  /** Authored item command owning both generated and custom labels. */
  readonly itemCommandSpan?: { readonly start: number; readonly end: number };
  readonly ownLeftMarginEm: number;
  readonly totalLeftMarginEm: number;
  readonly showLabel: boolean;
  readonly label?: SimpleTexListLabel;
  readonly fontSizePt?: TexLength;
  readonly spacing?: Partial<Record<"topsep" | "partopsep" | "itemsep" | "parsep" | "parskip", { readonly sizePt: number; readonly stretchPt: number; readonly shrinkPt: number }>>;
}

export interface SimpleTexListLabel {
  readonly nodes: readonly SimpleTexInlineNode[];
  readonly sourceStart: number;
  readonly sourceEnd: number;
}

export interface SimpleTexParagraphSegment {
  readonly text: string;
  readonly sourceStart: number;
  readonly sourceEnd: number;
  readonly nodes: readonly SimpleTexInlineNode[];
  readonly noIndent: boolean;
  readonly firstLineIndentEm?: number;
  readonly leadingInterwordSpace?: boolean;
  readonly quotationItemFirstParagraph?: boolean;
  readonly forcedBreakAfter?: {
    readonly sourceOffset: number;
    readonly lineLeading?: string;
    /** SimpleTexLineBreakNode.paragraphEndBaselineSkip. */
    readonly baselineSkip?: TexLength;
  };
}

export interface SimpleTexSegmentInput {
  readonly explicitFontSize?: boolean;
  readonly explicitBaselineSkip?: boolean;
  readonly inheritedFontState?: Partial<SimpleTexFontState>;
  readonly inheritedFontDeclarations?: readonly SimpleTexFontDeclarationName[];
  readonly text: string;
  readonly sourceSpan: {
    readonly start: number;
    readonly end: number;
  };
  readonly nodes: readonly SimpleTexInlineNode[];
  readonly noIndent: boolean;
  readonly listContext?: SimpleTexListContext;
  readonly startsAfterExplicitPar?: boolean;
  readonly firstLineIndentEm?: number;
  readonly leadingInterwordSpace?: boolean;
  readonly quotationItemFirstParagraph?: boolean;
  readonly quoteDepth: number;
  readonly quotationDepth?: number;
  readonly scopePath?: readonly SimpleTexScopePathRole[];
}

export interface SimpleTexListItemTopology {
  /** The `\item` token, including an optional `[label]` and trailing spaces. */
  readonly commandSpan: SimpleTexTopologySpan;
  /** Content of the optional `[label]` argument, when present. */
  readonly labelSpan?: SimpleTexTopologySpan;
  /**
   * Item body: first content offset (after the command and any space/prefix
   * nodes) through the next structural token (`\item` or `\end`) of the
   * owning environment. Empty items have `from === to`.
   */
  readonly contentSpan: SimpleTexTopologySpan;
  /** One-based ordinal within the owning environment. */
  readonly itemIndex: number;
}

export interface SimpleTexTopologySpan {
  readonly from: number;
  readonly to: number;
}

/**
 * A list environment the block scan matched, with the source facts
 * structural editing needs. Retained at parse time so downstream editors
 * never re-interpret `\item` topology from raw source.
 */
export interface SimpleTexListTopology {
  readonly name: SimpleTexListKind;
  /** The `\begin{...}` boundary token. */
  readonly beginSpan: SimpleTexTopologySpan;
  /** The `\end{...}` boundary token. */
  readonly endSpan: SimpleTexTopologySpan;
  /** One-based nesting depth among list environments in this chunk. */
  readonly depth: number;
  readonly items: readonly SimpleTexListItemTopology[];
}

export interface SimpleTexParagraphBlockScanResult {
  readonly blocks: readonly SimpleTexParagraphBlock[];
  readonly items: readonly SimpleTexBlockItem[];
  readonly partialFallbackSupported: boolean;
  readonly unsupportedCommand: boolean;
  /** List environments the scan closed, in source order; absent when the scan aborted. */
  readonly listStructure?: readonly SimpleTexListTopology[];
}

export interface SimpleTexParagraphIr {
  readonly kind: "simple-tex-paragraph";
  readonly nodes: readonly SimpleTexNode[];
  readonly blocks: readonly SimpleTexParagraphBlock[];
  readonly items: readonly SimpleTexBlockItem[];
  readonly partialFallbackSupported: boolean;
  readonly unsupportedCommand: boolean;
  readonly listStructure?: readonly SimpleTexListTopology[];
}

export interface SimpleTexParagraphAnalysis {
  readonly ir: SimpleTexParagraphIr | null;
  readonly fallbackReason: string | null;
}

export interface SimpleTexGraphicsResource {
  readonly kind: "graphics";
  readonly filename: string;
  readonly filenameStart: number;
  readonly filenameEnd: number;
  readonly sourceStart: number;
  readonly sourceEnd: number;
  readonly options: SimpleTexGraphicsOptions;
}

export interface SimpleTexResourceManifest {
  readonly graphics: readonly SimpleTexGraphicsResource[];
}

interface SimpleTexIrOptions {
  readonly parindent?: TexLength;
  readonly tikzTextWidthNode?: boolean;
}

const unsupportedDirectTextCharPattern = /[&_^~#%]/;
const lineLeadingOptionPattern =
  /^\[\s*[-+]?(?:\d+(?:\.\d*)?|\.\d+)\s*(?:pt|pc|in|bp|cm|mm|dd|cc|sp|em|ex|mu)\s*\]/i;
const texLengthPattern =
  String.raw`[-+]?(?:\d+(?:\.\d*)?|\.\d+)\s*(?:pt|pc|in|bp|cm|mm|dd|cc|sp|em|ex|mu)`;
const vskipGluePattern = new RegExp(
  String.raw`^\\vskip\s*(${texLengthPattern})(?:\s+plus\s+(${texLengthPattern}))?(?:\s+minus\s+(${texLengthPattern}))?`,
  "i"
);

function parseTexSemanticLength(text: string): TexLength | null {
  const value = parseLength(text, "pt");
  return value === null ? null : texLength(value);
}

export const latexArticleQuotationFirstLineIndentEm = 1.5;
const defaultSimpleTexFontState: SimpleTexFontState = {
  family: "roman",
  series: "medium",
  shape: "upright",
};

const luaLatexNormalFontState: SimpleTexFontState = {
  family: "normal",
  series: "medium",
  shape: "upright",
};
export const articleListLeftMarginEmByDepth = [2.5, 2.2, 1.87, 1.7, 1, 1] as const;
const simpleTexMathBySyntaxIndex = new WeakMap<
  TexSyntaxIndex,
  ReadonlyMap<number, SimpleTexMathNode | SimpleTexDisplayMathNode>
>();
const paragraphIrCache = new TexWeightedLruCache<string, SimpleTexParagraphIr>(512, 2 * 1024 * 1024);
const paragraphIrSeen = new TexWeightedLruCache<string, true>(1024, 512 * 1024);
const PARAGRAPH_IR_MAX_SOURCE_LENGTH = 16384;

/**
 * A parbox/minipage body starts at the surrounding text's size; its IR is
 * built during the enclosing parse, so the enclosing size options are
 * published here for the duration of that synchronous call.
 */
let activeBoxInheritedOptions: Pick<SimpleTexParagraphIrOptions, "fontSizePt" | "baselineSkipPt" | "namedFontSizes"> | undefined;

export interface SimpleTexParagraphIrOptions {
  readonly boxesClearingPendingItemLabels?: readonly number[];
  readonly inheritedItemLabels?: readonly SimpleTexListContext[];
  readonly listBodyFontSizes?: readonly (number | undefined)[];
  readonly listBodyBaselineSkips?: readonly (number | undefined)[];
  readonly listBodyDisplaySkipCommands?: readonly (SimpleTexDisplayMathState["displaySkipCommand"] | undefined)[];
  readonly groupListItemBodies?: boolean;
  readonly enumerateMiniTemplates?: boolean;
  readonly fontSizePt?: number;
  readonly baselineSkipPt?: number;
  readonly namedFontSizes?: Readonly<Record<string, { readonly sizePt: number; readonly baselineSkipPt: number }>>;
  readonly listLeftMarginEmByDepth?: readonly number[];
  /** Margins of generated Beamer bibliography lists, keyed by layout source start. */
  readonly bibliographyMargins?: ReadonlyMap<number, number>;
  /** Beamer's description label column (TexListLayoutProfile.descriptionLabelWidthPt). */
  readonly descriptionLabelWidthPt?: number;
  /** The font whose em list registers are given in (TexListLayoutProfile.dimensionFontSizePt). */
  readonly listDimensionFontSizePt?: number;
  /** `\labelsep` in em of that font (TexListLayoutProfile.labelSepEm). */
  readonly listLabelSepEm?: number;
  /** Description columns set by a list's widest label (`\begin{description}[Longest]`), keyed by its source start. */
  readonly descriptionLabelWidths?: ReadonlyMap<number, number>;
  /** Identifies all color alias results; change this when any alias changes. */
  readonly colorResolverCacheKey?: string;
  /**
   * `\\` is LaTeX's `\@centercr` everywhere (beamer.cls installs `\raggedright`
   * for the whole document): it ends the paragraph, so the glue above a
   * paragraph's first line takes the baselineskip in force at its first `\\`.
   */
  readonly forcedBreaksEndParagraphs?: boolean;
  /**
   * With groupListItemBodies: the source offsets of the items that do not
   * group their body. Beamer's actionenv opens only for an item with an
   * overlay specification (its own or its list's default). Omitted: every
   * item does.
   */
  readonly ungroupedListItems?: readonly number[];
}

export function getSimpleTexFallbackReason(text: string, width: number): string | null {
  return analyzeSimpleTexParagraph(text, width).fallbackReason;
}

export function analyzeSimpleTexParagraph(
  text: string,
  width: number,
  resolveColorAlias?: ColorAliasResolver,
  options?: SimpleTexParagraphIrOptions
): SimpleTexParagraphAnalysis {
  if (!Number.isFinite(width) || width <= 0) {
    return {
      ir: null,
      fallbackReason: "Paragraph width must be positive.",
    };
  }
  const ir = buildSimpleTexParagraphIr(text, resolveColorAlias, options);
  if (ir.unsupportedCommand) {
    return {
      ir,
      fallbackReason: "Paragraph contains TeX syntax that is not supported by the simple text path.",
    };
  }
  for (let index = 0; index < text.length; index++) {
    const codePoint = text.codePointAt(index);
    if (codePoint === undefined) {
      continue;
    }
    if (codePoint < 0x20 && codePoint !== 0x09 && codePoint !== 0x0a && codePoint !== 0x0d) {
      return {
        ir,
        fallbackReason: `Paragraph contains unsupported OT1 character U+${codePoint.toString(16).toUpperCase()}.`,
      };
    }
  }
  return { ir, fallbackReason: null };
}

export function parseSimpleTexParagraphIr(
  text: string,
  resolveColorAlias?: ColorAliasResolver,
  options?: SimpleTexParagraphIrOptions
): SimpleTexParagraphIr {
  return buildSimpleTexParagraphIr(text, resolveColorAlias, options);
}

export interface SimpleTexSourceProjectionPolicy {
  readonly removeLineBreaks?: boolean;
  readonly removeControlParagraphBreaks?: boolean;
}

export function simpleTexSourceHasLineBreak(text: string): boolean {
  // These are the three command spellings accepted by scanSimpleTexLineBreak.
  // A possible match still goes through the IR to exclude math and comments.
  if (
    !text.includes("\\\\") &&
    !text.includes("\\newline") &&
    !text.includes("\\linebreak")
  ) {
    return false;
  }
  return collectSimpleTexPolicyRanges(
    parseSimpleTexParagraphIr(text).nodes,
    "line-break"
  ).length > 0;
}

export function splitSimpleTexSourceAtLineBreaks(text: string): string[] {
  const ranges = collectSimpleTexPolicyRanges(
    parseSimpleTexParagraphIr(text).nodes,
    "line-break"
  );
  if (ranges.length === 0) {
    return [text];
  }
  const parts: string[] = [];
  let cursor = 0;
  for (const range of mergeSimpleTexSourceRanges(ranges)) {
    parts.push(text.slice(cursor, range.start));
    cursor = range.end;
  }
  parts.push(text.slice(cursor));
  return parts;
}

export function projectSimpleTexSourceByPolicy(
  text: string,
  policy: SimpleTexSourceProjectionPolicy
): string {
  const ir = parseSimpleTexParagraphIr(text);
  const ranges = [
    ...(policy.removeLineBreaks
      ? collectSimpleTexPolicyRanges(ir.nodes, "line-break")
      : []),
    ...(policy.removeControlParagraphBreaks
      ? collectSimpleTexPolicyRanges(ir.nodes, "control-paragraph-break")
      : []),
  ];
  if (ranges.length === 0) {
    return text;
  }
  let result = "";
  let cursor = 0;
  for (const range of mergeSimpleTexSourceRanges(ranges)) {
    result += text.slice(cursor, range.start);
    cursor = range.end;
  }
  return result + text.slice(cursor);
}

interface SimpleTexPolicySourceRange {
  readonly start: number;
  readonly end: number;
}

type SimpleTexPolicyTarget = "line-break" | "control-paragraph-break";

function collectSimpleTexPolicyRanges(
  nodes: readonly SimpleTexNode[],
  target: SimpleTexPolicyTarget,
  ranges: SimpleTexPolicySourceRange[] = []
): SimpleTexPolicySourceRange[] {
  for (const [index, node] of nodes.entries()) {
    const matches =
      (target === "line-break" && node.kind === "line-break") ||
      (target === "control-paragraph-break" &&
        node.kind === "paragraph-break" &&
        node.breakKind === "control");
    if (matches) {
      const previous = nodes[index - 1];
      const next = nodes[index + 1];
      ranges.push({
        start:
          target === "line-break" && previous?.kind === "space"
            ? previous.sourceStart
            : node.sourceStart,
        end: next?.kind === "space" ? next.sourceEnd : node.sourceEnd,
      });
    }
    if (
      node.kind === "font-command" ||
      node.kind === "color-command" ||
      node.kind === "group" ||
      node.kind === "mbox" ||
      node.kind === "transform-box" ||
      node.kind === "raisebox" ||
      node.kind === "dimension-box"
    ) {
      collectSimpleTexPolicyRanges(node.children, target, ranges);
    } else if (node.kind === "item" && node.labelNodes) {
      collectSimpleTexPolicyRanges(node.labelNodes, target, ranges);
    } else if (node.kind === "box") {
      collectSimpleTexPolicyRanges(node.body.nodes, target, ranges);
    }
  }
  return ranges;
}

function mergeSimpleTexSourceRanges(
  ranges: readonly SimpleTexPolicySourceRange[]
): readonly SimpleTexPolicySourceRange[] {
  const sorted = [...ranges].sort(
    (left, right) => left.start - right.start || left.end - right.end
  );
  const merged: SimpleTexPolicySourceRange[] = [];
  for (const range of sorted) {
    const previous = merged.at(-1);
    if (previous && range.start <= previous.end) {
      merged[merged.length - 1] = {
        start: previous.start,
        end: Math.max(previous.end, range.end),
      };
    } else {
      merged.push(range);
    }
  }
  return merged;
}

/**
 * Scan arbitrary TeX/TikZ document source with the same command frontend that
 * builds paragraph IR and expose its source-backed resource references.
 * Consumers must use this manifest rather than recognizing resource commands
 * independently from raw source.
 */
export function analyzeSimpleTexResources(
  text: string
): SimpleTexResourceManifest {
  const graphics: SimpleTexGraphicsResource[] = [];
  // An absence check belongs to the resource frontend; possible occurrences
  // still go through the grammar, including comments and opaque environments.
  if (!text.includes("\\includegraphics")) return { graphics };
  // Resource discovery is a document-level superset operation: Beamer's
  // overlay-qualified \includegraphics form must remain discoverable while
  // all actual command and argument boundaries still come from the CST.
  if (text.length < LARGE_RESOURCE_TEXT) {
    getTexSyntaxIndex(text, beamerDocumentParser).tree.iterate({
      enter(node) {
        if (node.name !== "IncludeGraphicsCommand") {
          return;
        }
        const graphicsNode = simpleTexGraphicsNodeFromSyntax(text, node);
        if (graphicsNode) {
          graphics.push(simpleTexGraphicsResourceFromNode(graphicsNode));
        }
        return false;
      },
    });
    return { graphics };
  }
  // Documents are rescanned on every edit (and drag frame), and a full parse of
  // a long paper takes ~100 ms: reparse from the previous document's tree, and
  // visit the tree only where the command's name occurs.
  const tree = resourceDocumentTree(text);
  let coveredTo = -1;
  for (let at = text.indexOf("\\includegraphics"); at >= 0; at = text.indexOf("\\includegraphics", at + 1)) {
    if (at < coveredTo) continue;
    let node: SyntaxNode | null = tree.resolveInner(at, 1);
    while (node && !(node.name === "IncludeGraphicsCommand" && node.from === at)) {
      node = node.from === at ? node.parent : null;
    }
    if (!node) continue;
    coveredTo = node.to;
    const graphicsNode = simpleTexGraphicsNodeFromSyntax(text, node);
    if (graphicsNode) {
      graphics.push(simpleTexGraphicsResourceFromNode(graphicsNode));
    }
  }
  return { graphics };
}

const LARGE_RESOURCE_TEXT = 4096;
let lastResourceDocument: { readonly text: string; readonly tree: Tree } | null = null;

function resourceDocumentTree(text: string): Tree {
  const previous = lastResourceDocument;
  if (previous?.text === text) return previous.tree;
  let fragments: readonly TreeFragment[] | undefined;
  if (previous) {
    let from = 0;
    const limit = Math.min(previous.text.length, text.length);
    while (from < limit && previous.text.charCodeAt(from) === text.charCodeAt(from)) from++;
    let toA = previous.text.length;
    let toB = text.length;
    while (toA > from && toB > from && previous.text.charCodeAt(toA - 1) === text.charCodeAt(toB - 1)) {
      toA--;
      toB--;
    }
    fragments = TreeFragment.applyChanges(TreeFragment.addTree(previous.tree), [{ fromA: from, toA, fromB: from, toB }]);
  }
  const tree = beamerDocumentParser.parse(text, fragments);
  lastResourceDocument = { text, tree };
  return tree;
}

function simpleTexGraphicsNodeFromSyntax(
  text: string,
  syntax: SyntaxNodeRef
): SimpleTexIncludeGraphicsNode | null {
  const [option, upper] = syntax.node.getChildren("OptionalArgument");
  const filenameGroup = syntax.node.getChild("Group");
  if (
    !filenameGroup ||
    text[filenameGroup.from] !== "{" ||
    text[filenameGroup.to - 1] !== "}"
  ) {
    return null;
  }

  const filenameStart = filenameGroup.from + 1;
  const filenameEnd = filenameGroup.to - 1;
  const optionList =
    option &&
    text[option.from] === "[" &&
    text[option.to - 1] === "]"
      ? parseOptionListRaw(text.slice(option.from, option.to), option.from)
      : undefined;

  return {
    kind: "includegraphics",
    text: text.slice(syntax.from, syntax.to),
    filename: text.slice(filenameStart, filenameEnd).trim(),
    filenameStart,
    filenameEnd,
    options: option && upper
      ? parseSimpleTexGraphicsCornerOptions(text.slice(option.from + 1, option.to - 1), text.slice(upper.from + 1, upper.to - 1), syntax.node.getChild("Star") !== null)
      : parseSimpleTexGraphicsOptions(optionList, syntax.node.getChild("Star") !== null),
    sourceStart: syntax.from,
    sourceEnd: syntax.to,
  };
}

export function collectSimpleTexResourceManifest(
  ir: SimpleTexParagraphIr
): SimpleTexResourceManifest {
  const graphics: SimpleTexGraphicsResource[] = [];
  collectSimpleTexGraphicsResourcesFromNodes(ir.nodes, graphics);
  return { graphics };
}

function collectSimpleTexGraphicsResourcesFromNodes(
  nodes: readonly SimpleTexNode[],
  graphics: SimpleTexGraphicsResource[]
): void {
  for (const node of nodes) {
    if (node.kind === "includegraphics") {
      graphics.push(simpleTexGraphicsResourceFromNode(node));
      continue;
    }
    if (
      node.kind === "font-command" ||
      node.kind === "color-command" ||
      node.kind === "group" ||
      node.kind === "mbox" ||
      node.kind === "transform-box" ||
      node.kind === "raisebox" ||
      node.kind === "dimension-box"
    ) {
      collectSimpleTexGraphicsResourcesFromNodes(node.children, graphics);
      continue;
    }
    if (node.kind === "item" && node.labelNodes) {
      collectSimpleTexGraphicsResourcesFromNodes(node.labelNodes, graphics);
      continue;
    }
    if (node.kind === "box") {
      collectSimpleTexGraphicsResourcesFromNodes(node.body.nodes, graphics);
    }
  }
}

function simpleTexGraphicsResourceFromNode(
  node: SimpleTexIncludeGraphicsNode
): SimpleTexGraphicsResource {
  return {
    kind: "graphics",
    filename: node.filename,
    filenameStart: node.filenameStart,
    filenameEnd: node.filenameEnd,
    sourceStart: node.sourceStart,
    sourceEnd: node.sourceEnd,
    options: node.options,
  };
}

export function parseSimpleTexInlineNodes(
  text: string,
  sourceOffset = 0
): { readonly nodes: readonly SimpleTexInlineNode[]; readonly unsupportedCommand: boolean } {
  const scan = scanSimpleTexIrNodes(text, sourceOffset);
  return {
    nodes: scan.nodes.filter(isSimpleTexInlineNode),
    unsupportedCommand: scan.unsupportedCommand || !scan.nodes.every(isSimpleTexInlineNode),
  };
}

function buildSimpleTexParagraphIr(
  text: string,
  resolveColorAlias?: ColorAliasResolver,
  options?: SimpleTexParagraphIrOptions
): SimpleTexParagraphIr {
  // A bare resolver can change its answers without changing its identity.
  // Only versioned resolvers and finite, value-keyed list settings are shared.
  const cacheable = text.length <= PARAGRAPH_IR_MAX_SOURCE_LENGTH &&
    (!resolveColorAlias || options?.colorResolverCacheKey !== undefined) &&
    (!options?.listLeftMarginEmByDepth || options.listLeftMarginEmByDepth.every(Number.isFinite)) &&
    [...(options?.bibliographyMargins?.values() ?? [])].every(Number.isFinite) &&
    [...(options?.descriptionLabelWidths?.values() ?? [])].every(Number.isFinite);
  const key = cacheable
    ? JSON.stringify([
      text,
      resolveColorAlias ? options?.colorResolverCacheKey : null,
      options?.listLeftMarginEmByDepth ?? null,
      options?.enumerateMiniTemplates ?? false,
      [...(options?.bibliographyMargins ?? [])],
      options?.descriptionLabelWidthPt ?? null,
      [...(options?.descriptionLabelWidths ?? [])],
      options?.listDimensionFontSizePt ?? null, options?.listLabelSepEm ?? null,
      options?.boxesClearingPendingItemLabels, options?.inheritedItemLabels, options?.fontSizePt, options?.baselineSkipPt, options?.namedFontSizes, options?.listBodyFontSizes, options?.listBodyBaselineSkips, options?.listBodyDisplaySkipCommands, options?.groupListItemBodies,
      options?.forcedBreaksEndParagraphs ?? false, options?.ungroupedListItems ?? null,
    ])
    : null;
  if (key !== null) {
    const cached = paragraphIrCache.get(key);
    if (cached) return cached;
  }
  const reused = key !== null && paragraphIrSeen.get(key) === true;
  if (key !== null && !reused) paragraphIrSeen.set(key, true, key.length * 2 + 64);
  const outerBoxOptions = activeBoxInheritedOptions;
  activeBoxInheritedOptions = options?.fontSizePt === undefined && options?.baselineSkipPt === undefined && options?.namedFontSizes === undefined
    ? undefined
    : { ...(options.fontSizePt !== undefined ? { fontSizePt: options.fontSizePt } : {}),
      ...(options.baselineSkipPt !== undefined ? { baselineSkipPt: options.baselineSkipPt } : {}),
      ...(options.namedFontSizes !== undefined ? { namedFontSizes: options.namedFontSizes } : {}) };
  let ir: SimpleTexParagraphIr;
  try {
    ir = buildSimpleTexParagraphIrForRange(text, 0, text.length, 0, resolveColorAlias, options);
  } finally {
    activeBoxInheritedOptions = outerBoxOptions;
  }
  if (key !== null && reused) {
    paragraphIrCache.set(key, ir, freezeTexCacheValue(ir) + key.length * 2);
  }
  return ir;
}

function buildSimpleTexParagraphIrForRange(
  text: string,
  start: number,
  end: number,
  sourceOffset: number,
  resolveColorAlias?: ColorAliasResolver,
  options?: SimpleTexParagraphIrOptions
): SimpleTexParagraphIr {
  const nodeScan = scanSimpleTexIrNodes(
    text.slice(start, end),
    sourceOffset + start,
    resolveColorAlias
  );
  const blockScan = buildSimpleTexParagraphBlocksFromNodes(
    text,
    nodeScan.nodes,
    sourceOffset,
    sourceOffset + end,
    options
  );
  return {
    kind: "simple-tex-paragraph",
    nodes: nodeScan.nodes,
    blocks: blockScan.blocks,
    items: blockScan.items,
    partialFallbackSupported:
      blockScan.partialFallbackSupported &&
      simpleTexBlockItemsContainPlaceholder(blockScan.items),
    unsupportedCommand: nodeScan.unsupportedCommand || blockScan.unsupportedCommand,
    ...(blockScan.listStructure ? { listStructure: blockScan.listStructure } : {}),
  };
}

function scanSimpleTexIrNodes(
  text: string,
  sourceOffset = 0,
  resolveColorAlias?: ColorAliasResolver
): { nodes: readonly SimpleTexNode[]; unsupportedCommand: boolean } {
  const nodes: SimpleTexNode[] = [];
  const syntax = getRecoveredTexSyntaxIndex(text, texFragmentParser);
  const matchedEnvironments = [...matchTexSyntaxEnvironments(syntax).values()];
  const matchedEnvironmentBoundaryStarts = new Set(
    matchedEnvironments.flatMap((environment) => [
      environment.begin.span.from,
      environment.end.span.from,
    ])
  );
  const mathSyntaxByStart = simpleTexMathNodes(syntax);
  const recovery = scanTexRecovery(text);
  let unsupportedCommand = false;
  let index = 0;

  while (index < text.length) {
    const sourceStart = sourceOffset + index;
    const char = text[index];

    if (char === "\\") {
      const semiSimple = scanSimpleTexBeginGroup(text, index, sourceOffset, resolveColorAlias);
      if (semiSimple) {
        nodes.push(semiSimple.node);
        unsupportedCommand ||= semiSimple.unsupportedCommand;
        index = semiSimple.end;
        continue;
      }
    }

    const commentEnd = syntax.commentEndByStart.get(index);
    if (commentEnd !== undefined) {
      let sourceEnd = commentEnd;
      const whitespaceEnd = syntax.whitespaceEndByStart.get(commentEnd);
      if (whitespaceEnd !== undefined) {
        if (text.startsWith("\r\n", sourceEnd)) {
          sourceEnd += 2;
        } else if (text[sourceEnd] === "\n" || text[sourceEnd] === "\r") {
          sourceEnd += 1;
        }
        while (text[sourceEnd] === " " || text[sourceEnd] === "\t") {
          sourceEnd += 1;
        }
      }
      nodes.push({
        kind: "comment",
        text: text.slice(index, sourceEnd),
        sourceStart,
        sourceEnd: sourceOffset + sourceEnd,
      });
      if (whitespaceEnd !== undefined && sourceEnd < whitespaceEnd) {
        nodes.push({
          kind: "paragraph-break",
          text: text.slice(sourceEnd, whitespaceEnd),
          breakKind: "blank-line",
          sourceStart: sourceOffset + sourceEnd,
          sourceEnd: sourceOffset + whitespaceEnd,
        });
        index = whitespaceEnd;
      } else {
        index = sourceEnd;
      }
      continue;
    }

    const whitespaceEnd = syntax.whitespaceEndByStart.get(index);
    if (whitespaceEnd !== undefined) {
      appendSimpleTexWhitespaceNode(nodes, text, index, whitespaceEnd, sourceOffset);
      index = whitespaceEnd;
      continue;
    }

    const mathSyntax = mathSyntaxByStart.get(index);
    if (mathSyntax) {
      nodes.push(offsetSimpleTexMathSyntax(mathSyntax, sourceOffset));
      index = mathSyntax.sourceEnd;
      continue;
    }
    // A formula left open while editing ends where its run does (T2).
    const virtualCloser = recovery.closers.length > 0 ? texVirtualCloserAt(recovery, index) : null;
    if (virtualCloser && (virtualCloser.kind === "math" || virtualCloser.kind === "display")) {
      nodes.push(offsetSimpleTexMathSyntax(recoveredSimpleTexMathNode(text, virtualCloser), sourceOffset));
      index = virtualCloser.at;
      continue;
    }

    if (char === "\\") {
      const lineBreak = scanSimpleTexLineBreak(text, index);
      if (lineBreak) {
        nodes.push({
          kind: "line-break",
          text: text.slice(index, lineBreak.end),
          sourceStart,
          sourceEnd: sourceOffset + lineBreak.end,
          ...(lineBreak.lineLeading !== undefined ? { lineLeading: lineBreak.lineLeading } : {}),
          ...(lineBreak.priority !== undefined ? { priority: lineBreak.priority } : {}),
        });
        index = lineBreak.end;
        continue;
      }

      const hskip = scanSimpleTexHorizontalSkip(text, index, sourceOffset);
      if (hskip) { nodes.push(hskip.node); index = hskip.end; continue; }

      const url = scanSimpleTexUrl(text, index, sourceOffset);
      if (url) { nodes.push(url.node); index = url.end; continue; }

      const transform = scanSimpleTexTransformCommand(text, index, sourceOffset, resolveColorAlias);
      if (transform) { nodes.push(transform.node); index = transform.end; continue; }
      const tabularEnvironment = matchedEnvironments.find((environment) => environment.name === "tabular" && environment.begin.span.from === index);
      if (tabularEnvironment) {
        try {
          const table = parseTexTabular(text, tabularEnvironment.contentSpan.from, tabularEnvironment.contentSpan.to, sourceOffset);
          const validateCellNodes = (nodes: readonly SimpleTexNode[], paragraph: boolean): boolean => nodes.every((node) =>
            node.kind === "group" ? validateCellNodes(node.children, paragraph) : isSimpleTexInlineNode(node) || paragraph && ["paragraph-break", "alignment", "noindent"].includes(node.kind));
          const preambles = [table.preamble, ...table.items.flatMap((item) => item.kind === "row" ? item.cells.flatMap((cell) => cell.preamble ? [cell.preamble] : []) : [])];
          for (const preamble of preambles) {
            for (const column of preamble.columns) {
              if (column.before?.trim() === "$" && column.after?.trim() === "$") continue;
              for (const part of [...column.beforeParts ?? [], ...column.afterParts ?? []]) {
                const scan = scanSimpleTexIrNodes(part.text.replace(/\\arraybackslash\b/gu, ""), part.sourceStart, resolveColorAlias);
                if (scan.unsupportedCommand || !validateCellNodes(scan.nodes, Boolean(column.width))) throw new Error("Unsupported vertical material in tabular column declaration.");
              }
            }
            for (const part of preamble.boundaries.flatMap((boundary) => [...boundary.replaceParts ?? [], ...boundary.insertParts ?? []])) {
              const scan = scanSimpleTexIrNodes(part.text, part.sourceStart, resolveColorAlias);
              if (scan.unsupportedCommand || !validateCellNodes(scan.nodes, false)) throw new Error("Unsupported vertical material in tabular boundary insert.");
            }
          }
          for (const item of table.items) {
            if (item.kind !== "row") continue;
            let columnIndex = 0;
            for (const cell of item.cells) {
              const column = cell.preamble?.columns[0] ?? requireArrayValue(table.preamble.columns, columnIndex);
              if (cell.preamble?.boundaries.some((boundary) => (boundary.replace ?? "").length || (boundary.insert ?? "").length)) throw new Error("Multicolumn boundary inserts are not yet supported.");
              if (!(column.before?.trim() === "$" && column.after?.trim() === "$")) {
                const scan = scanSimpleTexIrNodes(cell.text, cell.sourceStart, resolveColorAlias);
                if (scan.unsupportedCommand || !validateCellNodes(scan.nodes, Boolean(column.width))) throw new Error("Unsupported vertical material in tabular cell.");
              }
              columnIndex += cell.span;
            }
          }
          nodes.push({ kind: "tabular", text: text.slice(index, tabularEnvironment.span.to), table, sourceStart, sourceEnd: sourceOffset + tabularEnvironment.span.to });
        } catch (error) {
          nodes.push({ kind: "literal", text: text.slice(index, tabularEnvironment.span.to), reason: "unsupported-command", detail: error instanceof Error ? error.message : "Unsupported tabular", sourceStart, sourceEnd: sourceOffset + tabularEnvironment.span.to });
        }
        index = tabularEnvironment.span.to;
        continue;
      }
      const tableRegister = scanSimpleTexTabularRegister(text, index, sourceOffset);
      if (tableRegister) { nodes.push(tableRegister.node); index = tableRegister.end; continue; }
      const sizeBoundary = syntax.environmentBoundaryByStart.get(index);
      const sizeFactor = sizeBoundary && FONT_SIZE_COMMAND_FACTORS[`\\${sizeBoundary.name}`];
      if (sizeBoundary && matchedEnvironmentBoundaryStarts.has(index) && sizeFactor !== undefined) {
        nodes.push({ kind: "style-declaration", text: text.slice(index, sizeBoundary.span.to),
          sizeScope: { boundary: sizeBoundary.kind, name: sizeBoundary.name },
          ...(sizeBoundary.kind === "begin" ? { sizePt: texLength(DEFAULT_TEXT_FONT_SIZE * sizeFactor) } : {}),
          sourceStart, sourceEnd: sourceOffset + sizeBoundary.span.to });
        index = sizeBoundary.span.to;
        continue;
      }
      const listRegister = scanSimpleTexListRegister(text, index, sourceOffset);
      if (listRegister) { nodes.push(listRegister.node); index = listRegister.end; continue; }

      const environmentBoundary = scanSimpleTexEnvironmentBoundary(
        syntax,
        matchedEnvironmentBoundaryStarts,
        index
      );
      if (environmentBoundary) {
        // A list's optional argument (beamer's widest description label,
        // enumitem's keys) belongs to its opening, not to the text.
        const option = environmentBoundary.boundary === "begin" && isSimpleTexListEnvironmentName(environmentBoundary.name)
          ? syntax.argumentAfter(environmentBoundary.end, "optional", text.length)
          : null;
        if (option && !text.startsWith("<", option.contentSpan.from)) {
          environmentBoundary.end = option.span.to;
        }
        nodes.push({
          kind: "environment-boundary",
          text: text.slice(index, environmentBoundary.end),
          boundary: environmentBoundary.boundary,
          name: environmentBoundary.name,
          ...(environmentBoundary.name === "enumerate" && option && enumerateTemplateText(text.slice(option.contentSpan.from, option.contentSpan.to), 1) !== null
            ? { enumerateTemplate: text.slice(option.contentSpan.from, option.contentSpan.to) } : {}),
          sourceStart,
          sourceEnd: sourceOffset + environmentBoundary.end,
        });
        index = environmentBoundary.end;
        continue;
      }
      const malformedEnvironmentBoundary =
        scanMalformedSimpleTexEnvironmentBoundary(
          text,
          syntax,
          matchedEnvironmentBoundaryStarts,
          index
        );
      if (malformedEnvironmentBoundary) {
        nodes.push({
          kind: "literal",
          text: text.slice(index, malformedEnvironmentBoundary.end),
          reason: "malformed-input",
          detail: malformedSimpleTexEnvironmentBoundaryDetail(
            malformedEnvironmentBoundary
          ),
          sourceStart,
          sourceEnd: sourceOffset + malformedEnvironmentBoundary.end,
        });
        index = malformedEnvironmentBoundary.end;
        continue;
      }

      const proseControl = scanSimpleTexProseControl(text, index, sourceOffset, resolveColorAlias);
      if (proseControl) {
        nodes.push(proseControl.node);
        unsupportedCommand ||= proseControl.unsupportedCommand;
        index = proseControl.end;
        continue;
      }

      const paragraphCommand = scanSimpleTexParagraphCommand(text, index);
      const itemCommand = scanSimpleTexItemCommand(text, index, sourceOffset, resolveColorAlias);
      const verticalGlue = scanSimpleTexVerticalGlueCommand(text, index, sourceOffset);
      const verticalRule = scanSimpleTexVerticalRuleCommand(text, index, sourceOffset);
      const penalty = scanSimpleTexPenaltyCommand(text, index, sourceOffset);
      const boxCommand = scanSimpleTexBoxCommand(text, index, sourceOffset, resolveColorAlias);
      const boxEnvironment = scanSimpleTexBoxEnvironment(text, index, sourceOffset, resolveColorAlias);
      const colorBoxCommand = scanSimpleTexColorBoxCommand(text, index, sourceOffset, resolveColorAlias);
      const mboxCommand = scanSimpleTexMBoxCommand(text, index, sourceOffset, resolveColorAlias);
      const ruleCommand = scanSimpleTexRuleCommand(text, index, sourceOffset);
      const includeGraphicsCommand = scanSimpleTexIncludeGraphicsCommand(text, index, sourceOffset);
      const raiseBoxCommand = scanSimpleTexRaiseBoxCommand(text, index, sourceOffset, resolveColorAlias);
      const dimensionBoxCommand = scanSimpleTexDimensionBoxCommand(text, index, sourceOffset, resolveColorAlias);
      const fontCommand = scanSimpleTexFontCommand(text, index, sourceOffset, resolveColorAlias);
      const fontDeclaration = scanSimpleTexFontDeclaration(text, index, sourceOffset);
      const styleDeclaration = scanSimpleTexStyleDeclaration(text, index, sourceOffset, resolveColorAlias);
      const colorCommand = scanSimpleTexColorCommand(text, index, sourceOffset, resolveColorAlias);
      const alertCommand = scanSimpleTexAlertCommand(text, index, sourceOffset, resolveColorAlias);
      const accentCommand = scanSimpleTexAccentCommand(text, index, sourceOffset);
      if (boxEnvironment) {
        nodes.push(boxEnvironment.node);
        unsupportedCommand ||= boxEnvironment.unsupportedCommand;
        index = boxEnvironment.end;
        continue;
      }
      if (itemCommand) {
        if (isInsideMatchedSimpleTexListEnvironment(matchedEnvironments, index)) {
          nodes.push(itemCommand.node);
          unsupportedCommand ||= itemCommand.unsupportedCommand;
        } else {
          nodes.push({
            kind: "literal",
            text: itemCommand.node.text,
            reason: "malformed-input",
            detail: "\\item outside matched list environment",
            sourceStart: itemCommand.node.sourceStart,
            sourceEnd: itemCommand.node.sourceEnd,
          });
        }
        index = itemCommand.end;
        continue;
      }
      if (verticalGlue) {
        nodes.push(verticalGlue.node);
        unsupportedCommand ||= verticalGlue.unsupportedCommand;
        index = verticalGlue.end;
        continue;
      }
      if (verticalRule) {
        nodes.push(verticalRule.node);
        unsupportedCommand ||= verticalRule.unsupportedCommand;
        index = verticalRule.end;
        continue;
      }
      if (penalty) {
        nodes.push(penalty.node);
        unsupportedCommand ||= penalty.unsupportedCommand;
        index = penalty.end;
        continue;
      }
      if (boxCommand) {
        nodes.push(boxCommand.node);
        unsupportedCommand ||= boxCommand.unsupportedCommand;
        index = boxCommand.end;
        continue;
      }
      if (colorBoxCommand) {
        nodes.push(colorBoxCommand.node);
        unsupportedCommand ||= colorBoxCommand.unsupportedCommand;
        index = colorBoxCommand.end;
        continue;
      }
      if (mboxCommand) {
        nodes.push(mboxCommand.node);
        unsupportedCommand ||= mboxCommand.unsupportedCommand;
        index = mboxCommand.end;
        continue;
      }
      if (ruleCommand) {
        nodes.push(ruleCommand.node);
        unsupportedCommand ||= ruleCommand.unsupportedCommand;
        index = ruleCommand.end;
        continue;
      }
      if (includeGraphicsCommand) {
        nodes.push(includeGraphicsCommand.node);
        index = includeGraphicsCommand.end;
        continue;
      }
      if (raiseBoxCommand) {
        nodes.push(raiseBoxCommand.node);
        unsupportedCommand ||= raiseBoxCommand.unsupportedCommand;
        index = raiseBoxCommand.end;
        continue;
      }
      if (dimensionBoxCommand) {
        nodes.push(dimensionBoxCommand.node);
        unsupportedCommand ||= dimensionBoxCommand.unsupportedCommand;
        index = dimensionBoxCommand.end;
        continue;
      }

      if (paragraphCommand?.kind === "par") {
        nodes.push({
          kind: "paragraph-break",
          text: text.slice(index, paragraphCommand.end),
          breakKind: "control",
          sourceStart,
          sourceEnd: sourceOffset + paragraphCommand.end,
        });
        index = paragraphCommand.end;
        continue;
      }
      if (paragraphCommand?.kind === "noindent") {
        nodes.push({
          kind: "noindent",
          text: text.slice(index, paragraphCommand.end),
          sourceStart,
          sourceEnd: sourceOffset + paragraphCommand.end,
        });
        index = paragraphCommand.end;
        continue;
      }
      if (paragraphCommand?.kind === "alignment") {
        nodes.push({
          kind: "alignment",
          text: text.slice(index, paragraphCommand.end),
          alignment: paragraphCommand.alignment,
          alignmentProfile: "latex-declaration",
          sourceStart,
          sourceEnd: sourceOffset + paragraphCommand.end,
        });
        // A control word: the spaces after it are skipped, as after font declarations.
        index = skipSimpleTexControlWordSpaces(text, paragraphCommand.end);
        continue;
      }
      const relaxEnd = scanSimpleTexControlWord(text, index, "relax");
      if (relaxEnd !== null) {
        index = skipSimpleTexControlWordSpaces(text, relaxEnd);
        continue;
      }
      if (fontCommand) {
        nodes.push(fontCommand.node);
        unsupportedCommand ||= fontCommand.unsupportedCommand;
        index = fontCommand.end;
        continue;
      }
      if (fontDeclaration) {
        nodes.push(fontDeclaration.node);
        index = skipSimpleTexControlWordSpaces(text, fontDeclaration.end);
        continue;
      }
      if (styleDeclaration) {
        nodes.push(styleDeclaration.node);
        index = skipSimpleTexControlWordSpaces(text, styleDeclaration.end);
        continue;
      }
      if (colorCommand) {
        nodes.push(colorCommand.node);
        unsupportedCommand ||= colorCommand.unsupportedCommand;
        index = colorCommand.end;
        continue;
      }
      if (alertCommand) {
        nodes.push(alertCommand.node);
        unsupportedCommand ||= alertCommand.unsupportedCommand;
        index = alertCommand.end;
        continue;
      }
      if (accentCommand) {
        nodes.push(accentCommand.node);
        index = accentCommand.end;
        continue;
      }

      const end = scanUnsupportedControlSequenceEnd(text, index);
      const command = syntax.controlByStart.get(index);
      nodes.push({
        kind: "literal",
        text: text.slice(index, end),
        reason: "unsupported-command",
        detail: command
          ? text.slice(index, command.span.to)
          : text.slice(index, Math.min(end, index + 2)),
        sourceStart,
        sourceEnd: sourceOffset + end,
      });
      index = end;
      continue;
    }

    if (char === "{") {
      const group = scanSimpleTexGroup(text, index, sourceOffset, resolveColorAlias);
      if (group) {
        if (group.blockChildren) {
          nodes.push({ kind: "style-declaration", text: "{", sizeScope: { boundary: "begin", name: "" }, sourceStart, sourceEnd: sourceStart + 1 },
            ...group.blockChildren,
            { kind: "style-declaration", text: "}", sizeScope: { boundary: "end", name: "" }, sourceStart: group.node.contentEnd, sourceEnd: sourceOffset + group.end });
        } else nodes.push(group.node);
        unsupportedCommand ||= group.unsupportedCommand;
        index = group.end;
        continue;
      }
      nodes.push({
        kind: "literal",
        text: char,
        reason: "malformed-input",
        sourceStart,
        sourceEnd: sourceStart + 1,
      });
      index += 1;
      continue;
    }

    if (char === "}") {
      nodes.push({
        kind: "literal",
        text: char,
        reason: "malformed-input",
        sourceStart,
        sourceEnd: sourceStart + 1,
      });
      index += 1;
      continue;
    }

    if (char === "$") {
      nodes.push({
        kind: "literal",
        text: char,
        reason: "malformed-input",
        sourceStart,
        sourceEnd: sourceStart + 1,
      });
      index += 1;
      continue;
    }

    const textEnd = syntax.textEndByStart.get(index);
    if (textEnd !== undefined) {
      appendSimpleTexTextNodes(nodes, text, index, textEnd, sourceOffset);
      index = textEnd;
      continue;
    }

    if (unsupportedDirectTextCharPattern.test(char ?? "")) {
      nodes.push({
        kind: "literal",
        text: char ?? "",
        reason: "unsupported-character",
        sourceStart,
        sourceEnd: sourceStart + 1,
      });
      index += 1;
      continue;
    }

    nodes.push({
      kind: "text",
      text: char ?? "",
      sourceStart,
      sourceEnd: sourceStart + 1,
    });
    index += 1;
  }

  return {
    nodes: mergeAdjacentSimpleTexTextNodes(nodes),
    unsupportedCommand,
  };
}

function mergeAdjacentSimpleTexTextNodes(
  nodes: readonly SimpleTexNode[]
): readonly SimpleTexNode[] {
  const merged: SimpleTexNode[] = [];
  for (const node of nodes) {
    const previous = merged.at(-1);
    if (
      node.kind === "text" &&
      previous?.kind === "text" &&
      node.textCompanion === undefined && previous.textCompanion === undefined &&
      previous.sourceEnd === node.sourceStart &&
      previous.text.length === previous.sourceEnd - previous.sourceStart &&
      node.text.length === node.sourceEnd - node.sourceStart
    ) {
      // Single-character quote ligatures (` and ') keep their typed form,
      // aligned character for character with the merged text.
      const ligatureSource = previous.texLigatureSource !== undefined || node.texLigatureSource !== undefined
        ? (previous.texLigatureSource ?? previous.text) + (node.texLigatureSource ?? node.text)
        : undefined;
      merged[merged.length - 1] = {
        kind: "text",
        text: previous.text + node.text,
        sourceStart: previous.sourceStart,
        sourceEnd: node.sourceEnd,
        ...(ligatureSource !== undefined ? { texLigatureSource: ligatureSource } : {}),
      };
    } else {
      merged.push(node);
    }
  }
  return merged;
}

function appendSimpleTexWhitespaceNode(
  nodes: SimpleTexNode[],
  text: string,
  start: number,
  end: number,
  sourceOffset: number
): void {
  const raw = text.slice(start, end);
  const hasBlankLine = /(?:\r\n|\r|\n)[ \t]*(?:\r\n|\r|\n)/u.test(raw);
  if (hasBlankLine) {
    nodes.push({
      kind: "paragraph-break",
      text: raw,
      breakKind: "blank-line",
      sourceStart: sourceOffset + start,
      sourceEnd: sourceOffset + end,
    });
  } else {
    nodes.push({
      kind: "space",
      text: raw,
      sourceStart: sourceOffset + start,
      sourceEnd: sourceOffset + end,
    });
  }
}

function appendSimpleTexTextNodes(
  nodes: SimpleTexNode[],
  text: string,
  start: number,
  end: number,
  sourceOffset: number
): void {
  let index = start;
  while (index < end) {
    const convention = scanSimpleTexProseConvention(
      text,
      index,
      sourceOffset
    );
    if (convention && convention.end <= end) {
      nodes.push(convention.node);
      index = convention.end;
      continue;
    }
    if (unsupportedDirectTextCharPattern.test(text[index] ?? "")) {
      nodes.push({
        kind: "literal",
        text: text[index] ?? "",
        reason: "unsupported-character",
        sourceStart: sourceOffset + index,
        sourceEnd: sourceOffset + index + 1,
      });
      index += 1;
      continue;
    }
    const textStart = index;
    index += 1;
    while (
      index < end &&
      scanSimpleTexProseConvention(text, index, sourceOffset) === null &&
      !unsupportedDirectTextCharPattern.test(text[index] ?? "")
    ) {
      index += 1;
    }
    nodes.push({
      kind: "text",
      text: text.slice(textStart, index),
      sourceStart: sourceOffset + textStart,
      sourceEnd: sourceOffset + index,
    });
  }
}

function simpleTexMathNodes(
  syntax: TexSyntaxIndex
): ReadonlyMap<number, SimpleTexMathNode | SimpleTexDisplayMathNode> {
  const cached = simpleTexMathBySyntaxIndex.get(syntax);
  if (cached) {
    return cached;
  }

  const byStart = new Map<number, SimpleTexMathNode | SimpleTexDisplayMathNode>();
  syntax.tree.iterate({
    enter(node) {
      const math = simpleTexMathNodeFromSyntax(syntax.source, node);
      if (math) {
        byStart.set(math.sourceStart, math);
        return false;
      }
      return;
    },
  });
  simpleTexMathBySyntaxIndex.set(syntax, byStart);
  return byStart;
}

function simpleTexMathNodeFromSyntax(
  text: string,
  syntax: SyntaxNodeRef
): SimpleTexMathNode | SimpleTexDisplayMathNode | null {
  if (syntax.name === "InlineMath") {
    const delimiter = text.startsWith(String.raw`\(`, syntax.from)
      ? "paren"
      : text[syntax.from] === "$"
        ? "dollar"
        : null;
    const delimiterLength = delimiter === "paren" ? 2 : 1;
    const closingDelimiter = delimiter === "paren" ? String.raw`\)` : "$";
    if (
      !delimiter ||
      !text.startsWith(closingDelimiter, syntax.to - delimiterLength)
    ) {
      return null;
    }
    const contentStart = syntax.from + delimiterLength;
    const contentEnd = syntax.to - delimiterLength;
    if (contentEnd < contentStart) {
      return null;
    }
    return {
      kind: "math",
      text: text.slice(syntax.from, syntax.to),
      delimiter,
      content: text.slice(contentStart, contentEnd),
      contentStart,
      contentEnd,
      sourceStart: syntax.from,
      sourceEnd: syntax.to,
    };
  }

  if (syntax.name === "DisplayMath") {
    const delimiter = text.startsWith(String.raw`\[`, syntax.from)
      ? "bracket"
      : text.startsWith("$$", syntax.from)
        ? "double-dollar"
        : null;
    const delimiterLength = 2;
    const closingDelimiter = delimiter === "bracket" ? String.raw`\]` : "$$";
    if (
      !delimiter ||
      !text.startsWith(closingDelimiter, syntax.to - delimiterLength)
    ) {
      return null;
    }
    const contentStart = syntax.from + delimiterLength;
    const contentEnd = syntax.to - delimiterLength;
    if (contentEnd < contentStart) {
      return null;
    }
    return {
      kind: "display-math",
      text: text.slice(syntax.from, syntax.to),
      delimiter,
      content: text.slice(contentStart, contentEnd),
      contentStart,
      contentEnd,
      sourceStart: syntax.from,
      sourceEnd: syntax.to,
    };
  }

  if (syntax.name !== "MathEnvironment") {
    return null;
  }
  const begin = syntax.node.getChild("BeginMathEnvironment");
  const end = syntax.node.getChild("EndMathEnvironment");
  if (!begin || !end) {
    return null;
  }
  if (text.slice(syntax.from, syntax.to).includes(String.raw`\intertext`)) {
    const validation = { malformed: false };
    syntax.node.cursor().iterate(node => { if (node.type.isError) validation.malformed = true; });
    if (validation.malformed) return null;
  }
  const beginText = text.slice(begin.from, begin.to);
  const nameMatch = /^\\begin\{(equation|align|flalign|gather|multline)(\*)?\}$/u.exec(
    beginText
  );
  if (!nameMatch) {
    return null;
  }
  const name = nameMatch[1];
  if (!name) {
    return null;
  }
  if (name !== "equation" && name !== "align" && name !== "flalign" && name !== "gather" && name !== "multline") return null;
  const delimiter: SimpleTexDisplayMathDelimiter = nameMatch[2]
    ? name === "equation" ? "equation-star" : name === "align" ? "align-star" : name === "flalign" ? "flalign-star" : name === "gather" ? "gather-star" : "multline-star"
    : name;
  const expectedEnd = `\\end{${name}${nameMatch[2] ?? ""}}`;
  if (text.slice(end.from, end.to) !== expectedEnd) {
    return null;
  }
  return {
    kind: "display-math",
    text: text.slice(syntax.from, syntax.to),
    delimiter,
    content: text.slice(begin.to, end.from),
    contentStart: begin.to,
    contentEnd: end.from,
    sourceStart: syntax.from,
    sourceEnd: syntax.to,
  };
}

/** A formula with no closer: its content runs to the virtual closer. */
function recoveredSimpleTexMathNode(text: string, closer: TexVirtualCloser): SimpleTexMathNode | SimpleTexDisplayMathNode {
  const { opener, at } = closer;
  const content = { content: text.slice(opener.to, at), contentStart: opener.to, contentEnd: at, sourceStart: opener.from, sourceEnd: at, text: text.slice(opener.from, at) };
  return closer.kind === "display"
    ? { kind: "display-math", delimiter: closer.closer === "$$" ? "double-dollar" : "bracket", ...content }
    : { kind: "math", delimiter: closer.closer === "$" ? "dollar" : "paren", ...content };
}

function offsetSimpleTexMathSyntax(
  node: SimpleTexMathNode | SimpleTexDisplayMathNode,
  sourceOffset: number
): SimpleTexMathNode | SimpleTexDisplayMathNode {
  if (sourceOffset === 0) {
    return node;
  }
  return {
    ...node,
    contentStart: node.contentStart + sourceOffset,
    contentEnd: node.contentEnd + sourceOffset,
    sourceStart: node.sourceStart + sourceOffset,
    sourceEnd: node.sourceEnd + sourceOffset,
  };
}

function scanSimpleTexColorBoxCommand(
  text: string,
  start: number,
  sourceOffset: number,
  resolveColorAlias?: ColorAliasResolver
): {
  readonly node: SimpleTexMBoxNode;
  readonly end: number;
  readonly unsupportedCommand: boolean;
} | null {
  const colorboxEnd = scanSimpleTexControlWord(text, start, "colorbox");
  const fcolorboxEnd = scanSimpleTexControlWord(text, start, "fcolorbox");
  const command = colorboxEnd !== null
    ? { name: "colorbox" as const, end: colorboxEnd }
    : fcolorboxEnd !== null
      ? { name: "fcolorbox" as const, end: fcolorboxEnd }
      : null;
  if (!command) return null;

  let cursor = skipSimpleTexControlWordSpaces(text, command.end);
  const scanColorArgument = (): { readonly color: string } | null => {
    let model: string | undefined;
    if (text[cursor] === "[") {
      const modelArgument = scanSimpleTexOptionalBracketArgument(text, cursor);
      if (!modelArgument) return null;
      model = modelArgument.content.trim();
      cursor = skipSimpleTexControlWordSpaces(text, modelArgument.end);
    }
    const colorArgument = scanSimpleTexRequiredGroupArgument(text, cursor);
    if (!colorArgument) return null;
    const color = normalizeSimpleTexColor(colorArgument.content, model, resolveColorAlias);
    if (!color) return null;
    cursor = skipSimpleTexControlWordSpaces(text, colorArgument.end);
    return { color };
  };

  const firstColor = scanColorArgument();
  if (!firstColor) return null;
  const secondColor = command.name === "fcolorbox" ? scanColorArgument() : null;
  if (command.name === "fcolorbox" && !secondColor) return null;
  const contentArgument = scanSimpleTexRequiredGroupArgument(text, cursor, true);
  if (!contentArgument) return null;
  const childScan = scanSimpleTexIrNodes(
    contentArgument.content,
    sourceOffset + contentArgument.contentStart,
    resolveColorAlias
  );
  const childrenAreInline = childScan.nodes.every(isSimpleTexInlineNode);
  const hasForcedBreak = childScan.nodes.some((node) => node.kind === "line-break");
  const backgroundColor = command.name === "colorbox" ? firstColor.color : secondColor?.color;
  return {
    node: {
      kind: "mbox",
      command: command.name,
      text: text.slice(start, contentArgument.end),
      sourceStart: sourceOffset + start,
      sourceEnd: sourceOffset + contentArgument.end,
      content: contentArgument.content,
      contentStart: sourceOffset + contentArgument.contentStart,
      contentEnd: sourceOffset + contentArgument.contentEnd,
      children: childrenAreInline ? childScan.nodes.filter(isSimpleTexInlineNode) : [],
      ...(backgroundColor !== undefined ? { backgroundColor } : {}),
      ...(command.name === "fcolorbox" ? { frameColor: firstColor.color } : {}),
    },
    end: contentArgument.end,
    unsupportedCommand: childScan.unsupportedCommand || !childrenAreInline || hasForcedBreak,
  };
}

function scanSimpleTexProseConvention(
  text: string,
  start: number,
  sourceOffset: number
): { readonly node: SimpleTexTextNode | SimpleTexSpaceNode; readonly end: number } | null {
  const sourceStart = sourceOffset + start;
  if (text[start] === "~") {
    return {
      node: {
        kind: "space",
        text: "~",
        nonBreaking: true,
        sourceStart,
        sourceEnd: sourceStart + 1,
      },
      end: start + 1,
    };
  }
  const replacements: readonly [string, string][] = [
    ["---", "\u2014"],
    ["--", "\u2013"],
    ["``", "\u201c"],
    ["''", "\u201d"],
    ["`", "\u2018"],
    ["'", "\u2019"],
  ];
  for (const [source, replacement] of replacements) {
    if (text.startsWith(source, start)) {
      return {
        node: {
          kind: "text",
          text: replacement,
          sourceStart,
          sourceEnd: sourceStart + source.length,
          texLigatureSource: source,
        },
        end: start + source.length,
      };
    }
  }
  return null;
}

function scanSimpleTexProseControl(
  text: string,
  start: number,
  sourceOffset: number,
  resolveColorAlias?: ColorAliasResolver
): {
  readonly node: SimpleTexInlineNode;
  readonly end: number;
  readonly unsupportedCommand: boolean;
} | null {
  const sourceStart = sourceOffset + start;
  const command = getRecoveredTexSyntaxIndex(text, texFragmentParser).controlByStart.get(
    start
  );
  const commandEnd = command?.commandSpan.to ?? start;
  // The fragment grammar does not read `\` before a line end as a control symbol.
  const escaped = command?.kind === "symbol" ? command.name
    : command === undefined && text[start] === "\\" && (text[start + 1] === "\n" || text[start + 1] === "\r") ? "\n" : undefined;
  const escapedReplacements: Readonly<Record<string, string>> = {
    "%": "%",
    "&": "&",
    "_": "_",
    "#": "#",
    "$": "$",
    "{": "{",
    "}": "}",
  };
  const escapedReplacement = escaped === undefined ? undefined : escapedReplacements[escaped];
  if (escapedReplacement !== undefined) {
    return {
      node: {
        kind: "text",
        text: escapedReplacement,
        sourceStart,
        sourceEnd: sourceOffset + commandEnd,
      },
      end: commandEnd,
      unsupportedCommand: false,
    };
  }
  if (escaped === " " || escaped === "\n" || escaped === "\r") {
    // A `\` that ends a line is `\^^M`, which LaTeX defines as `\ `. After
    // either, TeX skips blanks (state S), so the line end and the next line's
    // indentation add no second space.
    const end = skipSimpleTexControlSpaceBlanks(text, escaped === " " ? commandEnd : start + 1);
    return {
      node: {
        kind: "space",
        controlSpace: true,
        text: text.slice(start, end),
        sourceStart,
        sourceEnd: sourceOffset + end,
      },
      end,
      unsupportedCommand: false,
    };
  }

  const explicitSpaceEnd = scanSimpleTexControlWord(text, start, "space");
  if (explicitSpaceEnd !== null) {
    const end = skipSimpleTexControlWordSpaces(text, explicitSpaceEnd);
    return {
      node: {
        kind: "space",
        text: text.slice(start, end),
        sourceStart,
        sourceEnd: sourceOffset + end,
      },
      end,
      unsupportedCommand: false,
    };
  }

  for (const [name, replacement, companion] of [
    ["textbackslash", "\\", undefined],
    ["textasciicircum", "^", undefined],
    ["textasciitilde", "~", undefined],
    ["textquotesingle", "'", "quotesingle"],
    ["textasciigrave", "`", "asciigrave"],
    ["asciispace", "\u2423", "visiblespace"],
    ["textellipsis", "\u2026", undefined],
    ["ldots", "\u2026", undefined],
    ...SIMPLE_TEX_SYMBOL_COMMANDS.map(([name, replacement]) => [name, replacement, name === "textvisiblespace" ? "visiblespace" : undefined] as const),
  ] as const) {
    const commandEnd = scanSimpleTexControlWord(text, start, name);
    if (commandEnd !== null) {
      const end = skipSimpleTexControlWordSpaces(text, commandEnd);
      return {
        node: {
          kind: "text",
          text: replacement,
          ...(companion ? { textCompanion: companion } : {}),
          sourceStart,
          // TeX consumes one delimiter space after a control word. Attach
          // that invisible source to the replacement glyph for caret coverage.
          sourceEnd: sourceOffset + end,
        },
        end,
        unsupportedCommand: false,
      };
    }
  }

  // pifont's \ding{n} and \Pisymbol{family}{n}: one character of a symbol
  // font, set as the math layer sets a symbol font's character (its
  // \char in a group whose font is U/pzd or U/psy, at the current size).
  for (const [name, groups] of [["ding", 1], ["Pisymbol", 2]] as const) {
    const commandEnd = scanSimpleTexControlWord(text, start, name);
    if (commandEnd === null) continue;
    let end = commandEnd;
    for (let group = 0; group < groups; group++) {
      const groupStart = skipSimpleTexControlWordSpaces(text, end);
      const groupEnd = text[groupStart] === "{" ? findBalancedSimpleTexGroupEnd(text, groupStart) : null;
      if (groupEnd === null) return null;
      end = groupEnd;
    }
    return {
      node: {
        kind: "math",
        text: text.slice(start, end),
        delimiter: "paren",
        content: text.slice(start, end),
        sourceStart,
        sourceEnd: sourceOffset + end,
        contentStart: sourceStart,
        contentEnd: sourceOffset + end,
      },
      end,
      unsupportedCommand: false,
    };
  }

  const ensureMathEnd = scanSimpleTexControlWord(text, start, "ensuremath");
  if (ensureMathEnd !== null) {
    const groupStart = skipSimpleTexControlWordSpaces(text, ensureMathEnd);
    const groupEnd = text[groupStart] === "{" ? findBalancedSimpleTexGroupEnd(text, groupStart) : null;
    if (groupEnd === null) {
      return null;
    }
    return {
      node: {
        kind: "math",
        text: text.slice(start, groupEnd),
        delimiter: "paren",
        content: text.slice(groupStart + 1, groupEnd - 1),
        sourceStart,
        sourceEnd: sourceOffset + groupEnd,
        contentStart: sourceOffset + groupStart + 1,
        contentEnd: sourceOffset + groupEnd - 1,
      },
      end: groupEnd,
      unsupportedCommand: false,
    };
  }

  for (const [name, script] of [
    ["textsuperscript", "superscript"],
    ["textsubscript", "subscript"],
  ] as const) {
    const commandEnd = scanSimpleTexControlWord(text, start, name);
    if (commandEnd === null) {
      continue;
    }
    const groupStart = skipSimpleTexControlWordSpaces(text, commandEnd);
    const groupEnd = text[groupStart] === "{" ? findBalancedSimpleTexGroupEnd(text, groupStart) : null;
    if (groupEnd === null) {
      return null;
    }
    const contentStart = groupStart + 1;
    const contentEnd = groupEnd - 1;
    const childScan = scanSimpleTexIrNodes(
      text.slice(contentStart, contentEnd),
      sourceOffset + contentStart,
      resolveColorAlias
    );
    const childrenAreInline = childScan.nodes.every(isSimpleTexInlineNode);
    const hasForcedBreak = childScan.nodes.some((node) => node.kind === "line-break");
    return {
      node: {
        kind: "raisebox",
        text: text.slice(start, groupEnd),
        lift: texHBoxOffsetY(0),
        script,
        sourceStart,
        sourceEnd: sourceOffset + groupEnd,
        content: text.slice(contentStart, contentEnd),
        contentStart: sourceOffset + contentStart,
        contentEnd: sourceOffset + contentEnd,
        children: childrenAreInline ? childScan.nodes.filter(isSimpleTexInlineNode) : [],
      },
      end: groupEnd,
      unsupportedCommand: childScan.unsupportedCommand || !childrenAreInline || hasForcedBreak,
    };
  }
  return null;
}

function scanSimpleTexVerticalGlueCommand(
  text: string,
  start: number,
  sourceOffset: number
): {
  node: SimpleTexVerticalGlueNode;
  end: number;
  unsupportedCommand: boolean;
} | null {
  const noInterlineEnd = scanSimpleTexControlWord(text, start, "nointerlineskip");
  if (noInterlineEnd !== null) return {
    node: { kind: "vertical-glue", text: text.slice(start, noInterlineEnd), command: "nointerlineskip", size: texLength(0), sourceStart: sourceOffset + start, sourceEnd: sourceOffset + noInterlineEnd },
    end: noInterlineEnd, unsupportedCommand: false,
  };
  for (const preset of [
    { command: "smallskip", size: 3, stretch: 1, shrink: 1 },
    { command: "medskip", size: 6, stretch: 2, shrink: 2 },
    { command: "bigskip", size: 12, stretch: 4, shrink: 4 },
  ] as const) {
    const end = scanSimpleTexControlWord(text, start, preset.command);
    if (end === null) {
      continue;
    }
    return {
      node: {
        kind: "vertical-glue",
        text: text.slice(start, end),
        command: preset.command,
        sourceStart: sourceOffset + start,
        sourceEnd: sourceOffset + end,
        size: texLength(preset.size),
        stretch: texLength(preset.stretch),
        shrink: texLength(preset.shrink),
        stretchOrder: "normal",
        shrinkOrder: "normal",
      },
      end,
      unsupportedCommand: false,
    };
  }

  for (const command of ["vfill", "vfil"] as const) {
    const fillEnd = scanSimpleTexControlWord(text, start, command);
    if (fillEnd === null) continue;
    return {
      node: {
        kind: "vertical-glue",
        text: text.slice(start, fillEnd),
        command,
        sourceStart: sourceOffset + start,
        sourceEnd: sourceOffset + fillEnd,
        size: texLength(0),
        stretch: texLength(1),
        stretchOrder: command === "vfill" ? "fill" : "fil",
      },
      end: fillEnd,
      unsupportedCommand: false,
    };
  }

  const vspaceEnd = scanSimpleTexControlWord(text, start, "vspace");
  if (vspaceEnd !== null) {
    let argumentStart = vspaceEnd;
    if (text[argumentStart] === "*") {
      argumentStart += 1;
    }
    argumentStart = skipSimpleTexControlWordSpaces(text, argumentStart);
    if (text[argumentStart] !== "{") {
      return null;
    }
    const argumentEnd = findBalancedSimpleTexGroupEnd(text, argumentStart);
    if (argumentEnd === null) {
      return null;
    }
    const rawLength = text.slice(argumentStart + 1, argumentEnd - 1);
    // \fill is 0pt plus 1fill; \stretch{n} is 0pt plus nfill.
    const fill = /^\s*\\(?:fill|stretch\s*\{\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+))\s*\})\s*$/u.exec(rawLength);
    if (fill) {
      return {
        node: {
          kind: "vertical-glue",
          text: text.slice(start, argumentEnd),
          command: "vspace",
          sourceStart: sourceOffset + start,
          sourceEnd: sourceOffset + argumentEnd,
          size: texLength(0),
          stretch: texLength(fill[1] === undefined ? 1 : Number(fill[1])),
          stretchOrder: "fill",
        },
        end: argumentEnd,
        unsupportedCommand: false,
      };
    }
    const parsed = parseTexSemanticLength(rawLength);
    const relativeSize = parseSimpleTexRelativeLength(rawLength);
    return {
      node: {
        kind: "vertical-glue",
        text: text.slice(start, argumentEnd),
        command: "vspace",
        sourceStart: sourceOffset + start,
        sourceEnd: sourceOffset + argumentEnd,
        size: parsed ?? texLength(0),
        ...(relativeSize ? { relativeSize } : {}),
        stretchOrder: "normal",
        shrinkOrder: "normal",
      },
      end: argumentEnd,
      unsupportedCommand: parsed === null,
    };
  }

  const vskipMatch = vskipGluePattern.exec(text.slice(start));
  if (vskipMatch) {
    const full = vskipMatch[0];
    const size = parseTexSemanticLength(vskipMatch[1] ?? "");
    const stretch = vskipMatch[2] ? parseTexSemanticLength(vskipMatch[2]) : undefined;
    const shrink = vskipMatch[3] ? parseTexSemanticLength(vskipMatch[3]) : undefined;
    return {
      node: {
        kind: "vertical-glue",
        text: text.slice(start, start + full.length),
        command: "vskip",
        sourceStart: sourceOffset + start,
        sourceEnd: sourceOffset + start + full.length,
        size: size ?? texLength(0),
        ...(stretch != null ? { stretch } : {}),
        ...(shrink != null ? { shrink } : {}),
        ...(stretch !== undefined ? { stretchOrder: "normal" } : {}),
        ...(shrink !== undefined ? { shrinkOrder: "normal" } : {}),
      },
      end: start + full.length,
      unsupportedCommand:
        size === null ||
        (vskipMatch[2] !== undefined && stretch === null) ||
        (vskipMatch[3] !== undefined && shrink === null),
    };
  }

  return null;
}

function scanSimpleTexVerticalRuleCommand(
  text: string,
  start: number,
  sourceOffset: number
): {
  node: SimpleTexVerticalRuleNode;
  end: number;
  unsupportedCommand: boolean;
} | null {
  const hruleEnd = scanSimpleTexControlWord(text, start, "hrule");
  if (hruleEnd === null) {
    return null;
  }

  let cursor = skipSimpleTexControlWordSpaces(text, hruleEnd);
  const dimensions: {
    width?: TexLength | null;
    height?: TexLength | null;
    depth?: TexLength | null;
  } = {};
  let parsedAnyDimension = false;
  while (cursor < text.length) {
    const keywordMatch = /^(width|height|depth)(?=[^A-Za-z]|$)/i.exec(text.slice(cursor));
    if (!keywordMatch) {
      break;
    }
    const keyword = keywordMatch[1]?.toLowerCase();
    if (keyword !== "width" && keyword !== "height" && keyword !== "depth") return null;
    cursor += keyword.length;
    cursor = skipSimpleTexControlWordSpaces(text, cursor);
    const lengthMatch = new RegExp(`^(${texLengthPattern})`, "i").exec(text.slice(cursor));
    if (!lengthMatch) {
      return {
        node: {
          kind: "vertical-rule",
          text: text.slice(start, cursor),
          sourceStart: sourceOffset + start,
          sourceEnd: sourceOffset + cursor,
          width: texLength(0),
          height: texLength(0),
          depth: texLength(0),
        },
        end: cursor,
        unsupportedCommand: true,
      };
    }
    const rawLength = lengthMatch[1] ?? "";
    dimensions[keyword] = parseTexSemanticLength(rawLength);
    cursor += rawLength.length;
    cursor = skipSimpleTexControlWordSpaces(text, cursor);
    parsedAnyDimension = true;
  }

  const supported =
    parsedAnyDimension &&
    typeof dimensions.width === "number" &&
    typeof dimensions.height === "number" &&
    dimensions.depth !== null;
  return {
    node: {
      kind: "vertical-rule",
      text: text.slice(start, cursor),
      sourceStart: sourceOffset + start,
      sourceEnd: sourceOffset + cursor,
      width: dimensions.width ?? texLength(0),
      height: dimensions.height ?? texLength(0),
      depth: dimensions.depth ?? texLength(0),
    },
    end: cursor,
    unsupportedCommand: !supported,
  };
}

function scanSimpleTexPenaltyCommand(
  text: string,
  start: number,
  sourceOffset: number
): {
  node: SimpleTexPenaltyNode;
  end: number;
  unsupportedCommand: boolean;
} | null {
  const commandEnd = scanSimpleTexControlWord(text, start, "penalty");
  if (commandEnd === null) {
    return null;
  }

  const valueStart = skipSimpleTexControlWordSpaces(text, commandEnd);
  const valueMatch = /^[+-]?\d+/.exec(text.slice(valueStart));
  if (!valueMatch) {
    return {
      node: {
        kind: "penalty",
        text: text.slice(start, valueStart),
        sourceStart: sourceOffset + start,
        sourceEnd: sourceOffset + valueStart,
        penalty: 0,
      },
      end: valueStart,
      unsupportedCommand: true,
    };
  }

  const rawValue = valueMatch[0];
  const end = valueStart + rawValue.length;
  return {
    node: {
      kind: "penalty",
      text: text.slice(start, end),
      sourceStart: sourceOffset + start,
      sourceEnd: sourceOffset + end,
      penalty: Number.parseInt(rawValue, 10),
    },
    end,
    unsupportedCommand: false,
  };
}

function scanSimpleTexTransformCommand(text: string, start: number, sourceOffset: number, resolveColorAlias?: ColorAliasResolver): { node: SimpleTexTransformNode | SimpleTexLiteralNode; end: number } | null {
  const command = /^\\(rotatebox|scalebox|resizebox|reflectbox)\b/u.exec(text.slice(start));
  if (!command) return null;
  const name = command[1];
  if (name !== "rotatebox" && name !== "scalebox" && name !== "resizebox" && name !== "reflectbox") return null;
  let cursor = start + command[0].length;
  let parameters: SimpleTexTransformNode["parameters"];
  const star = name === "resizebox" && text[cursor] === "*";
  if (star) cursor++;
  const optional = name === "rotatebox" ? tabularGroup(text, cursor, "[", "]") : null;
  if (optional) cursor = optional.end;
  const first = name !== "reflectbox" ? tabularGroup(text, cursor) : null;
  if (name !== "reflectbox" && !first) return null;
  if (first) cursor = first.end;
  if (name === "reflectbox") {
    parameters = { kind: "scale", x: -1, y: 1 };
  } else {
    if (!first) return null;
    if (name === "rotatebox") {
      parameters = { kind: "rotate", angle: Number(first.content), ...(optional ? { options: parseOptionListRaw(text.slice(optional.start - 1, optional.end), sourceOffset + optional.start - 1) } : {}) };
    } else if (name === "resizebox") {
      const height = tabularGroup(text, cursor);
      if (!height) return null;
      cursor = height.end;
      parameters = { kind: "resize", width: first.content, height: height.content, totalHeight: star };
    } else {
      const vertical = tabularGroup(text, cursor, "[", "]");
      if (vertical) cursor = vertical.end;
      const verticalScale = vertical?.content ?? first.content;
      parameters = { kind: "scale", x: Number(first.content), y: /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/u.test(verticalScale.trim()) ? Number(verticalScale) : Number.NaN };
    }
  }
  const body = tabularGroup(text, cursor); if (!body) return null;
  const scan = scanSimpleTexIrNodes(body.content, sourceOffset + body.start, resolveColorAlias);
  const numeric = (value: string) => /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/u.test(value.trim());
  const finite = parameters.kind === "rotate" ? (first !== null && numeric(first.content)) : parameters.kind === "scale" ? name === "reflectbox" || (first !== null && numeric(first.content)) && Number.isFinite(parameters.y) : true;
  const rotationOptions = parameters.kind !== "rotate" || (parameters.options?.entries ?? []).every((option) => {
    if (option.kind !== "kv") return false;
    const value = option.valueRaw.trim().replace(/^\{(.*)\}$/u, "$1");
    return option.key === "origin" ? /^[lrcbtB]+$/u.test(value) : option.key === "x" || option.key === "y" ? value.length > 0 : option.key === "units" && numeric(value) && Number(value) !== 0;
  });
  const supported = finite && rotationOptions && !scan.unsupportedCommand && scan.nodes.every((node) => isSimpleTexInlineNode(node) || node.kind === "box" && node.height === undefined || node.kind === "paragraph-break");
  const end = body.end;
  if (!supported) return { node: { kind: "literal", text: text.slice(start, end), sourceStart: sourceOffset + start, sourceEnd: sourceOffset + end, reason: "unsupported-command", detail: "Unsupported graphicx box content or transform." }, end };
  return { node: { kind: "transform-box", command: name, parameters, text: text.slice(start, end), content: body.content, contentStart: sourceOffset + body.start, contentEnd: sourceOffset + end - 1, sourceStart: sourceOffset + start, sourceEnd: sourceOffset + end, children: scan.nodes }, end };
}

function scanSimpleTexBoxCommand(
  text: string,
  start: number,
  sourceOffset: number,
  resolveColorAlias?: ColorAliasResolver
): {
  node: SimpleTexBoxNode;
  end: number;
  unsupportedCommand: boolean;
} | null {
  const commandEnd = scanSimpleTexControlWord(text, start, "parbox");
  if (commandEnd === null) {
    return null;
  }

  let cursor = skipSimpleTexControlWordSpaces(text, commandEnd);
  let alignment: SimpleTexBoxAlignment = "center";
  if (text[cursor] === "[") {
    const optionEnd = findBalancedSimpleTexOptionalArgumentEnd(text, cursor);
    if (optionEnd === null) {
      return null;
    }
    alignment = parseSimpleTexBoxAlignment(text.slice(cursor + 1, optionEnd - 1));
    cursor = skipSimpleTexControlWordSpaces(text, optionEnd);
  }

  let height: TexLength | undefined;
  let unsupportedCommand = false;
  if (text[cursor] === "[") {
    const heightEnd = findBalancedSimpleTexOptionalArgumentEnd(text, cursor);
    if (heightEnd === null) {
      return null;
    }
    const parsedHeight = parseTexSemanticLength(text.slice(cursor + 1, heightEnd - 1));
    height = parsedHeight ?? undefined;
    unsupportedCommand ||= parsedHeight === null;
    cursor = skipSimpleTexControlWordSpaces(text, heightEnd);

    if (text[cursor] === "[") {
      const innerPositionEnd = findBalancedSimpleTexOptionalArgumentEnd(text, cursor);
      if (innerPositionEnd === null) {
        return null;
      }
      alignment = parseSimpleTexBoxAlignment(text.slice(cursor + 1, innerPositionEnd - 1));
      cursor = skipSimpleTexControlWordSpaces(text, innerPositionEnd);
    }
  }

  if (text[cursor] !== "{") {
    return null;
  }
  const widthGroupEnd = findBalancedSimpleTexGroupEnd(text, cursor);
  if (widthGroupEnd === null) {
    return null;
  }
  const parsedWidth = parseTexSemanticLength(text.slice(cursor + 1, widthGroupEnd - 1));
  unsupportedCommand ||= parsedWidth === null;
  cursor = skipSimpleTexControlWordSpaces(text, widthGroupEnd);

  if (text[cursor] !== "{") {
    return null;
  }
  const contentGroupEnd = findBalancedSimpleTexGroupEnd(text, cursor);
  if (contentGroupEnd === null) {
    return null;
  }
  const contentStart = cursor + 1;
  const contentEnd = contentGroupEnd - 1;
  const body = buildSimpleTexParagraphIrForRange(
    text,
    contentStart,
    contentEnd,
    sourceOffset,
    resolveColorAlias,
    activeBoxInheritedOptions
  );
  unsupportedCommand ||= body.unsupportedCommand;

  return {
    node: {
      kind: "box",
      text: text.slice(start, contentGroupEnd),
      command: "parbox",
      sourceStart: sourceOffset + start,
      sourceEnd: sourceOffset + contentGroupEnd,
      width: parsedWidth ?? texLength(0),
      ...(height !== undefined ? { height: height } : {}),
      alignment,
      content: text.slice(contentStart, contentEnd),
      contentStart: sourceOffset + contentStart,
      contentEnd: sourceOffset + contentEnd,
      body,
    },
    end: contentGroupEnd,
    unsupportedCommand,
  };
}

function scanSimpleTexBoxEnvironment(
  text: string,
  start: number,
  sourceOffset: number,
  resolveColorAlias?: ColorAliasResolver
): {
  node: SimpleTexBoxNode;
  end: number;
  unsupportedCommand: boolean;
} | null {
  const syntax = getRecoveredTexSyntaxIndex(text, texFragmentParser);
  const environment = matchTexSyntaxEnvironments(syntax).get(start);
  if (environment?.name !== "minipage") {
    return null;
  }

  let cursor = skipSimpleTexControlWordSpaces(text, environment.begin.span.to);
  let alignment: SimpleTexBoxAlignment = "center";
  if (text[cursor] === "[") {
    const optionEnd = findBalancedSimpleTexOptionalArgumentEnd(text, cursor);
    if (optionEnd === null) {
      return null;
    }
    alignment = parseSimpleTexBoxAlignment(text.slice(cursor + 1, optionEnd - 1));
    cursor = skipSimpleTexControlWordSpaces(text, optionEnd);
  }

  let height: TexLength | undefined;
  let unsupportedCommand = false;
  if (text[cursor] === "[") {
    const heightEnd = findBalancedSimpleTexOptionalArgumentEnd(text, cursor);
    if (heightEnd === null) {
      return null;
    }
    const parsedHeight = parseTexSemanticLength(text.slice(cursor + 1, heightEnd - 1));
    height = parsedHeight ?? undefined;
    unsupportedCommand ||= parsedHeight === null;
    cursor = skipSimpleTexControlWordSpaces(text, heightEnd);

    if (text[cursor] === "[") {
      const innerPositionEnd = findBalancedSimpleTexOptionalArgumentEnd(text, cursor);
      if (innerPositionEnd === null) {
        return null;
      }
      alignment = parseSimpleTexBoxAlignment(text.slice(cursor + 1, innerPositionEnd - 1));
      cursor = skipSimpleTexControlWordSpaces(text, innerPositionEnd);
    }
  }

  if (text[cursor] !== "{") {
    return null;
  }
  const widthGroupEnd = findBalancedSimpleTexGroupEnd(text, cursor);
  if (widthGroupEnd === null) {
    return null;
  }
  const parsedWidth = parseTexSemanticLength(text.slice(cursor + 1, widthGroupEnd - 1));
  unsupportedCommand ||= parsedWidth === null;

  const contentStart = widthGroupEnd;
  const body = buildSimpleTexParagraphIrForRange(
    text,
    contentStart,
    environment.contentSpan.to,
    sourceOffset,
    resolveColorAlias,
    activeBoxInheritedOptions
  );
  unsupportedCommand ||= body.unsupportedCommand;

  return {
    node: {
      kind: "box",
      text: text.slice(start, environment.span.to),
      command: "minipage",
      sourceStart: sourceOffset + start,
      sourceEnd: sourceOffset + environment.span.to,
      width: parsedWidth ?? texLength(0),
      ...(height !== undefined ? { height: height } : {}),
      alignment,
      content: text.slice(contentStart, environment.contentSpan.to),
      contentStart: sourceOffset + contentStart,
      contentEnd: sourceOffset + environment.contentSpan.to,
      body,
    },
    end: environment.span.to,
    unsupportedCommand,
  };
}

function parseSimpleTexBoxAlignment(raw: string): SimpleTexBoxAlignment {
  const value = raw.trim().toLowerCase();
  if (value === "t") {
    return "top";
  }
  if (value === "b") {
    return "bottom";
  }
  return "center";
}

function scanSimpleTexEnvironmentBoundary(
  syntax: TexSyntaxIndex,
  matchedBoundaryStarts: ReadonlySet<number>,
  start: number
): { boundary: "begin" | "end"; name: SimpleTexEnvironmentName; end: number } | null {
  const boundary = syntax.environmentBoundaryByStart.get(start);
  if (
    boundary &&
    matchedBoundaryStarts.has(start) &&
    (isSimpleTexEnvironmentName(boundary.name) || boundary.name === "table")
  ) {
    return {
      boundary: boundary.kind,
      name: boundary.name === "table" ? "center" : boundary.name,
      end: boundary.span.to,
    };
  }
  return null;
}

function isSimpleTexEnvironmentName(name: string): name is SimpleTexEnvironmentName {
  return isSimpleTexQuoteEnvironmentName(name) ||
    isSimpleTexTrivlistEnvironmentName(name) ||
    isSimpleTexListEnvironmentName(name);
}

interface MalformedSimpleTexEnvironmentBoundary {
  readonly kind: "begin" | "end";
  readonly name: SimpleTexEnvironmentName | "minipage";
  readonly end: number;
  readonly recovered: boolean;
}

function scanMalformedSimpleTexEnvironmentBoundary(
  text: string,
  syntax: TexSyntaxIndex,
  matchedBoundaryStarts: ReadonlySet<number>,
  start: number
): MalformedSimpleTexEnvironmentBoundary | null {
  if (matchedBoundaryStarts.has(start)) {
    return null;
  }
  const indexed = syntax.environmentBoundaryByStart.get(start);
  if (indexed && isRecoverableSimpleTexEnvironmentName(indexed.name)) {
    return {
      kind: indexed.kind,
      name: indexed.name,
      end: indexed.span.to,
      recovered: indexed.recovered,
    };
  }

  const control = syntax.controlByStart.get(start);
  const lexicalKind =
    text.startsWith("\\begin", start) &&
      !/[A-Za-z@]/u.test(text[start + "\\begin".length] ?? "")
      ? "begin"
      : text.startsWith("\\end", start) &&
          !/[A-Za-z@]/u.test(text[start + "\\end".length] ?? "")
        ? "end"
        : null;
  const kind =
    control?.kind === "word" &&
      (control.name === "begin" || control.name === "end")
      ? control.name
      : lexicalKind;
  if (!kind) {
    return null;
  }
  const commandEnd =
    control?.kind === "word" && control.name === kind
      ? control.commandSpan.to
      : start + `\\${kind}`.length;
  const groupStart = skipSimpleTexControlWordSpaces(text, commandEnd);
  if (text[groupStart] !== "{") {
    return null;
  }
  const indexedGroupEnd = findBalancedSimpleTexGroupEnd(text, groupStart);
  const lexicalGroupClose = text.indexOf("}", groupStart + 1);
  const groupEnd = indexedGroupEnd ??
    (lexicalGroupClose >= 0 ? lexicalGroupClose + 1 : null);
  const nameEnd = groupEnd === null ? text.length : groupEnd - 1;
  const name = text.slice(groupStart + 1, nameEnd).trim();
  if (!isRecoverableSimpleTexEnvironmentName(name)) {
    return null;
  }
  return {
    kind,
    name,
    end: groupEnd ?? text.length,
    recovered: groupEnd === null,
  };
}

function isRecoverableSimpleTexEnvironmentName(
  name: string
): name is SimpleTexEnvironmentName | "minipage" {
  return name === "minipage" || isSimpleTexEnvironmentName(name);
}

function malformedSimpleTexEnvironmentBoundaryDetail(
  boundary: MalformedSimpleTexEnvironmentBoundary
): string {
  if (boundary.recovered) {
    return `incomplete \\${boundary.kind}{${boundary.name}}`;
  }
  return boundary.kind === "begin"
    ? `missing \\end{${boundary.name}}`
    : `unexpected \\end{${boundary.name}}`;
}

function isInsideMatchedSimpleTexListEnvironment(
  environments: readonly TexSyntaxMatchedEnvironment[],
  sourceOffset: number
): boolean {
  return environments.some((environment) =>
    isSimpleTexListEnvironmentName(environment.name) &&
    environment.contentSpan.from <= sourceOffset &&
    sourceOffset < environment.contentSpan.to
  );
}

/**
 * Whether a quote environment whose source starts after `before` begins in
 * vertical mode: nothing but blanks since a blank line, \par, \\, \item or
 * an environment boundary. After text it continues the paragraph, and
 * Beamer's quote box is set in that paragraph's line.
 */
function quoteStartsInVerticalMode(before: string): boolean {
  let trimmed = before.replace(/%[^\n]*/gu, "");
  // Declarations do not start a paragraph.
  for (let previous = ""; previous !== trimmed;) {
    previous = trimmed;
    trimmed = trimmed.replace(/\\(?:tiny|scriptsize|footnotesize|small|normalsize|large|Large|LARGE|huge|Huge|normalfont|rmfamily|sffamily|ttfamily|bfseries|mdseries|itshape|slshape|upshape|scshape|em|centering|raggedright|raggedleft|relax|color\s*\{[^{}]*\})\s*$/u, "");
  }
  if (/\n[ \t]*\n\s*$/u.test(trimmed)) return true;
  const tail = trimmed.trimEnd();
  return tail === "" || /(?:\\par|\\\\(?:\*?\s*\[[^\]]*\])?|\\item(?:\s*<[^>]*>)?(?:\s*\[[^\]]*\])?|\\(?:begin|end)\s*\{[^{}]*\}(?:\s*\[[^\]]*\])?)$/u.test(tail);
}

/**
 * Whether text runs straight into the quote (`One\begin{quote}`): no space
 * between, so Beamer's quote box is set in the line of that text's last
 * word, not on a line of its own.
 */
function quoteAttachesToText(before: string): boolean {
  const trimmed = before.replace(/%[^\n]*\n[ \t]*/gu, "");
  return trimmed !== "" && !/\s$/u.test(trimmed) && !/\\[A-Za-z@]+$/u.test(trimmed) && !quoteStartsInVerticalMode(before);
}

type MutableSimpleTexQuoteRole = { -readonly [Key in keyof Extract<SimpleTexScopePathRole, { readonly kind: "quote" }>]: Extract<SimpleTexScopePathRole, { readonly kind: "quote" }>[Key] };

function isSimpleTexQuoteEnvironmentName(name: string): name is SimpleTexQuoteEnvironmentName {
  return name === "quote" || name === "quotation" || name === "verse";
}

function isSimpleTexTrivlistEnvironmentName(
  name: string
): name is SimpleTexTrivlistEnvironmentName {
  return name === "center" || name === "flushleft" || name === "flushright";
}

function isSimpleTexListEnvironmentName(name: string): name is SimpleTexListKind {
  return name === "itemize" || name === "enumerate" || name === "description" || name === "bibliography";
}

function simpleTexTrivlistAlignment(
  name: SimpleTexTrivlistEnvironmentName
): TexParagraphAlignment {
  if (name === "flushright") {
    return "ragged-left";
  }
  if (name === "flushleft") {
    return "ragged-right";
  }
  return "center";
}

function scanSimpleTexItemCommand(
  text: string,
  start: number,
  sourceOffset: number,
  resolveColorAlias?: ColorAliasResolver
): {
  node: SimpleTexItemNode;
  end: number;
  unsupportedCommand: boolean;
} | null {
  const commandEnd = scanSimpleTexControlWord(text, start, "item");
  if (commandEnd === null) {
    return null;
  }

  let end = skipSimpleTexControlWordSpaces(text, commandEnd);
  let labelNodes: readonly SimpleTexInlineNode[] | undefined;
  let labelSourceStart: number | undefined;
  let labelSourceEnd: number | undefined;
  let unsupportedCommand = false;
  if (text[end] === "[") {
    const labelEnd = findBalancedSimpleTexOptionalArgumentEnd(text, end);
    if (labelEnd === null) {
      return null;
    }
    const contentStart = end + 1;
    const contentEnd = labelEnd - 1;
    const labelScan = scanSimpleTexIrNodes(
      text.slice(contentStart, contentEnd),
      sourceOffset + contentStart,
      resolveColorAlias
    );
    const labelIsInline = labelScan.nodes.every(isSimpleTexInlineNode);
    labelNodes = labelIsInline
      ? labelScan.nodes.filter(isSimpleTexInlineNode)
      : [];
    labelSourceStart = sourceOffset + contentStart;
    labelSourceEnd = sourceOffset + contentEnd;
    unsupportedCommand = labelScan.unsupportedCommand || !labelIsInline;
    end = skipSimpleTexControlWordSpaces(text, labelEnd);
  }

  return {
    node: {
      kind: "item",
      text: text.slice(start, end),
      sourceStart: sourceOffset + start,
      sourceEnd: sourceOffset + end,
      ...(labelNodes !== undefined ? { labelNodes: labelNodes } : {}),
      ...(labelSourceStart !== undefined ? { labelSourceStart: labelSourceStart } : {}),
      ...(labelSourceEnd !== undefined ? { labelSourceEnd: labelSourceEnd } : {}),
    },
    end,
    unsupportedCommand,
  };
}

function scanSimpleTexFontCommand(
  text: string,
  start: number,
  sourceOffset: number,
  resolveColorAlias?: ColorAliasResolver
): {
  node: SimpleTexFontCommandNode;
  end: number;
  unsupportedCommand: boolean;
} | null {
  const command = scanSimpleTexFontCommandName(text, start);
  if (!command) {
    return null;
  }

  const groupStart = skipSimpleTexControlWordSpaces(text, command.end);
  if (text[groupStart] !== "{") {
    return null;
  }
  const extent = findSimpleTexGroupExtent(text, groupStart);
  if (extent === null) {
    return null;
  }

  const groupEnd = extent.end;
  const contentStart = groupStart + 1;
  const contentEnd = extent.contentEnd;
  const childScan = scanSimpleTexIrNodes(
    text.slice(contentStart, contentEnd),
    sourceOffset + contentStart,
    resolveColorAlias
  );
  const childrenAreInline = childScan.nodes.every(isSimpleTexInlineNode);
  return {
    node: {
      kind: "font-command",
      text: text.slice(start, groupEnd),
      command: command.name,
      sourceStart: sourceOffset + start,
      sourceEnd: sourceOffset + groupEnd,
      contentStart: sourceOffset + contentStart,
      contentEnd: sourceOffset + contentEnd,
      children: childrenAreInline
        ? childScan.nodes.filter(isSimpleTexInlineNode)
        : [],
    },
    end: groupEnd,
    unsupportedCommand: childScan.unsupportedCommand || !childrenAreInline,
  };
}

function scanSimpleTexMBoxCommand(
  text: string,
  start: number,
  sourceOffset: number,
  resolveColorAlias?: ColorAliasResolver
): {
  node: SimpleTexMBoxNode;
  end: number;
  unsupportedCommand: boolean;
} | null {
  const command = scanSimpleTexTextBoxCommandName(text, start);
  if (!command) {
    return null;
  }

  let cursor = skipSimpleTexControlWordSpaces(text, command.end);
  let boxWidth: TexLength | undefined;
  let boxAlign: SimpleTexTextBoxAlignment | undefined;
  let unsupportedDimension = false;
  if ((command.name === "makebox" || command.name === "framebox") && text[cursor] === "[") {
    const widthArgument = scanSimpleTexOptionalBracketArgument(text, cursor);
    if (!widthArgument) {
      return null;
    }
    const parsedWidth = parseTexDimensionText(widthArgument.content.trim());
    if (parsedWidth === null) {
      unsupportedDimension = true;
      boxWidth = texLength(0);
    } else {
      boxWidth = parsedWidth;
    }
    boxAlign = "center";
    cursor = skipSimpleTexControlWordSpaces(text, widthArgument.end);
    if (text[cursor] === "[") {
      const alignArgument = scanSimpleTexOptionalBracketArgument(text, cursor);
      if (!alignArgument) {
        return null;
      }
      boxAlign = simpleTexTextBoxAlignment(alignArgument.content.trim());
      cursor = skipSimpleTexControlWordSpaces(text, alignArgument.end);
    }
  } else if (command.name === "llap") {
    boxWidth = texLength(0);
    boxAlign = "right";
  } else if (command.name === "rlap") {
    boxWidth = texLength(0);
    boxAlign = "left";
  }

  const groupStart = cursor;
  if (text[groupStart] !== "{") {
    return null;
  }
  const groupEnd = findBalancedSimpleTexGroupEnd(text, groupStart);
  if (groupEnd === null) {
    return null;
  }

  const contentStart = groupStart + 1;
  const contentEnd = groupEnd - 1;
  const childScan = scanSimpleTexIrNodes(
    text.slice(contentStart, contentEnd),
    sourceOffset + contentStart,
    resolveColorAlias
  );
  const childrenAreInline = childScan.nodes.every(isSimpleTexInlineNode);
  const hasForcedBreak = childScan.nodes.some((node) => node.kind === "line-break");
  return {
    node: {
      kind: "mbox",
      command: command.name,
      text: text.slice(start, groupEnd),
      sourceStart: sourceOffset + start,
      sourceEnd: sourceOffset + groupEnd,
      content: text.slice(contentStart, contentEnd),
      contentStart: sourceOffset + contentStart,
      contentEnd: sourceOffset + contentEnd,
      children: childrenAreInline
        ? childScan.nodes.filter(isSimpleTexInlineNode)
        : [],
      ...(boxWidth !== undefined ? { boxWidth: boxWidth } : {}),
      ...(boxAlign !== undefined ? { boxAlign: boxAlign } : {}),
    },
    end: groupEnd,
    unsupportedCommand: unsupportedDimension || childScan.unsupportedCommand || !childrenAreInline || hasForcedBreak,
  };
}

const HORIZONTAL_SKIP_EM: Readonly<Record<string, { readonly factor: number; readonly kern: boolean }>> = {
  quad: { factor: 1, kern: false },
  qquad: { factor: 2, kern: false },
  enskip: { factor: 0.5, kern: false },
  enspace: { factor: 0.5, kern: true },
  thinspace: { factor: 1 / 6, kern: true },
  negthinspace: { factor: -1 / 6, kern: true },
};

/** `\hspace[*]{len}` and the em-sized spaces of the LaTeX kernel. */
function scanSimpleTexHorizontalSkip(
  text: string,
  start: number,
  sourceOffset: number
): { node: SimpleTexHorizontalSkipNode; end: number } | null {
  const command = getRecoveredTexSyntaxIndex(text, texFragmentParser).controlByStart.get(start);
  if (!command) return null;
  const sourceStart = sourceOffset + start;
  const commandEnd = command.commandSpan.to;
  if (command.kind === "symbol" && command.name === ",") {
    return { node: { kind: "hskip", text: text.slice(start, commandEnd), width: { kind: "contextual", raw: "1/6em", factor: 1 / 6, reference: "em" }, kern: true, sourceStart, sourceEnd: sourceOffset + commandEnd }, end: commandEnd };
  }
  if (command.kind !== "word") return null;
  const em = HORIZONTAL_SKIP_EM[command.name];
  if (em) {
    const end = skipSimpleTexControlWordSpaces(text, commandEnd);
    return {
      node: {
        kind: "hskip", text: text.slice(start, commandEnd),
        width: { kind: "contextual", raw: `${em.factor}em`, factor: em.factor, reference: "em" },
        ...(em.kern ? { kern: true as const } : {}), sourceStart, sourceEnd: sourceOffset + end,
      },
      end,
    };
  }
  const infiniteOrder = command.name === "hfil" ? 1 : command.name === "hfill" ? 2 : null;
  if (infiniteOrder !== null) {
    const end = skipSimpleTexControlWordSpaces(text, commandEnd);
    return {
      node: {
        kind: "hskip", text: text.slice(start, commandEnd), width: { kind: "contextual", raw: "0pt", factor: 0, reference: "em" },
        infiniteStretch: { coefficient: 1, order: infiniteOrder }, sourceStart, sourceEnd: sourceOffset + end,
      },
      end,
    };
  }
  if (command.name === "hskip" || command.name === "kern") return scanSimpleTexPrimitiveSkip(text, start, commandEnd, sourceOffset, command.name);
  if (command.name !== "hspace") return null;
  let cursor = commandEnd;
  const star = text[cursor] === "*";
  if (star) cursor += 1;
  cursor = skipSimpleTexControlWordSpaces(text, cursor);
  if (text[cursor] !== "{") return null;
  const groupEnd = findBalancedSimpleTexGroupEnd(text, cursor);
  if (groupEnd === null) return null;
  const rawWidth = text.slice(cursor + 1, groupEnd - 1);
  // \fill is 0pt plus 1fill; \stretch{n} is 0pt plus nfill.
  const fill = /^\s*\\(?:fill|stretch\s*\{\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+))\s*\})\s*$/u.exec(rawWidth);
  if (fill) {
    return {
      node: {
        kind: "hskip", text: text.slice(start, groupEnd), width: { kind: "contextual", raw: "0pt", factor: 0, reference: "em" },
        infiniteStretch: { coefficient: fill[1] === undefined ? 1 : Number(fill[1]), order: 2 },
        ...(star ? { star: true as const } : {}), sourceStart, sourceEnd: sourceOffset + groupEnd,
      },
      end: groupEnd,
    };
  }
  const width = parseTexDimensionExpression(rawWidth);
  if (!width) return null;
  return {
    node: { kind: "hskip", text: text.slice(start, groupEnd), width, ...(star ? { star: true as const } : {}), sourceStart, sourceEnd: sourceOffset + groupEnd },
    end: groupEnd,
  };
}

const TEX_PRIMITIVE_DIMEN = String.raw`[+-]?\s*(?:\d+(?:[.,]\d*)?|[.,]\d+)\s*(?:true\s*)?(?:pt|bp|cm|mm|in|pc|dd|cc|sp|em|ex)`;
const TEX_PRIMITIVE_SKIP = new RegExp(String.raw`^\s*(${TEX_PRIMITIVE_DIMEN})(?:\s*plus\s*(?:([+-]?\s*(?:\d+(?:\.\d*)?|\.\d+))\s*(fil{1,3})|${TEX_PRIMITIVE_DIMEN}))?(?:\s*minus\s*${TEX_PRIMITIVE_DIMEN})?(?:\s|(?![A-Za-z]))`, "u");

/**
 * The primitives `\hskip <glue>` and `\kern <dimen>` with a literal
 * dimension. Finite stretch and shrink are read and dropped (the line
 * breaker sees the natural width); `plus <n>fil` is infinite stretch.
 */
function scanSimpleTexPrimitiveSkip(
  text: string,
  start: number,
  commandEnd: number,
  sourceOffset: number,
  name: "hskip" | "kern"
): { node: SimpleTexHorizontalSkipNode; end: number } | null {
  const match = TEX_PRIMITIVE_SKIP.exec(text.slice(commandEnd));
  if (!match) return null;
  if (name === "kern" && /plus|minus/u.test(match[0])) return null;
  const width = parseTexDimensionExpression((match[1] ?? "").replace(/\s+/gu, "").replace(",", "."));
  if (!width) return null;
  // One optional space after the dimension belongs to it (the match ends with it).
  const end = commandEnd + match[0].length;
  const order = match[3] === undefined ? undefined : match[3].length - 2;
  return {
    node: {
      kind: "hskip", text: text.slice(start, end), width,
      ...(name === "kern" ? { kern: true as const } : {}),
      ...(order === 1 || order === 2 || order === 3 ? { infiniteStretch: { coefficient: Number((match[2] ?? "1").replace(/\s+/gu, "")), order } } : {}),
      sourceStart: sourceOffset + start, sourceEnd: sourceOffset + end,
    },
    end,
  };
}

function scanSimpleTexRuleCommand(
  text: string,
  start: number,
  sourceOffset: number
): {
  node: SimpleTexRuleNode;
  end: number;
  unsupportedCommand: boolean;
} | null {
  const strutEnd = scanSimpleTexControlWord(text, start, "strut");
  if (strutEnd !== null) return {
    node: { kind: "rule", text: text.slice(start, strutEnd), raise: texHBoxOffsetY(0), width: texLength(0), height: texLength(0), strut: true, sourceStart: sourceOffset + start, sourceEnd: sourceOffset + strutEnd },
    end: skipSimpleTexControlWordSpaces(text, strutEnd), unsupportedCommand: false,
  };
  const commandEnd = scanSimpleTexControlWord(text, start, "rule");
  if (commandEnd === null) {
    return null;
  }

  let cursor = skipSimpleTexControlWordSpaces(text, commandEnd);
  let raise = texHBoxOffsetY(0);
  let unsupportedDimension = false;
  if (text[cursor] === "[") {
    const raiseArgument = scanSimpleTexOptionalBracketArgument(text, cursor);
    if (!raiseArgument) {
      return null;
    }
    const parsedRaise = parseTexDimensionText(raiseArgument.content.trim());
    if (parsedRaise === null) {
      unsupportedDimension = true;
    } else {
      raise = texHBoxOffsetY(parsedRaise);
    }
    cursor = skipSimpleTexControlWordSpaces(text, raiseArgument.end);
  }

  const widthArgument = scanSimpleTexRequiredDimensionGroupArgument(text, cursor);
  if (!widthArgument) {
    return null;
  }
  const width = widthArgument.value ?? texLength(0);
  unsupportedDimension ||= widthArgument.value === null;
  cursor = skipSimpleTexControlWordSpaces(text, widthArgument.end);

  const heightArgument = scanSimpleTexRequiredDimensionGroupArgument(text, cursor);
  if (!heightArgument) {
    return null;
  }
  const height = heightArgument.value ?? texLength(0);
  unsupportedDimension ||= heightArgument.value === null;

  const end = heightArgument.end;
  return {
    node: {
      kind: "rule",
      text: text.slice(start, end),
      raise,
      width,
      height,
      sourceStart: sourceOffset + start,
      sourceEnd: sourceOffset + end,
    },
    end,
    unsupportedCommand: unsupportedDimension,
  };
}

function scanSimpleTexIncludeGraphicsCommand(
  text: string,
  start: number,
  sourceOffset: number
): {
  node: SimpleTexIncludeGraphicsNode;
  end: number;
} | null {
  const commandEnd = scanSimpleTexControlWord(text, start, "includegraphics");
  if (commandEnd === null) {
    return null;
  }

  let cursor = skipSimpleTexControlWordSpaces(text, commandEnd);
  // graphicx: the star form "just adds clip to the list of keys".
  const starred = text[cursor] === "*";
  if (starred) cursor = skipSimpleTexControlWordSpaces(text, cursor + 1);
  let optionList: OptionListAst | undefined;
  if (text[cursor] === "[") {
    const optionsArgument = scanSimpleTexOptionalBracketArgument(text, cursor);
    if (!optionsArgument) {
      return null;
    }
    optionList = parseOptionListRaw(
      text.slice(cursor, optionsArgument.end),
      sourceOffset + cursor
    );
    cursor = skipSimpleTexControlWordSpaces(text, optionsArgument.end);
  }
  let corners: SimpleTexGraphicsOptions | null = null;
  if (optionList && text[cursor] === "[") {
    const upper = scanSimpleTexOptionalBracketArgument(text, cursor);
    if (!upper) return null;
    corners = parseSimpleTexGraphicsCornerOptions(optionList.raw.slice(1, -1), upper.content, starred);
    cursor = skipSimpleTexControlWordSpaces(text, upper.end);
  }

  const groupStart = cursor;
  if (text[groupStart] !== "{") {
    return null;
  }
  const groupEnd = findBalancedSimpleTexGroupEnd(text, groupStart);
  if (groupEnd === null) {
    return null;
  }

  const filenameStart = groupStart + 1;
  const filenameEnd = groupEnd - 1;
  return {
    node: {
      kind: "includegraphics",
      text: text.slice(start, groupEnd),
      filename: text.slice(filenameStart, filenameEnd).trim(),
      filenameStart: sourceOffset + filenameStart,
      filenameEnd: sourceOffset + filenameEnd,
      options: corners ?? parseSimpleTexGraphicsOptions(optionList, starred),
      sourceStart: sourceOffset + start,
      sourceEnd: sourceOffset + groupEnd,
    },
    end: groupEnd,
  };
}

function parseSimpleTexGraphicsOptions(
  optionList?: OptionListAst,
  starred = false
): SimpleTexGraphicsOptions {
  let width: TexDimensionExpression | undefined;
  let height: TexDimensionExpression | undefined;
  let scale: number | undefined;
  let keepAspectRatio = false;
  let page: SimpleTexGraphicsPageOption | undefined;
  let trim: SimpleTexGraphicsTrim | undefined;
  let viewport: SimpleTexGraphicsViewport | undefined;
  // Set before the keys are read, so an explicit clip=false still wins.
  let clip: boolean | undefined = starred ? true : undefined;
  let draft: boolean | undefined;
  const sizeKeys: SimpleTexGraphicsSizeKey[] = [];
  let origin: string | undefined;
  const ignored: SimpleTexGraphicsIgnoredKey[] = [];
  for (const entry of optionList?.entries ?? []) {
    const reason = simpleTexGraphicsIgnoredKey(entry);
    if (reason) ignored.push({ key: entry.kind === "unknown" ? "" : entry.key, raw: entry.raw, span: entry.span, reason });
    const key = entry.kind === "unknown" ? "" : entry.key;
    const value = entry.kind === "kv" ? entry.valueRaw : "";
    const hasValue = entry.kind === "kv";
    if ((key === "width" || key === "height" || key === "totalheight") && hasValue) {
      const bare = stripSingleSimpleTexBraceLayer(value).trim();
      const parsed = bare === "!" ? null : parseTexDimensionExpression(bare);
      if (bare === "!" || parsed !== null) sizeKeys.push({ key, value: parsed });
    }
    if ((key === "scale" || key === "angle") && hasValue) {
      const parsed = Number(stripSingleSimpleTexBraceLayer(value).trim());
      if (Number.isFinite(parsed) && (key === "angle" || parsed > 0)) sizeKeys.push({ key, value: parsed });
    }
    if (key === "origin") {
      const parsed = hasValue ? stripSingleSimpleTexBraceLayer(value).trim() : "c";
      if (/^[lrcbtB]+$/u.test(parsed)) origin = parsed;
      continue;
    }
    if (key === "width") {
      const parsed = parseTexDimensionExpression(value);
      if (parsed !== null) {
        width = parsed;
      }
      continue;
    }
    if (key === "height") {
      const parsed = parseTexDimensionExpression(value);
      if (parsed !== null) {
        height = parsed;
      }
      continue;
    }
    if (key === "scale") {
      const parsed = Number(value);
      if (Number.isFinite(parsed) && parsed > 0) {
        scale = parsed;
      }
      continue;
    }
    if (key === "keepaspectratio") {
      keepAspectRatio = !hasValue || simpleTexBooleanOptionValue(value);
      continue;
    }
    if (key === "page") {
      const normalizedPage = stripSingleSimpleTexBraceLayer(value);
      if (!hasValue || !/^\d+$/u.test(normalizedPage)) {
        page = invalidSimpleTexGraphicsPageOption(value);
        continue;
      }
      const pageNumber = Number(normalizedPage);
      page = Number.isSafeInteger(pageNumber) && pageNumber >= 1
        ? { status: "valid", pageNumber }
        : invalidSimpleTexGraphicsPageOption(value);
      continue;
    }
    // trim, viewport and bb (pdftex.def: "equivalent to viewport") all set
    // \Gin@viewport@code: the last one wins.
    if (key === "trim") {
      const parsed = parseSimpleTexGraphicsQuad(value);
      if (parsed) {
        viewport = undefined;
        trim = {
          left: parsed[0],
          bottom: parsed[1],
          right: parsed[2],
          top: parsed[3],
        };
      }
      continue;
    }
    if (key === "viewport" || key === "bb") {
      const parsed = parseSimpleTexGraphicsQuad(value);
      if (parsed) {
        trim = undefined;
        viewport = {
          llx: parsed[0],
          lly: parsed[1],
          urx: parsed[2],
          ury: parsed[3],
        };
      }
      continue;
    }
    if (key === "clip") {
      clip = !hasValue || simpleTexBooleanOptionValue(value);
    }
    if (key === "draft") {
      draft = !hasValue || simpleTexBooleanOptionValue(value);
    }
  }
  return {
    ...(width !== undefined ? { width: width } : {}),
    ...(height !== undefined ? { height: height } : {}),
    ...(scale !== undefined ? { scale: scale } : {}),
    ...(keepAspectRatio ? { keepAspectRatio } : {}),
    ...(page ? { page: page } : {}),
    ...(trim ? { trim: trim } : {}),
    ...(viewport ? { viewport: viewport } : {}),
    ...(clip !== undefined ? { clip: clip } : {}),
    ...(draft !== undefined ? { draft } : {}),
    ...(sizeKeys.length ? { sizeKeys } : {}),
    ...(origin !== undefined ? { origin } : {}),
    ...(ignored.length ? { ignored } : {}),
    ...(optionList ? { optionList: optionList } : {}),
    raw: optionList?.raw.slice(1, -1) ?? "",
  };
}

// graphicx.sty's Gin keys, by what the preview does with them.
const GRAPHICS_SILENT_KEYS: ReadonlySet<string> = new Set(["alt", "actualtext", "artifact", "quiet", "hiresbb", "interpolate"]);
const GRAPHICS_DRIVER_KEYS: ReadonlySet<string> = new Set(["bbllx", "bblly", "bburx", "bbury", "natwidth", "natheight"]);
const GRAPHICS_UNDRAWN_KEYS: ReadonlySet<string> = new Set(["pagebox", "decodearray", "type", "ext", "read", "command"]);
const GRAPHICS_BOOLEAN_KEYS: ReadonlySet<string> = new Set(["keepaspectratio", "clip", "draft"]);

function simpleTexGraphicsIgnoredKey(entry: OptionListAst["entries"][number]): SimpleTexGraphicsIgnoredKey["reason"] | null {
  if (entry.kind === "unknown") return "unknown";
  const key = entry.key;
  const value = entry.kind === "kv" ? stripSingleSimpleTexBraceLayer(entry.valueRaw).trim() : null;
  if (GRAPHICS_SILENT_KEYS.has(key) || GRAPHICS_BOOLEAN_KEYS.has(key)) return null;
  if (GRAPHICS_DRIVER_KEYS.has(key)) return "driver";
  if (GRAPHICS_UNDRAWN_KEYS.has(key)) return key === "pagebox" && value === "cropbox" ? null : "undrawn";
  switch (key) {
    case "width": case "height": case "totalheight":
      return value !== null && (value === "!" || parseTexDimensionExpression(value) !== null) ? null : "invalid";
    case "scale": return value !== null && Number(value) > 0 ? null : "invalid";
    case "angle": return value !== null && value !== "" && Number.isFinite(Number(value)) ? null : "invalid";
    case "origin": return value === null || /^[lrcbtB]+$/u.test(value) ? null : "invalid";
    case "page": return value !== null && /^\d+$/u.test(value) && Number(value) >= 1 ? null : "invalid";
    case "trim": case "viewport": case "bb": return value !== null && parseSimpleTexGraphicsQuad(value) ? null : "invalid";
    default: return "unknown";
  }
}

/**
 * graphics.sty's `\includegraphics[llx,lly][urx,ury]{file}`, which graphicx
 * keeps whenever two optional arguments appear; pdftex.def reads the corners
 * as a viewport (\Gin@iii@vp), with bp as the default unit.
 */
function parseSimpleTexGraphicsCornerOptions(lower: string, upper: string, starred: boolean): SimpleTexGraphicsOptions {
  const pair = (raw: string) => {
    const parts = raw.split(",");
    if (parts.length !== 2) return null;
    const values = parts.map((part) => parseSimpleTexGraphicsDimension(part));
    return values[0] != null && values[1] != null ? [values[0], values[1]] as const : null;
  };
  const ll = pair(lower);
  const ur = pair(upper);
  return {
    ...(ll && ur ? { viewport: { llx: ll[0], lly: ll[1], urx: ur[0], ury: ur[1] } } : {}),
    ...(starred ? { clip: true } : {}),
    raw: "",
  };
}

function invalidSimpleTexGraphicsPageOption(raw: string): SimpleTexGraphicsPageOption {
  return {
    status: "invalid",
    raw,
    reason: "PDF page option must be a positive integer.",
  };
}

function simpleTexBooleanOptionValue(value: string): boolean {
  const normalized = value.trim().toLowerCase();
  return normalized !== "false" && normalized !== "0" && normalized !== "no";
}

function parseSimpleTexGraphicsQuad(raw: string): [TexLength, TexLength, TexLength, TexLength] | null {
  const parts = splitSimpleTexGraphicsDimensionList(stripSingleSimpleTexBraceLayer(raw));
  if (parts.length !== 4) {
    return null;
  }
  const parsed = parts.map((part) =>
    parseSimpleTexGraphicsDimension(stripSingleSimpleTexBraceLayer(part))
  );
  if (parsed.includes(null)) {
    return null;
  }
  const [left, bottom, right, top] = parsed;
  if (left == null || bottom == null || right == null || top == null) return null;
  return [left, bottom, right, top];
}

function parseSimpleTexGraphicsDimension(raw: string): TexLength | null {
  const trimmed = raw.trim();
  const explicit = parseTexDimensionText(trimmed);
  if (explicit !== null) {
    return explicit;
  }
  const bare = /^([+-]?(?:\d+(?:\.\d*)?|\.\d+))$/.exec(trimmed);
  if (!bare) {
    return null;
  }
  const value = Number(bare[1]);
  return Number.isFinite(value)
    ? texLength(value * TEX_GRAPHICS_BARE_NUMBER_UNIT_PT)
    : null;
}

function splitSimpleTexGraphicsDimensionList(raw: string): string[] {
  const parts: string[] = [];
  let start = 0;
  let braceDepth = 0;
  for (let index = 0; index < raw.length; index += 1) {
    const char = raw.charAt(index);
    if (char === "{") {
      braceDepth += 1;
      continue;
    }
    if (char === "}" && braceDepth > 0) {
      braceDepth -= 1;
      continue;
    }
    if (/\s/.test(char) && braceDepth === 0) {
      if (index > start) {
        parts.push(raw.slice(start, index));
      }
      start = index + 1;
    }
  }
  if (raw.length > start) {
    parts.push(raw.slice(start));
  }
  return parts.map((part) => part.trim()).filter(Boolean);
}

function stripSingleSimpleTexBraceLayer(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("{") || !trimmed.endsWith("}")) {
    return trimmed;
  }
  const end = findBalancedSimpleTexGroupEnd(trimmed, 0);
  return end === trimmed.length ? trimmed.slice(1, -1).trim() : trimmed;
}

function scanSimpleTexRaiseBoxCommand(
  text: string,
  start: number,
  sourceOffset: number,
  resolveColorAlias?: ColorAliasResolver
): {
  node: SimpleTexRaiseBoxNode;
  end: number;
  unsupportedCommand: boolean;
} | null {
  const commandEnd = scanSimpleTexControlWord(text, start, "raisebox");
  if (commandEnd === null) {
    return null;
  }

  let cursor = skipSimpleTexControlWordSpaces(text, commandEnd);
  const liftArgument = scanSimpleTexRequiredDimensionGroupArgument(text, cursor);
  if (!liftArgument) {
    return null;
  }
  const lift = texHBoxOffsetY(liftArgument.value ?? 0);
  let unsupportedDimension = liftArgument.value === null;
  cursor = skipSimpleTexControlWordSpaces(text, liftArgument.end);

  let boxHeight: TexLength | undefined;
  let boxDepth: TexLength | undefined;
  let hasHeightArgument = false;
  let heightArgumentIsEmpty = false;
  if (text[cursor] === "[") {
    const heightArgument = scanSimpleTexOptionalBracketArgument(text, cursor);
    if (!heightArgument) {
      return null;
    }
    hasHeightArgument = true;
    const trimmedHeight = heightArgument.content.trim();
    if (trimmedHeight !== "") {
      const parsedHeight = parseTexDimensionText(trimmedHeight);
      if (parsedHeight === null) {
        unsupportedDimension = true;
      } else {
        boxHeight = parsedHeight;
      }
    } else {
      heightArgumentIsEmpty = true;
    }
    cursor = skipSimpleTexControlWordSpaces(text, heightArgument.end);
  }

  if (hasHeightArgument && text[cursor] === "[") {
    const depthArgument = scanSimpleTexOptionalBracketArgument(text, cursor);
    if (!depthArgument) {
      return null;
    }
    if (heightArgumentIsEmpty) {
      unsupportedDimension = true;
    }
    const parsedDepth = parseTexDimensionText(depthArgument.content.trim());
    if (parsedDepth === null) {
      unsupportedDimension = true;
    } else {
      boxDepth = parsedDepth;
    }
    cursor = skipSimpleTexControlWordSpaces(text, depthArgument.end);
  }

  const groupStart = cursor;
  if (text[groupStart] !== "{") {
    return null;
  }
  const groupEnd = findBalancedSimpleTexGroupEnd(text, groupStart);
  if (groupEnd === null) {
    return null;
  }

  const contentStart = groupStart + 1;
  const contentEnd = groupEnd - 1;
  const childScan = scanSimpleTexIrNodes(
    text.slice(contentStart, contentEnd),
    sourceOffset + contentStart,
    resolveColorAlias
  );
  const childrenAreInline = childScan.nodes.every(isSimpleTexInlineNode);
  const hasForcedBreak = childScan.nodes.some((node) => node.kind === "line-break");
  return {
    node: {
      kind: "raisebox",
      text: text.slice(start, groupEnd),
      lift,
      ...(boxHeight !== undefined ? { boxHeight: boxHeight } : {}),
      ...(boxDepth !== undefined ? { boxDepth: boxDepth } : {}),
      sourceStart: sourceOffset + start,
      sourceEnd: sourceOffset + groupEnd,
      content: text.slice(contentStart, contentEnd),
      contentStart: sourceOffset + contentStart,
      contentEnd: sourceOffset + contentEnd,
      children: childrenAreInline
        ? childScan.nodes.filter(isSimpleTexInlineNode)
        : [],
    },
    end: groupEnd,
    unsupportedCommand: unsupportedDimension || childScan.unsupportedCommand || !childrenAreInline || hasForcedBreak,
  };
}

function scanSimpleTexDimensionBoxCommand(
  text: string,
  start: number,
  sourceOffset: number,
  resolveColorAlias?: ColorAliasResolver
): {
  node: SimpleTexDimensionBoxNode;
  end: number;
  unsupportedCommand: boolean;
} | null {
  const command = scanSimpleTexDimensionBoxCommandName(text, start);
  if (!command) {
    return null;
  }

  const groupStart = skipSimpleTexControlWordSpaces(text, command.end);
  if (text[groupStart] !== "{") {
    return null;
  }
  const groupEnd = findBalancedSimpleTexGroupEnd(text, groupStart);
  if (groupEnd === null) {
    return null;
  }

  const contentStart = groupStart + 1;
  const contentEnd = groupEnd - 1;
  const childScan = scanSimpleTexIrNodes(
    text.slice(contentStart, contentEnd),
    sourceOffset + contentStart,
    resolveColorAlias
  );
  const childrenAreInline = childScan.nodes.every(isSimpleTexInlineNode);
  const hasForcedBreak = childScan.nodes.some((node) => node.kind === "line-break");
  return {
    node: {
      kind: "dimension-box",
      command: command.name,
      text: text.slice(start, groupEnd),
      sourceStart: sourceOffset + start,
      sourceEnd: sourceOffset + groupEnd,
      content: text.slice(contentStart, contentEnd),
      contentStart: sourceOffset + contentStart,
      contentEnd: sourceOffset + contentEnd,
      children: childrenAreInline
        ? childScan.nodes.filter(isSimpleTexInlineNode)
        : [],
    },
    end: groupEnd,
    unsupportedCommand: childScan.unsupportedCommand || !childrenAreInline || hasForcedBreak,
  };
}

function scanSimpleTexDimensionBoxCommandName(
  text: string,
  start: number
): { readonly name: SimpleTexDimensionBoxCommandName; readonly end: number } | null {
  for (const name of SIMPLE_TEX_DIMENSION_BOX_COMMAND_NAMES) {
    const end = scanSimpleTexControlWord(text, start, name);
    if (end !== null) {
      return { name, end };
    }
  }
  return null;
}

function scanSimpleTexTextBoxCommandName(
  text: string,
  start: number
): { readonly name: SimpleTexTextBoxCommandName; readonly end: number } | null {
  for (const name of SIMPLE_TEX_TEXT_BOX_COMMAND_NAMES) {
    const end = scanSimpleTexControlWord(text, start, name);
    if (end !== null) {
      return { name, end };
    }
  }
  return null;
}

function scanSimpleTexOptionalBracketArgument(
  text: string,
  start: number
): { readonly content: string; readonly end: number } | null {
  const end = findBalancedSimpleTexOptionalArgumentEnd(text, start);
  if (end === null) {
    return null;
  }
  return {
    content: text.slice(start + 1, end - 1),
    end,
  };
}

/** A braced argument; with `recover`, a content argument left open while editing (T2) counts too. */
function scanSimpleTexRequiredGroupArgument(
  text: string,
  start: number,
  recover = false
): {
  readonly content: string;
  readonly contentStart: number;
  readonly contentEnd: number;
  readonly end: number;
} | null {
  if (text[start] !== "{") return null;
  const extent = recover ? findSimpleTexGroupExtent(text, start) : null;
  const end = extent?.end ?? findBalancedSimpleTexGroupEnd(text, start);
  if (end === null) return null;
  const contentEnd = extent?.contentEnd ?? end - 1;
  return {
    content: text.slice(start + 1, contentEnd),
    contentStart: start + 1,
    contentEnd,
    end,
  };
}

function scanSimpleTexRequiredDimensionGroupArgument(
  text: string,
  start: number
): { readonly value: TexLength | null; readonly end: number } | null {
  if (text[start] !== "{") {
    return null;
  }
  const groupEnd = findBalancedSimpleTexGroupEnd(text, start);
  if (groupEnd === null) {
    return null;
  }
  return {
    value: parseTexDimensionText(text.slice(start + 1, groupEnd - 1).trim()),
    end: groupEnd,
  };
}

export function simpleTexTextBoxAlignment(value: string): SimpleTexTextBoxAlignment {
  switch (value) {
    case "l":
    case "t":
      return "left";
    case "r":
    case "b":
      return "right";
    case "s":
      return "stretch";
    case "c":
    default:
      return "center";
  }
}

function scanSimpleTexFontCommandName(
  text: string,
  start: number
): { name: SimpleTexFontCommandName; end: number } | null {
  for (const name of SIMPLE_TEX_FONT_COMMAND_NAMES) {
    const end = scanSimpleTexControlWord(text, start, name);
    if (end !== null) {
      return { name, end };
    }
  }
  return null;
}

function scanSimpleTexFontDeclaration(
  text: string,
  start: number,
  sourceOffset: number
): {
  node: SimpleTexFontDeclarationNode;
  end: number;
} | null {
  const command = scanSimpleTexFontDeclarationName(text, start);
  if (!command) {
    return null;
  }
  return {
    node: {
      kind: "font-declaration",
      text: text.slice(start, command.end),
      command: command.name,
      sourceStart: sourceOffset + start,
      sourceEnd: sourceOffset + command.end,
    },
    end: command.end,
  };
}

function scanSimpleTexFontDeclarationName(
  text: string,
  start: number
): { name: SimpleTexFontDeclarationName; end: number } | null {
  for (const name of SIMPLE_TEX_FONT_DECLARATION_NAMES) {
    const end = scanSimpleTexControlWord(text, start, name);
    if (end !== null) {
      return { name, end };
    }
  }
  return null;
}

/** Toplevel preamble register declarations; braced local groups remain scoped. */
export function parseSimpleTexTabularRegisters(text: string): TexTabularRegisters {
  let registers: TexTabularRegisters = {};
  let font: TexTabularAssignmentFont = {};
  for (const node of scanSimpleTexIrNodes(text).nodes) {
    if (node.kind === "font-declaration") font = simpleTexFontStateForDeclaration({ family: font.family ?? defaultSimpleTexFontState.family, series: font.series ?? defaultSimpleTexFontState.series, shape: font.shape ?? defaultSimpleTexFontState.shape, ...(!(font.sizePt === undefined) ? { sizePt: texLength(font.sizePt) } : {}) }, node.command);
    if (node.kind === "style-declaration") {
      if (node.tabularRegisters) registers = { ...registers, ...snapshotTabularRegisters(node.tabularRegisters, font) };
      if (node.sizePt !== undefined) font = { ...font, sizePt: node.sizePt };
    }
  }
  return registers;
}

function snapshotTabularRegisters(registers: TexTabularRegisters, font: TexTabularAssignmentFont): TexTabularRegisters {
  return Object.fromEntries(Object.entries(registers).map(([name, value]) => [name, typeof value === "string" ? { value, font: { ...(font.family !== undefined ? { family: font.family } : {}), ...(font.series !== undefined ? { series: font.series } : {}), ...(font.shape !== undefined ? { shape: font.shape } : {}), ...(font.sizePt !== undefined ? { sizePt: font.sizePt } : {}) } } : value]));
}

/** Stock url.sty: typewriter glyphs with binary/relation break penalties. */
function scanSimpleTexUrl(text: string, start: number, sourceOffset: number): { node: SimpleTexFontCommandNode; end: number } | null {
  const commandEnd = scanSimpleTexControlWord(text, start, "url");
  if (commandEnd === null) return null;
  const open = skipSimpleTexControlWordSpaces(text, commandEnd);
  if (text[open] !== "{") return null;
  let depth = 1;
  let end = open + 1;
  for (; end < text.length; end++) {
    if (text[end] === "{") depth++;
    if (text[end] === "}" && --depth === 0) break;
  }
  if (end >= text.length) return null;
  const children: SimpleTexInlineNode[] = [];
  const breaks = new Set(".@\\/!_|;>]),?&'+=#%");
  const opening = new Set("([{<");
  const atoms = Array.from({ length: end - open - 1 }, (_, index) => {
    const from = open + 1 + index;
    const char = text.charAt(from);
    return { from, char, mathClass: char === ":" ? 3 : opening.has(char) ? 4 : breaks.has(char) ? 2 : 0 };
  }).filter(atom => !/[ \t\r\n]/u.test(atom.char));
  // url.sty uses math atoms. TeX demotes binary atoms after open/bin/rel
  // atoms, before relations, and at either end of the formula.
  for (let index = 0; index < atoms.length; index++) {
    const atom = requireArrayValue(atoms, index);
    const previous = atoms[index - 1];
    if (atom.mathClass === 2 && (!previous || [2, 3, 4].includes(previous.mathClass))) atom.mathClass = 0;
    if (atom.mathClass === 3 && previous?.mathClass === 2) previous.mathClass = 0;
  }
  const lastAtom = atoms.at(-1);
  if (lastAtom?.mathClass === 2) lastAtom.mathClass = 0;
  for (let index = 0; index < atoms.length; index++) {
    const atom = requireArrayValue(atoms, index);
    const next = atoms[index + 1];
    const penalty = next && next.mathClass !== 4 && (atom.mathClass === 2 || atom.mathClass === 3) ? atom.mathClass === 3 ? 500 : 700 : undefined;
    children.push({ kind: "text", text: atom.char, sourceStart: sourceOffset + atom.from, sourceEnd: sourceOffset + atom.from + 1, ...(penalty !== undefined ? { breakAfterPenalty: penalty } : {}) });
  }
  return { node: { kind: "font-command", command: "texttt", text: text.slice(start, end + 1), sourceStart: sourceOffset + start, sourceEnd: sourceOffset + end + 1, contentStart: sourceOffset + open + 1, contentEnd: sourceOffset + end, children }, end: end + 1 };
}

function scanSimpleTexTabularRegister(text: string, start: number, sourceOffset: number): { node: SimpleTexStyleDeclarationNode; end: number } | null {
  const command = /^\\(setlength|renewcommand|def)\b/u.exec(text.slice(start));
  if (!command) return null;
  let cursor = start + command[0].length;
  if (command[1] === "renewcommand" && text[cursor] === "*") cursor++;
  if (command[1] === "def") {
    cursor = skipSimpleTexControlWordSpaces(text, cursor);
    const registerEnd = scanSimpleTexControlWord(text, cursor, "arraystretch");
    const value = registerEnd === null ? null : tabularGroup(text, registerEnd);
    if (!value || !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/u.test(value.content.trim())) return null;
    return { node: { kind: "style-declaration", text: text.slice(start, value.end), sourceStart: sourceOffset + start, sourceEnd: sourceOffset + value.end, tabularRegisters: { arraystretch: Number(value.content) } }, end: value.end };
  }
  const register = tabularGroup(text, cursor);
  const value = register && tabularGroup(text, register.end);
  if (!register || !value) return null;
  const name = register.content.trim().replace(/^\\/u, "");
  const names: readonly string[] = ["tabcolsep", "arrayrulewidth", "doublerulesep", "extrarowheight", "heavyrulewidth", "lightrulewidth", "cmidrulewidth", "aboverulesep", "belowrulesep", "abovetopsep", "belowbottomsep", "cmidrulekern", "defaultaddspace"];
  if (command[1] === "setlength" && !names.includes(name)) return null;
  if (command[1] === "renewcommand" && (name !== "arraystretch" || !Number.isFinite(Number(value.content)))) return null;
  return { node: { kind: "style-declaration", text: text.slice(start, value.end), sourceStart: sourceOffset + start, sourceEnd: sourceOffset + value.end, tabularRegisters: command[1] === "renewcommand" ? { arraystretch: Number(value.content) } : { [name]: value.content } }, end: value.end };
}

function scanSimpleTexListRegister(text: string, start: number, sourceOffset: number): { node: SimpleTexStyleDeclarationNode; end: number } | null {
  const command = /^\\setlength\b/u.exec(text.slice(start));
  if (!command) return null;
  const register = tabularGroup(text, start + command[0].length);
  const value = register && tabularGroup(text, register.end);
  if (!register || !value) return null;
  const name = register.content.trim().replace(/^\\/u, "");
  if (name !== "itemsep" && name !== "parsep" && name !== "parskip") return null;
  // Keep authored glue until the active font is known at the assignment site.
  const parts = value.content.trim().split(/\s+(?:plus|minus)\s+/u);
  if (!parts.every(part => parseTexDimensionExpression(part) != null)) return null;
  return { node: { kind: "style-declaration", text: text.slice(start, value.end),
    listRegisters: { [name]: value.content }, sourceStart: sourceOffset + start, sourceEnd: sourceOffset + value.end }, end: value.end };
}

function scanSimpleTexStyleDeclaration(
  text: string,
  start: number,
  sourceOffset: number,
  resolveColorAlias?: ColorAliasResolver
): { node: SimpleTexStyleDeclarationNode; end: number } | null {
  for (const name of [
    "tiny", "scriptsize", "footnotesize", "small", "normalsize",
    "large", "Large", "LARGE", "huge", "Huge",
    "pgfutil@font@tiny", "pgfutil@font@scriptsize",
    "pgfutil@font@footnotesize", "pgfutil@font@small",
    "pgfutil@font@normalsize", "pgfutil@font@large",
    "pgfutil@font@Large", "pgfutil@font@LARGE",
    "pgfutil@font@huge", "pgfutil@font@Huge",
  ] as const) {
    const end = scanSimpleTexControlWord(text, start, name);
    if (end !== null) {
      return {
        node: {
          kind: "style-declaration",
          text: text.slice(start, end),
          sizeCommand: name.replace("pgfutil@font@", ""),
          sizePt: texLength(DEFAULT_TEXT_FONT_SIZE * (FONT_SIZE_COMMAND_FACTORS[`\\${name}`] ?? 1)),
          sourceStart: sourceOffset + start,
          sourceEnd: sourceOffset + end,
        },
        end,
      };
    }
  }

  const fontsizeEnd = scanSimpleTexControlWord(text, start, "fontsize");
  if (fontsizeEnd === null) {
    return scanSimpleTexColorDeclaration(text, start, sourceOffset, resolveColorAlias);
  }
  let cursor = skipSimpleTexControlWordSpaces(text, fontsizeEnd);
  const size = scanSimpleTexRequiredGroupArgument(text, cursor);
  if (!size) return null;
  cursor = skipSimpleTexControlWordSpaces(text, size.end);
  const baselineSkip = scanSimpleTexRequiredGroupArgument(text, cursor);
  if (!baselineSkip) return null;
  cursor = skipSimpleTexControlWordSpaces(text, baselineSkip.end);
  const selectfontEnd = scanSimpleTexControlWord(text, cursor, "selectfont");
  if (selectfontEnd === null) return null;
  const fontDimension = (value: string): TexLength | null => /^[-+]?(?:\d+(?:\.\d*)?|\.\d+)$/u.test(value.trim())
    ? texLength(Number(value.trim())) : parseTexDimensionText(value.trim());
  const sizePt = fontDimension(size.content);
  const baselineSkipPt = fontDimension(baselineSkip.content);
  if (sizePt === null || sizePt <= 0) return null;
  return {
    node: {
      kind: "style-declaration",
      text: text.slice(start, selectfontEnd),
      sizePt,
      ...(baselineSkipPt != null ? { baselineSkipPt } : {}),
      sourceStart: sourceOffset + start,
      sourceEnd: sourceOffset + selectfontEnd,
    },
    end: selectfontEnd,
  };
}

function scanSimpleTexColorDeclaration(
  text: string,
  start: number,
  sourceOffset: number,
  resolveColorAlias?: ColorAliasResolver
): { node: SimpleTexStyleDeclarationNode; end: number } | null {
  const commandEnd = scanSimpleTexControlWord(text, start, "color");
  if (commandEnd === null) return null;
  let cursor = skipSimpleTexControlWordSpaces(text, commandEnd);
  let model: string | undefined;
  if (text[cursor] === "[") {
    const argument = scanSimpleTexOptionalBracketArgument(text, cursor);
    if (!argument) return null;
    model = argument.content.trim();
    cursor = skipSimpleTexControlWordSpaces(text, argument.end);
  }
  const argument = scanSimpleTexRequiredGroupArgument(text, cursor);
  if (!argument) return null;
  const color = normalizeSimpleTexColor(argument.content, model, resolveColorAlias);
  if (!color) return null;
  return {
    node: {
      kind: "style-declaration",
      text: text.slice(start, argument.end),
      color,
      sourceStart: sourceOffset + start,
      sourceEnd: sourceOffset + argument.end,
    },
    end: argument.end,
  };
}

function scanSimpleTexColorCommand(
  text: string,
  start: number,
  sourceOffset: number,
  resolveColorAlias?: ColorAliasResolver
): { node: SimpleTexColorCommandNode; end: number; unsupportedCommand: boolean } | null {
  const commandEnd = scanSimpleTexControlWord(text, start, "textcolor");
  if (commandEnd === null) return null;
  let cursor = skipSimpleTexControlWordSpaces(text, commandEnd);
  let model: string | undefined;
  if (text[cursor] === "[") {
    const argument = scanSimpleTexOptionalBracketArgument(text, cursor);
    if (!argument) return null;
    model = argument.content.trim();
    cursor = skipSimpleTexControlWordSpaces(text, argument.end);
  }
  const colorArgument = scanSimpleTexRequiredGroupArgument(text, cursor);
  if (!colorArgument) return null;
  cursor = skipSimpleTexControlWordSpaces(text, colorArgument.end);
  const contentArgument = scanSimpleTexRequiredGroupArgument(text, cursor, true);
  if (!contentArgument) return null;
  const color = normalizeSimpleTexColor(colorArgument.content, model, resolveColorAlias);
  if (!color) return null;
  const childScan = scanSimpleTexIrNodes(
    contentArgument.content,
    sourceOffset + contentArgument.contentStart,
    resolveColorAlias
  );
  const childrenAreInline = childScan.nodes.every(isSimpleTexInlineNode);
  return {
    node: {
      kind: "color-command",
      text: text.slice(start, contentArgument.end),
      color,
      contentStart: sourceOffset + contentArgument.contentStart,
      contentEnd: sourceOffset + contentArgument.contentEnd,
      children: childrenAreInline ? childScan.nodes.filter(isSimpleTexInlineNode) : [],
      sourceStart: sourceOffset + start,
      sourceEnd: sourceOffset + contentArgument.end,
    },
    end: contentArgument.end,
    unsupportedCommand: childScan.unsupportedCommand || !childrenAreInline,
  };
}

/**
 * Reserved alias name the `\alert` scanner resolves through the caller's
 * color resolver. It contains a space so it can never collide with an
 * xcolor name; callers that do not resolve it (TikZ node text) keep
 * `\alert` on the unsupported-command fallback path.
 */
export const TEX_ALERT_COLOR_ALIAS = "beamer alerted text";

function scanSimpleTexAlertCommand(
  text: string,
  start: number,
  sourceOffset: number,
  resolveColorAlias?: ColorAliasResolver
): { node: SimpleTexColorCommandNode; end: number; unsupportedCommand: boolean } | null {
  const commandEnd = scanSimpleTexControlWord(text, start, "alert");
  if (commandEnd === null) return null;
  const color = resolveColorAlias?.(TEX_ALERT_COLOR_ALIAS);
  if (!color) return null;
  let cursor = skipSimpleTexControlWordSpaces(text, commandEnd);
  // An overlay action spec surviving to layout colors every step (the
  // per-step projection upstream owns real `\alert<...>` semantics); it
  // is consumed as command syntax, never rendered.
  if (text[cursor] === "<") {
    const specEnd = text.indexOf(">", cursor + 1);
    const nextBrace = text.indexOf("{", cursor + 1);
    if (specEnd === -1 || (nextBrace !== -1 && nextBrace < specEnd)) return null;
    cursor = skipSimpleTexControlWordSpaces(text, specEnd + 1);
  }
  const contentArgument = scanSimpleTexRequiredGroupArgument(text, cursor, true);
  if (!contentArgument) return null;
  const childScan = scanSimpleTexIrNodes(
    contentArgument.content,
    sourceOffset + contentArgument.contentStart,
    resolveColorAlias
  );
  const childrenAreInline = childScan.nodes.every(isSimpleTexInlineNode);
  return {
    node: {
      kind: "color-command",
      text: text.slice(start, contentArgument.end),
      color,
      contentStart: sourceOffset + contentArgument.contentStart,
      contentEnd: sourceOffset + contentArgument.contentEnd,
      children: childrenAreInline ? childScan.nodes.filter(isSimpleTexInlineNode) : [],
      sourceStart: sourceOffset + start,
      sourceEnd: sourceOffset + contentArgument.end,
    },
    end: contentArgument.end,
    unsupportedCommand: childScan.unsupportedCommand || !childrenAreInline,
  };
}

function normalizeSimpleTexColor(
  specification: string,
  model?: string,
  resolveColorAlias?: ColorAliasResolver
): string | null {
  if (model) {
    return resolveDefineColorModel(model, specification);
  }
  const normalized = normalizeColor(specification, { ...(resolveColorAlias !== undefined ? { resolveAlias: resolveColorAlias } : {}) });
  return normalized.length > 0 && normalized !== "none" ? normalized : null;
}

const SIMPLE_TEX_ACCENT_MARKS: Readonly<Record<string, string>> = {
  "'": "\u0301",
  "`": "\u0300",
  "^": "\u0302",
  '"': "\u0308",
  "~": "\u0303",
  "=": "\u0304",
  ".": "\u0307",
  u: "\u0306",
  v: "\u030c",
  H: "\u030b",
  c: "\u0327",
  k: "\u0328",
  b: "\u0331",
  d: "\u0323",
  r: "\u030a",
  t: "\u0361",
};

const SIMPLE_TEX_LETTER_COMMANDS: Readonly<Record<string, string>> = {
  aa: "å", AA: "Å", ae: "æ", AE: "Æ", oe: "œ", OE: "Œ",
  o: "ø", O: "Ø", l: "ł", L: "Ł", ss: "ß",
  // The dotless letters, and T1's (and TU's) Icelandic, Sami and Croatian letters.
  i: "ı", j: "ȷ", DH: "Ð", dh: "ð", TH: "Þ", th: "þ", NG: "Ŋ", ng: "ŋ", DJ: "Đ", dj: "đ",
};

/**
 * Text symbols LaTeX's encodings declare (\DeclareTextSymbol and the TU
 * declarations) as the character they set: quotes, dashes, guillemets,
 * daggers and the like. A font without the character leaves it out or the
 * node's text falls back, as a character typed in the source does.
 */
const SIMPLE_TEX_SYMBOL_COMMANDS: readonly (readonly [string, string])[] = [
  ["textquotedblleft", "\u201c"], ["textquotedblright", "\u201d"], ["textquoteleft", "\u2018"], ["textquoteright", "\u2019"],
  ["quotedblbase", "\u201e"], ["quotesinglbase", "\u201a"],
  ["guillemotleft", "\u00ab"], ["guillemotright", "\u00bb"], ["guillemetleft", "\u00ab"], ["guillemetright", "\u00bb"],
  ["guilsinglleft", "\u2039"], ["guilsinglright", "\u203a"],
  ["textendash", "\u2013"], ["textemdash", "\u2014"], ["textexclamdown", "\u00a1"], ["textquestiondown", "\u00bf"],
  ["textbullet", "\u2022"], ["textperiodcentered", "\u00b7"], ["dag", "\u2020"], ["ddag", "\u2021"],
  ["textdagger", "\u2020"], ["textdaggerdbl", "\u2021"], ["S", "\u00a7"], ["P", "\u00b6"], ["textsection", "\u00a7"],
  ["textparagraph", "\u00b6"], ["copyright", "\u00a9"], ["textcopyright", "\u00a9"], ["textregistered", "\u00ae"],
  ["texttrademark", "\u2122"], ["pounds", "\u00a3"], ["textsterling", "\u00a3"], ["textdollar", "$"],
  ["textunderscore", "_"], ["textbar", "|"], ["textless", "<"], ["textgreater", ">"], ["textbraceleft", "{"],
  ["textbraceright", "}"], ["textvisiblespace", "\u2423"],
];

function scanSimpleTexAccentCommand(
  text: string,
  start: number,
  sourceOffset: number
): { readonly node: SimpleTexTextNode; readonly end: number } | null {
  const command = getRecoveredTexSyntaxIndex(text, texFragmentParser).controlByStart.get(
    start
  );
  if (!command) {
    return null;
  }
  const commandEnd = command.commandSpan.to;
  if (command.kind === "word") {
    const replacement = SIMPLE_TEX_LETTER_COMMANDS[command.name];
    if (replacement) {
      // A control word takes the spaces after it: `\ss x` is ßx.
      const end = skipSimpleTexControlWordSpaces(text, commandEnd);
      return {
        node: {
          kind: "text",
          text: replacement,
          sourceStart: sourceOffset + start,
          sourceEnd: sourceOffset + end,
        },
        end,
      };
    }
  }

  const mark = SIMPLE_TEX_ACCENT_MARKS[command.name];
  if (!mark) {
    return null;
  }
  let cursor = skipSimpleTexControlWordSpaces(text, commandEnd);
  let base: string;
  if (text[cursor] === "{") {
    const groupEnd = findBalancedSimpleTexGroupEnd(text, cursor);
    if (groupEnd === null) return null;
    base = text.slice(cursor + 1, groupEnd - 1);
    cursor = groupEnd;
  } else if (/^\\[ij](?![A-Za-z])/u.test(text.slice(cursor, cursor + 3))) {
    base = text.slice(cursor, cursor + 2);
    cursor = skipSimpleTexControlWordSpaces(text, cursor + 2);
  } else {
    const codePoint = text.codePointAt(cursor);
    if (codePoint === undefined) return null;
    const length = codePoint > 0xffff ? 2 : 1;
    base = text.slice(cursor, cursor + length);
    cursor += length;
  }
  // \'\i, \^{\j}: the accent over the dotless letter, as the dotted
  // letter's accented form (OT1's composites put it on ı themselves).
  const dotless = /^\s*\\([ij])\s*$/u.exec(base);
  if (dotless) base = dotless[1] ?? base;
  // Accent primitives take one character. Avoid silently swallowing nested
  // syntax or a multi-character group that needs fuller TeX expansion.
  if ([...base].length !== 1 || base === "\\") {
    return null;
  }
  return {
    node: {
      kind: "text",
      text: `${base}${mark}`.normalize("NFC"),
      sourceStart: sourceOffset + start,
      sourceEnd: sourceOffset + cursor,
    },
    end: cursor,
  };
}

/** `\\begingroup ... \\endgroup`: a group like `{...}`, with its own scope for declarations. */
function scanSimpleTexBeginGroup(
  text: string,
  start: number,
  sourceOffset: number,
  resolveColorAlias?: ColorAliasResolver
): { node: SimpleTexGroupNode; end: number; unsupportedCommand: boolean } | null {
  const opener = /^\\begingroup(?![A-Za-z@])/u.exec(text.slice(start, start + 12));
  if (!opener) return null;
  const pattern = /\\(begingroup|endgroup)(?![A-Za-z@])/gu;
  pattern.lastIndex = start + opener[0].length;
  let depth = 1;
  let closeStart = -1;
  for (let match = pattern.exec(text); match; match = pattern.exec(text)) {
    depth += match[1] === "begingroup" ? 1 : -1;
    if (depth === 0) { closeStart = match.index; break; }
  }
  if (closeStart < 0) return null;
  const contentStart = skipSimpleTexControlWordSpaces(text, start + opener[0].length);
  const groupEnd = skipSimpleTexControlWordSpaces(text, closeStart + "\\endgroup".length);
  const groupTextEnd = closeStart + "\\endgroup".length;
  const closeStartAdj = closeStart;
  const childScan = scanSimpleTexIrNodes(text.slice(contentStart, closeStart), sourceOffset + contentStart, resolveColorAlias);
  const inline = childScan.nodes.every(isSimpleTexInlineNode);
  return {
    node: {
      kind: "group",
      text: text.slice(start, groupTextEnd),
      sourceStart: sourceOffset + start,
      sourceEnd: sourceOffset + groupEnd,
      contentStart: sourceOffset + contentStart,
      contentEnd: sourceOffset + closeStartAdj,
      children: inline ? childScan.nodes.filter(isSimpleTexInlineNode) : [],
    },
    end: groupEnd,
    unsupportedCommand: childScan.unsupportedCommand || !inline,
  };
}

function scanSimpleTexGroup(
  text: string,
  start: number,
  sourceOffset: number,
  resolveColorAlias?: ColorAliasResolver
): {
  node: SimpleTexGroupNode;
  readonly blockChildren?: readonly SimpleTexNode[];
  end: number;
  unsupportedCommand: boolean;
} | null {
  const extent = findSimpleTexGroupExtent(text, start);
  if (extent === null) {
    return null;
  }

  const groupEnd = extent.end;
  const contentStart = start + 1;
  const contentEnd = extent.contentEnd;
  const childScan = scanSimpleTexIrNodes(
    text.slice(contentStart, contentEnd),
    sourceOffset + contentStart,
    resolveColorAlias
  );
  const childrenAreInline = childScan.nodes.every(isSimpleTexInlineNode);
  const blockChildren = childScan.nodes.some(node => !isSimpleTexInlineNode(node)) &&
    childScan.nodes.every(node => node.kind !== "unsupported-command")
    ? childScan.nodes : undefined;
  return {
    ...(blockChildren ? { blockChildren } : {}),
    node: {
      kind: "group",
      text: text.slice(start, groupEnd),
      sourceStart: sourceOffset + start,
      sourceEnd: sourceOffset + groupEnd,
      contentStart: sourceOffset + contentStart,
      contentEnd: sourceOffset + contentEnd,
      children: childrenAreInline
        ? childScan.nodes.filter(isSimpleTexInlineNode)
        : [],
    },
    end: groupEnd,
    unsupportedCommand: childScan.unsupportedCommand || (!childrenAreInline && !blockChildren),
  };
}

/**
 * A group's extent: to its closing brace, or, for one left open while
 * editing, to where its run ends (T2), its content up to there.
 */
function findSimpleTexGroupExtent(text: string, start: number): { readonly end: number; readonly contentEnd: number } | null {
  const end = findBalancedSimpleTexGroupEnd(text, start);
  if (end !== null) {
    return { end, contentEnd: end - 1 };
  }
  const closer = texVirtualCloserAt(scanTexRecovery(text), start);
  return closer?.kind === "group" ? { end: closer.at, contentEnd: closer.at } : null;
}

function findBalancedSimpleTexGroupEnd(text: string, start: number): number | null {
  const argument = getRecoveredTexSyntaxIndex(text, texFragmentParser).groupByStart.get(start);
  return argument?.complete ? argument.span.to : null;
}

function findBalancedSimpleTexOptionalArgumentEnd(
  text: string,
  start: number
): number | null {
  const argument = getRecoveredTexSyntaxIndex(text, texFragmentParser).optionalArgumentByStart.get(start);
  return argument?.complete ? argument.span.to : null;
}

/** Source offset of the first `\\` (which ends the paragraph in centered and ragged scopes). */
function firstParagraphEndingBreak(nodes: readonly SimpleTexNode[]): number | undefined {
  for (const node of nodes) {
    if (node.kind === "line-break" && node.text.startsWith("\\\\")) return node.sourceStart;
    if ("children" in node) {
      const nested = firstParagraphEndingBreak(node.children);
      if (nested !== undefined) return nested;
    }
  }
  return undefined;
}

/** The blanks TeX skips after a control space: spaces, then one line end and the next line's indentation, but not a blank line (a paragraph break). */
function skipSimpleTexControlSpaceBlanks(text: string, start: number): number {
  let index = start;
  while (text[index] === " " || text[index] === "\t") index += 1;
  const lineEnd = text.startsWith("\r\n", index) ? index + 2 : text[index] === "\n" || text[index] === "\r" ? index + 1 : null;
  if (lineEnd === null) return index;
  let next = lineEnd;
  while (text[next] === " " || text[next] === "\t") next += 1;
  return text[next] === "\n" || text[next] === "\r" ? index : next;
}

function skipSimpleTexControlWordSpaces(text: string, start: number): number {
  let index = start;
  const triviaEndByStart = getRecoveredTexSyntaxIndex(text, texFragmentParser).triviaEndByStart;
  for (
    let triviaEnd = triviaEndByStart.get(index);
    triviaEnd !== undefined;
    triviaEnd = triviaEndByStart.get(index)
  ) {
    index = triviaEnd;
  }
  // A blank line after a control word is still a paragraph break.
  const skipped = text.slice(start, index);
  const blankLine = /\n[ \t]*\n/u.exec(skipped);
  return blankLine ? start + blankLine.index : index;
}

export function scanSimpleTexLineBreak(
  text: string,
  start: number
): { end: number; lineLeading?: string; priority?: 0 | 1 | 2 | 3 | 4 } | null {
  const command = getRecoveredTexSyntaxIndex(text, texFragmentParser).controlByStart.get(
    start
  );
  if (!command) {
    return null;
  }
  const commandEnd = command.commandSpan.to;

  if (command.kind === "word" && command.name === "newline") {
    return { end: commandEnd };
  }
  if (command.kind === "word" && command.name === "linebreak") {
    const option = scanSimpleTexOptionalBracketArgument(text, commandEnd);
    const rawPriority = option?.content.trim();
    const priority = rawPriority === "0" ? 0 : rawPriority === "1" ? 1 : rawPriority === "2" ? 2 : rawPriority === "3" ? 3 : 4;
    return {
      end: priority !== 4 || option?.content.trim() === "4"
        ? option?.end ?? commandEnd
        : commandEnd,
      priority,
    };
  }
  if (command.kind !== "symbol" || command.name !== "\\") {
    return null;
  }

  let end = commandEnd;
  // LaTeX's starred form suppresses a page break after this forced line. The
  // distinction is irrelevant inside a single node paragraph, but the star
  // is still command syntax and must not leak into painted prose.
  if (text[end] === "*") {
    end += 1;
  }
  if (text[end] === "[") {
    const option = scanSimpleTexOptionalBracketArgument(text, end);
    if (
      !option ||
      !lineLeadingOptionPattern.test(text.slice(end, option.end))
    ) {
      return null;
    }
    return {
      end: option.end,
      lineLeading: option.content.trim(),
    };
  }
  return { end };
}

function scanSimpleTexParagraphCommand(
  text: string,
  start: number
): { kind: "par" | "noindent"; end: number } | { kind: "alignment"; alignment: TexParagraphAlignment; end: number } | null {
  const parEnd = scanSimpleTexControlWord(text, start, "par");
  if (parEnd !== null) {
    return { kind: "par", end: parEnd };
  }
  const noIndentEnd = scanSimpleTexControlWord(text, start, "noindent");
  if (noIndentEnd !== null) {
    return { kind: "noindent", end: noIndentEnd };
  }
  return scanSimpleTexAlignmentCommand(text, start);
}

function scanSimpleTexAlignmentCommand(
  text: string,
  start: number
): { kind: "alignment"; alignment: TexParagraphAlignment; end: number } | null {
  const raggedRightEnd = scanSimpleTexControlWord(text, start, "raggedright");
  if (raggedRightEnd !== null) {
    return { kind: "alignment", alignment: "ragged-right", end: raggedRightEnd };
  }
  const raggedLeftEnd = scanSimpleTexControlWord(text, start, "raggedleft");
  if (raggedLeftEnd !== null) {
    return { kind: "alignment", alignment: "ragged-left", end: raggedLeftEnd };
  }
  const centeringEnd = scanSimpleTexControlWord(text, start, "centering");
  if (centeringEnd !== null) {
    return { kind: "alignment", alignment: "center", end: centeringEnd };
  }
  return null;
}

function scanSimpleTexControlWord(text: string, start: number, word: string): number | null {
  const command = getRecoveredTexSyntaxIndex(text, texFragmentParser).controlByStart.get(
    start
  );
  return command?.kind === "word" && command.name === word
    ? command.commandSpan.to
    : null;
}

function scanUnsupportedControlSequenceEnd(text: string, start: number): number {
  const command = getRecoveredTexSyntaxIndex(text, texFragmentParser).controlByStart.get(
    start
  );
  if (!command) {
    return Math.min(text.length, start + 2);
  }
  const commandEnd = command.commandSpan.to;
  return command.kind === "word"
    ? scanUnsupportedControlSequenceArgumentsEnd(text, commandEnd)
    : commandEnd;
}

function scanUnsupportedControlSequenceArgumentsEnd(text: string, start: number): number {
  let end = start;
  let index = start;
  while (index < text.length) {
    index = skipSimpleTexControlWordSpaces(text, index);
    if (text[index] === "{") {
      const groupEnd = findBalancedSimpleTexGroupEnd(text, index);
      if (groupEnd === null) {
        break;
      }
      end = groupEnd;
      index = groupEnd;
      continue;
    }
    if (text[index] === "[") {
      const optionEnd = findBalancedSimpleTexOptionalArgumentEnd(text, index);
      if (optionEnd === null) {
        break;
      }
      end = optionEnd;
      index = optionEnd;
      continue;
    }
    break;
  }
  return end;
}

export function isSimpleTexInlineNode(node: SimpleTexNode): node is SimpleTexInlineNode {
  return (
    node.kind === "text" ||
    node.kind === "space" ||
    node.kind === "hskip" ||
    node.kind === "comment" ||
    node.kind === "line-break" ||
    node.kind === "math" ||
    node.kind === "tabular" ||
    node.kind === "transform-box" ||
    node.kind === "font-command" ||
    node.kind === "font-declaration" ||
    node.kind === "style-declaration" ||
    node.kind === "color-command" ||
    node.kind === "group" ||
    node.kind === "mbox" ||
    node.kind === "rule" ||
    node.kind === "includegraphics" ||
    node.kind === "raisebox" ||
    node.kind === "dimension-box" ||
    node.kind === "literal"
  );
}

function simpleTexInlineNodesForRange(
  nodes: readonly SimpleTexNode[],
  sourceStart: number,
  sourceEnd: number
): SimpleTexInlineNode[] {
  return nodes.filter((node): node is SimpleTexInlineNode =>
    isSimpleTexInlineNode(node) &&
    node.sourceStart >= sourceStart &&
    // A control word's node also covers the spaces it takes (`\ldots` and
    // a line end), which a range trimmed of trailing spaces leaves out.
    (node.sourceEnd <= sourceEnd || node.kind !== "space" && node.sourceStart < sourceEnd)
  );
}

function buildSimpleTexParagraphBlocksFromNodes(
  text: string,
  sourceNodes: readonly SimpleTexNode[],
  sourceOffset = 0,
  sourceEnd = sourceOffset + text.length,
  options?: SimpleTexParagraphIrOptions
): SimpleTexParagraphBlockScanResult {
  const initialSize = texLength(options?.fontSizePt ?? 10);
  const initialBaseline = options?.baselineSkipPt === undefined ? undefined : texLength(options.baselineSkipPt);
  type SizeState = SimpleTexDisplayMathState & { sizePt: TexLength; color?: string; fontDeclarations: readonly SimpleTexFontDeclarationName[]; selectionFrom?: number; displaySkipSelectionFrom?: number };
  const normalFontSizePt = texLength(options?.namedFontSizes?.normalsize?.sizePt ?? 10);
  const initialState: SizeState = { sizePt: initialSize, fontDeclarations: [], ...(initialBaseline !== undefined ? { baselineSkip: initialBaseline } : {}), normalFontSizePt };
  let sizeState: SizeState = initialState;
  const sizeScopes: SizeState[] = [];
  const sizeEnvironments: { name: string; outer: SizeState; item?: SizeState | undefined }[] = [];
  const sizeHistory: Array<{ from: number; state: SizeState }> = [{ from: sourceOffset, state: sizeState }];
  // Class size macros also select baselines; explicit \fontsize keeps the
  // previously installed display skips. Groups restore both sets of registers.
  const defaultSizes: Readonly<Record<string, number>> = {
    tiny: 5, scriptsize: 7, footnotesize: 8, small: 9, normalsize: 10,
    large: 12, Large: 14.4, LARGE: 17.28, huge: 20.74, Huge: 24.88,
  };
  const defaultBaselines: Readonly<Record<string, number>> = {
    tiny: 6, scriptsize: 8, footnotesize: 9.5, small: 11, normalsize: 12,
    large: 14, Large: 18, LARGE: 22, huge: 25, Huge: 30,
  };
  const resolveSizeNodes = (nodes: readonly SimpleTexNode[]): SimpleTexNode[] => nodes.map(node => {
    // Environments are TeX groups. Beamer additionally groups an item's body
    // in actionenv when the item has an overlay specification (its own or its
    // list's default); a plain \item opens no group, so a declaration in one
    // item holds in the next.
    if (node.kind === "environment-boundary") {
      if (node.boundary === "begin") sizeEnvironments.push({ name: node.name, outer: sizeState });
      else {
        sizeState = sizeEnvironments.pop()?.outer ?? initialState;
        sizeHistory.push({ from: node.sourceEnd, state: sizeState });
      }
    }
    if (node.kind === "item" && options?.groupListItemBodies) {
      const environment = sizeEnvironments.at(-1);
      if (environment) {
        // The previous item's group ends here; this item's opens.
        sizeState = environment.item ?? sizeState;
        environment.item = !options.ungroupedListItems?.includes(node.sourceStart) ? sizeState : undefined;
        sizeHistory.push({ from: node.sourceStart, state: sizeState });
      }
    }
    if (node.kind === "group") {
      const outer = sizeState;
      const children = resolveSizeNodes(node.children).filter(isSimpleTexInlineNode);
      sizeState = outer;
      sizeHistory.push({ from: node.sourceEnd, state: outer });
      return { ...node, children };
    }
    // Command arguments are TeX groups as well: a size command inside
    // \textbf{...} or \mbox{...} selects the document's named size there.
    if (node.kind === "font-command" || node.kind === "color-command" || node.kind === "mbox" ||
      node.kind === "raisebox" || node.kind === "dimension-box") {
      const outer = sizeState;
      const children = resolveSizeNodes(node.children).filter(isSimpleTexInlineNode);
      sizeState = outer;
      sizeHistory.push({ from: node.sourceEnd, state: outer });
      return { ...node, children };
    }
    if (node.kind === "rule" && node.strut) {
      const { strutBaselineSkipPt: _strutBaselineSkipPt, ...rule } = node;
      return { ...rule, ...(sizeState.baselineSkip !== undefined ? { strutBaselineSkipPt: sizeState.baselineSkip } : {}) };
    }
    if (node.kind === "font-declaration") {
      sizeState = { ...sizeState, fontDeclarations: [...sizeState.fontDeclarations, node.command] };
      sizeHistory.push({ from: node.sourceEnd, state: sizeState });
    }
    if (node.kind !== "style-declaration") return node;
    if (node.color !== undefined) sizeState = { ...sizeState, color: node.color };
    const name = node.sizeScope?.boundary === "begin" ? node.sizeScope.name : node.sizeCommand;
    if (node.sizeScope?.boundary === "begin") sizeScopes.push(sizeState);
    if (node.sizeScope?.boundary === "end") {
      sizeState = sizeScopes.pop() ?? initialState;
    } else if (name) {
      const selected = options?.namedFontSizes?.[name];
      sizeState = { ...sizeState, selectionFrom: node.sourceEnd, sizePt: texLength(selected?.sizePt ?? defaultSizes[name] ?? node.sizePt ?? initialSize),
        baselineSkip: texLength(selected?.baselineSkipPt ?? defaultBaselines[name] ?? initialBaseline ?? 12),
        ...((name === "normalsize" || name === "small" || name === "footnotesize")
          ? { displaySkipCommand: name, displaySkipSelectionFrom: node.sourceEnd } : {}) };
    } else if (node.sizePt != null) {
      const baselineSkip = node.baselineSkipPt ?? sizeState.baselineSkip;
      sizeState = { ...sizeState, selectionFrom: node.sourceEnd, sizePt: node.sizePt, ...(baselineSkip !== undefined ? { baselineSkip } : {}) };
    } else if (!node.sizeScope && node.color === undefined) return node;
    sizeHistory.push({ from: node.sourceEnd, state: sizeState });
    const { baselineSkipPt: _baselineSkipPt, ...declaration } = node;
    return { ...declaration, ...(node.sizeScope?.boundary === "end" ? { restoreColor: sizeState.color ?? null, restoreFontDeclarations: sizeState.fontDeclarations } : {}), sizePt: sizeState.sizePt, ...(sizeState.baselineSkip !== undefined ? { baselineSkipPt: sizeState.baselineSkip } : {}) };
  });
  sourceNodes = resolveSizeNodes(sourceNodes);
  type AlignmentState = NonNullable<SimpleTexParagraphBlock["alignmentGroupState"]>;
  let alignmentState: AlignmentState = {};
  const alignmentScopes: AlignmentState[] = [];
  const alignmentEnvironments: { outer: AlignmentState; item?: AlignmentState | undefined }[] = [];
  const alignmentHistory: { from: number; state: AlignmentState }[] = [{ from: sourceOffset, state: alignmentState }];
  const hasAlignmentGroups = options?.groupListItemBodies === true || sourceNodes.some(node => node.kind === "style-declaration" && node.sizeScope?.name === "");
  for (const node of sourceNodes) {
    if (node.kind === "environment-boundary") {
      if (node.boundary === "begin") {
        alignmentEnvironments.push({ outer: alignmentState });
        if (isSimpleTexTrivlistEnvironmentName(node.name)) alignmentState = {
          alignment: simpleTexTrivlistAlignment(node.name), alignmentProfile: "latex-declaration",
        };
        else if (options?.groupListItemBodies && isSimpleTexListEnvironmentName(node.name)) alignmentState = { alignment: "ragged-right" };
      } else alignmentState = alignmentEnvironments.pop()?.outer ?? {};
    }
    if (node.kind === "item" && options?.groupListItemBodies) {
      const environment = alignmentEnvironments.at(-1);
      if (environment) {
        alignmentState = environment.item ?? alignmentState;
        environment.item = !options.ungroupedListItems?.includes(node.sourceStart) ? alignmentState : undefined;
      }
    }
    if (node.kind === "style-declaration" && node.sizeScope?.boundary === "begin") alignmentScopes.push(alignmentState);
    if (node.kind === "alignment") alignmentState = { alignment: node.alignment, alignmentProfile: node.alignmentProfile };
    if (node.kind === "style-declaration" && node.sizeScope?.boundary === "end") alignmentState = alignmentScopes.pop() ?? {};
    alignmentHistory.push({ from: node.sourceEnd, state: alignmentState });
  }
  const alignmentAt = (offset: number): AlignmentState => {
    for (let i = alignmentHistory.length - 1; i >= 0; i--) {
      const entry = requireArrayValue(alignmentHistory, i);
      if (entry.from <= offset) return entry.state;
    }
    return {};
  };
  const sizeAt = (offset: number): SizeState => {
    for (let i = sizeHistory.length - 1; i >= 0; i -= 1) if (requireArrayValue(sizeHistory, i).from <= offset) return requireArrayValue(sizeHistory, i).state;
    return requireArrayValue(sizeHistory, 0).state;
  };
  const resolveListGlue = (raw: string, sizePt: number): { sizePt: number; stretchPt: number; shrinkPt: number } | null => {
    const parts = /^([\s\S]*?)(?:\s+plus\s+([\s\S]*?))?(?:\s+minus\s+([\s\S]*?))?$/u.exec(raw.trim());
    if (!parts) return null;
    const resolve = (part: string | undefined): number | null => {
      if (part === undefined) return 0;
      const dimension = parseTexDimensionExpression(part);
      return dimension?.kind === "absolute" ? Number(dimension.value) : dimension?.kind === "contextual" && ["em", "ex"].includes(dimension.reference)
        ? dimension.factor * sizePt * (dimension.reference === "em" ? 1 : .43) : null;
    };
    const size = resolve(parts[1]), stretch = resolve(parts[2]), shrink = resolve(parts[3]);
    return size === null || stretch === null || shrink === null ? null : { sizePt: size, stretchPt: stretch, shrinkPt: shrink };
  };
  const blocks: SimpleTexParagraphBlock[] = [];
  const items: SimpleTexBlockItem[] = [];
  let unsupportedCommand = false;
  const scanState = { aborted: false };
  interface ActiveSimpleTexList {
    readonly enumerateTemplate?: string;
    readonly sourceStart: number;
    readonly kind: SimpleTexListKind;
    readonly depth: number;
    readonly labelDepth: number;
    itemIndex: number;
    labelCounter: number;
    itemCommandSpan?: { start: number; end: number };
    readonly ownLeftMarginEm: number;
    readonly totalLeftMarginEm: number;
    readonly scopeRole: Extract<SimpleTexScopePathRole, { readonly kind: "list" }>;
    readonly fontSizePt: TexLength;
    readonly baselineSkipPt?: TexLength;
    readonly displaySkipCommand?: SimpleTexDisplayMathState["displaySkipCommand"];
    labelFontSizePt?: TexLength;
    spacing?: SimpleTexListContext["spacing"];
  }
  interface ActiveSimpleTexEnvironment {
    readonly name: SimpleTexEnvironmentName;
    readonly scopeRole: Exclude<SimpleTexScopePathRole, { readonly kind: "list-item" }>;
  }
  interface MutableListItemTopology {
    commandSpan: SimpleTexTopologySpan;
    labelSpan?: SimpleTexTopologySpan;
    contentFrom: number;
    contentTo: number | null;
    itemIndex: number;
  }
  interface MutableListTopology {
    name: SimpleTexListKind;
    beginSpan: SimpleTexTopologySpan;
    depth: number;
    items: MutableListItemTopology[];
  }
  const listStack: ActiveSimpleTexList[] = [];
  // Parallel to the list entries of `listStack` (only `beginList` pushes
  // there): the source topology the environment's structural edits need.
  const listTopologyStack: MutableListTopology[] = [];
  const completedListTopologies: SimpleTexListTopology[] = [];
  const closeOpenListItemTopology = (
    topology: MutableListTopology | undefined,
    boundaryStart: number
  ): void => {
    const openItem = topology?.items.at(-1);
    if (openItem?.contentTo === null) {
      openItem.contentTo = boundaryStart;
    }
  };
  const environmentStack: ActiveSimpleTexEnvironment[] = [];
  const scopeStack: Exclude<SimpleTexScopePathRole, { readonly kind: "list-item" }>[] = [];
  let pendingParagraphVerticalAdjustments: SimpleTexVerticalGlueBlockItem[] = [];
  let horizontalModeResumedAfterDisplay = false;
  let pendingListLabel: SimpleTexListLabel | undefined;
  let pendingListShowLabel = false;
  const pendingListLabels: { show: boolean; label: SimpleTexListLabel | undefined }[] = [];

  const skipSpaceNodes = (start: number): number => {
    let index = start;
    while (sourceNodes[index]?.kind === "space") {
      index += 1;
    }
    return index;
  };

  const prefixControls = new Set<number>();
  const consumeParagraphPrefix = (
    start: number
  ): {
    start: number;
    noIndent: boolean;
    alignment?: TexParagraphAlignment;
    alignmentProfile?: TexAlignmentProfile;
  } => {
    let index = skipSpaceNodes(start);
    let noIndent = false;
    let firstDeclaration: number | undefined;
    let alignment: TexParagraphAlignment | undefined;
    let alignmentProfile: TexAlignmentProfile | undefined;
    while (index < sourceNodes.length) {
      const node = sourceNodes[index];
      if (node?.kind === "style-declaration" || node?.kind === "font-declaration") {
        firstDeclaration ??= index;
        index = skipSpaceNodes(index + 1);
        continue;
      }
      if (node?.kind === "noindent") {
        prefixControls.add(node.sourceStart);
        noIndent = true;
        index = skipSpaceNodes(index + 1);
        continue;
      }
      if (node?.kind === "alignment") {
        prefixControls.add(node.sourceStart);
        noIndent = true;
        alignment = node.alignment;
        alignmentProfile = node.alignmentProfile;
        index = skipSpaceNodes(index + 1);
        continue;
      }
      break;
    }
    return {
      start: firstDeclaration ?? index,
      noIndent,
      ...(alignment !== undefined ? { alignment: alignment } : {}),
      ...(alignmentProfile !== undefined ? { alignmentProfile: alignmentProfile } : {}),
    };
  };

  const textCharAtSourceOffset = (offset: number): string =>
    text[offset - sourceOffset] ?? "";

  const textSliceAtSourceOffsets = (start: number, end: number): string =>
    text.slice(start - sourceOffset, end - sourceOffset);

  const hasExplicitParagraphBoundaryBetween = (start: number, end: number): boolean => {
    const gap = textSliceAtSourceOffsets(start, end);
    return /\\par\b|\n\s*\n/u.test(gap);
  };

  const sourceStartForNodeIndex = (index: number): number =>
    sourceNodes[index]?.sourceStart ?? sourceEnd;

  const currentSimpleTexListScope = (): SimpleTexListScope | undefined => {
    const activeList = listStack.at(-1);
    if (!activeList) {
      return undefined;
    }
    return {
      kind: activeList.kind,
      depth: activeList.depth,
      labelDepth: activeList.labelDepth,
      itemIndex: activeList.itemIndex,
      ownLeftMarginEm: activeList.ownLeftMarginEm,
      totalLeftMarginEm: activeList.totalLeftMarginEm,
    };
  };

  const currentSimpleTexScopePath = (): readonly SimpleTexScopePathRole[] | undefined => {
    if (scopeStack.length === 0) {
      return undefined;
    }
    const activeList = listStack.at(-1);
    const path: SimpleTexScopePathRole[] = [];
    for (const role of scopeStack) {
      if (role.kind !== "list") {
        path.push(role);
        continue;
      }
      if (activeList?.scopeRole !== role) {
        continue;
      }
      path.push(role);
      if (activeList.itemIndex <= 0) {
        continue;
      }
      path.push({
        kind: "list-item",
        listKind: activeList.kind,
        depth: activeList.depth,
        labelDepth: activeList.labelDepth,
        itemIndex: activeList.itemIndex,
      });
    }
    return path.length > 0 ? path : undefined;
  };

  const pushBlock = (
    rawStart: number,
    rawEnd: number,
    noIndent: boolean,
    firstLineIndentEm: number | undefined,
    quoteDepth: number,
    quotationDepth: number,
    alignment?: TexParagraphAlignment,
    alignmentProfile?: TexAlignmentProfile,
    allowEmptyListItem = false,
    beforeDisplay = false,
    closesTrivlist = false
  ) => {
    const scopedAlignment = hasAlignmentGroups ? alignmentAt(rawEnd) : undefined;
    if (scopedAlignment) {
      alignment = scopedAlignment.alignment;
      alignmentProfile = scopedAlignment.alignmentProfile;
    }
    let start = rawStart;
    let end = rawEnd;
    while (
      start < end &&
      (textCharAtSourceOffset(start) === " " || textCharAtSourceOffset(start) === "\n")
    ) {
      start += 1;
    }
    while (
      end > start &&
      (textCharAtSourceOffset(end - 1) === " " || textCharAtSourceOffset(end - 1) === "\n")
    ) {
      end -= 1;
    }
    const leadingTrivlist = scopeStack.filter(role => role.kind === "trivlist").at(-1);
    const inlineNodes = simpleTexInlineNodesForRange(sourceNodes, start, end);
    const declarationOnly = (node: SimpleTexInlineNode): boolean => node.kind === "group"
      ? node.children.every(declarationOnly)
      : ["space", "comment", "style-declaration", "font-declaration"].includes(node.kind);
    const hasOnlyDeclarations = inlineNodes.every(declarationOnly);
    // endtrivlist ships its still-pending anonymous item even when its only
    // content was an external block, which did not start a prose paragraph.
    const hasTrivlistLabel = leadingTrivlist !== undefined && !consumedTrivlistLabels.has(leadingTrivlist);
    const permitsEmpty = allowEmptyListItem && pendingListShowLabel ||
      (beforeDisplay || closesTrivlist) && hasOnlyDeclarations && hasTrivlistLabel;
    if (start < end || permitsEmpty) {
      const listContext = currentSimpleTexListContext();
      const startsAfterExplicitPar = previousParagraphBlockEnd !== undefined &&
        hasExplicitParagraphBoundaryBetween(previousParagraphBlockEnd, rawStart);
      const scopePath = currentSimpleTexScopePath();
      let nodes = simpleTexInlineNodesAfterHorizontalVSpace(
        inlineNodes,
        pendingParagraphVerticalAdjustments
      );
      const activeList = listStack.at(-1);
      // Declarations in vertical mode select registers without creating an
      // empty prose paragraph (notably assignments before the first item).
      if (nodes.every(declarationOnly) && !permitsEmpty) return;
      if (listStack.length > 0 && !listContext) {
        // Material before a list's first `\item` fails to compile in LaTeX
        // ("perhaps a missing \item"), so it is outside the supported
        // subset; render it as a literal run instead of degrading the whole
        // node, keeping a half-typed `\item` locally stable while editing.
        nodes = nodes.map((node) =>
          node.kind === "space" || node.kind === "literal"
            ? node
            : {
                kind: "literal",
                text: textSliceAtSourceOffsets(node.sourceStart, node.sourceEnd),
                reason: "malformed-input",
                detail: "missing \\item",
                sourceStart: node.sourceStart,
                sourceEnd: node.sourceEnd,
              }
        );
      }
      unsupportedCommand ||= simpleTexBlockStartsWithVerticalModeLapBox(nodes);
      const endSize = sizeAt(end);
      const labelOnly = nodes.every(declarationOnly);
      // Empty pending labels execute when the next item/paragraph starts,
      // after any intervening group has restored its font.
      const startSize = labelOnly ? endSize : sizeAt(start);
      const explicitFontSize = activeList !== undefined && (startSize.selectionFrom ?? -1) > activeList.sourceStart;
      const initialBaselineSkip = activeList && !explicitFontSize ? activeList.baselineSkipPt : startSize.baselineSkip;
      const explicitBaselineSkip = activeList !== undefined && (endSize.selectionFrom ?? -1) > activeList.sourceStart;
      const ancestorListLabels: SimpleTexListContext[] = [];
      if (scopeStack.some(role => role.kind === "list" || role.kind === "trivlist")) {
        const inheritedMargin = inheritedItemLabels.at(-1)?.totalLeftMarginEm ?? 0;
        ancestorListLabels.push(...inheritedItemLabels.map(label => ({ ...label, inherited: true, totalLeftMarginEm: label.totalLeftMarginEm - inheritedMargin })));
        inheritedItemLabels = [];
      }
      for (let depthIndex = 0; depthIndex < listStack.length - 1; depthIndex++) {
        const parent = listStack[depthIndex];
        const pending = pendingListLabels[depthIndex + 1];
        if (!parent || !pending?.show || parent.itemIndex <= 0) continue;
        ancestorListLabels.push({ fontDepth: listStack.slice(0, depthIndex + 1).filter(entry => entry.kind === "itemize" || entry.kind === "enumerate").length, kind: parent.kind, depth: parent.depth, labelDepth: parent.labelDepth,
          itemIndex: parent.itemIndex, labelCounter: parent.labelCounter, showLabel: true,
          ownLeftMarginEm: parent.ownLeftMarginEm, totalLeftMarginEm: parent.totalLeftMarginEm,
          fontSizePt: parent.fontSizePt, labelFontSizePt: parent.labelFontSizePt ?? parent.fontSizePt, listStart: parent.sourceStart,
          ...(parent.itemCommandSpan ? { itemCommandSpan: parent.itemCommandSpan } : {}),
          ...(parent.kind === "enumerate" ? { enumerateCounters: listStack.slice(0, depthIndex + 1).filter(entry => entry.kind === "enumerate").map(entry => entry.labelCounter) } : {}),
          ...(parent.enumerateTemplate ? { enumerateTemplate: parent.enumerateTemplate } : {}),
          ...(pending.label ? { label: pending.label } : {}) });
        pending.show = false;
      }
      for (const role of scopeStack) if (role.kind === "trivlist") consumedTrivlistLabels.add(role);
      const forcedBreaksEndParagraphs = !activeList && (alignment !== undefined || options?.forcedBreaksEndParagraphs === true || scopeStack.some(role => role.kind === "trivlist"));
      const startingBaselineSkip = forcedBreaksEndParagraphs
        ? sizeAt(firstParagraphEndingBreak(nodes) ?? end).baselineSkip : undefined;
      if (forcedBreaksEndParagraphs) {
        nodes = nodes.map((node) => {
          if (node.kind !== "line-break" || !node.text.startsWith("\\\\") || (node.priority !== undefined && node.priority < 4)) return node;
          const skip = sizeAt(node.sourceStart).baselineSkip;
          return skip !== undefined ? { ...node, paragraphEndBaselineSkip: skip } : node;
        });
      }
      const block: SimpleTexParagraphBlock = {
        ...(beforeDisplay ? { preDisplayFontSizePt: activeList && (endSize.selectionFrom ?? -1) < activeList.sourceStart
          ? activeList.fontSizePt : endSize.sizePt } : {}),
        ...(listStack.length ? { listSourceStarts: listStack.map(list => list.sourceStart) } : {}),
        ...(hasTrivlistLabel ? { hasTrivlistLabel: true } : {}),
        text: textSliceAtSourceOffsets(start, end),
        sourceStart: start,
        sourceEnd: end,
        // A declaration before a block boundary remains active for later
        // paragraphs. Replay the scoped operations against the caller's font
        // rather than assuming a serif default (or applying emphasis twice).
        nodes: [...sizeAt(start).fontDeclarations.map(command => ({ kind: "font-declaration" as const,
          command, text: "", sourceStart: start, sourceEnd: start })), ...nodes],
        ...(sizeAt(start).fontDeclarations.length ? { inheritedFontDeclarations: sizeAt(start).fontDeclarations } : {}),
        // An item's font declarations reach later items through the size
        // state, unless an item group (Beamer's actionenv) restored it.
        ...(sizeAt(start).color !== undefined || initialBaselineSkip !== undefined ? { inheritedFontState: {
          ...(sizeAt(start).color !== undefined ? { color: sizeAt(start).color } : {}),
          ...(initialBaselineSkip !== undefined ? { baselineSkipPt: initialBaselineSkip } : {}),
        } } : {}),
        ...(activeList && !explicitFontSize ? { fontSizePt: activeList.fontSizePt } : { fontSizePt: startSize.sizePt }),
        ...(explicitFontSize ? { explicitFontSize: true } : {}),
        ...(explicitBaselineSkip ? { explicitBaselineSkip: true } : {}),
        ...((activeList && !explicitBaselineSkip ? activeList.baselineSkipPt : endSize.baselineSkip) !== undefined
          ? { baselineSkip: requireDefined(activeList && !explicitBaselineSkip ? activeList.baselineSkipPt : endSize.baselineSkip, "Expected paragraph baseline skip") } : {}),
        ...(startingBaselineSkip !== undefined && startingBaselineSkip !== endSize.baselineSkip ? { startingBaselineSkip } : {}),
        ...(pendingParagraphVerticalAdjustments.length > 0
          ? {
              verticalAdjustments: [
                ...pendingParagraphVerticalAdjustments,
              ],
            }
          : {}),
        noIndent,
        ...(startsAfterExplicitPar ? { startsAfterExplicitPar: true } : {}),
        ...(firstLineIndentEm !== undefined ? { firstLineIndentEm: firstLineIndentEm } : {}),
        ...(quotationItemLabelPendingStack.at(-1) === true
          ? { quotationItemFirstParagraph: true }
          : {}),
        ...(alignment !== undefined ? { alignment: alignment } : {}),
        ...(alignmentProfile !== undefined ? { alignmentProfile: alignmentProfile } : {}),
        ...(scopedAlignment ? { alignmentGroupState: scopedAlignment } : {}),
        quoteDepth,
        quotationDepth,
        ...(ancestorListLabels.length ? { ancestorListLabels } : {}),
        ...(listContext !== undefined ? { listContext: listContext } : {}),
        ...(scopePath ? { scopePath: scopePath } : {}),
      };
      blocks.push(block);
      items.push({
        kind: "paragraph",
        blockIndex: blocks.length - 1,
        block,
      });
      if (quotationItemLabelPendingStack.at(-1) === true) {
        quotationItemLabelPendingStack[quotationItemLabelPendingStack.length - 1] = false;
      }
      previousParagraphBlockEnd = end;
      pendingParagraphVerticalAdjustments = [];
      pendingListLabel = undefined;
      pendingListShowLabel = false;
    }
  };

  const simpleTexBlockStartsWithVerticalModeLapBox = (
    nodes: readonly SimpleTexInlineNode[]
  ): boolean => {
    const first = nodes.find((node) => node.kind !== "space");
    return first?.kind === "mbox" && (first.command === "llap" || first.command === "rlap");
  };

  const simpleTexInlineNodesAfterHorizontalVSpace = (
    nodes: readonly SimpleTexInlineNode[],
    adjustments: readonly SimpleTexVerticalGlueBlockItem[]
  ): SimpleTexInlineNode[] => {
    const ignoredSpaceIndices = new Set<number>();
    for (const adjustment of adjustments) {
      const followingIndex = nodes.findIndex(
        (node) => node.sourceStart >= adjustment.sourceEnd
      );
      if (nodes[followingIndex]?.kind === "space") {
        // latex.ltx's `\@esphack` restores the saved space factor and, when
        // horizontal space preceded the command, issues `\ignorespaces`.
        // The pre-command interword glue remains; source whitespace after
        // `\vspace` does not create a second one.
        ignoredSpaceIndices.add(followingIndex);
      }
    }
    return nodes.filter((_, index) => !ignoredSpaceIndices.has(index));
  };

  const currentSimpleTexListContext = (): SimpleTexListContext | undefined => {
    const activeList = listStack.at(-1);
    if (!activeList || activeList.itemIndex <= 0) {
      return undefined;
    }
    return {
      kind: activeList.kind,
      ...(activeList.kind === "enumerate" ? { enumerateCounters: listStack.filter(entry => entry.kind === "enumerate").map(entry => entry.labelCounter) } : {}),
      fontDepth: listStack.filter(entry => entry.kind === "itemize" || entry.kind === "enumerate").length,
      ...(activeList.enumerateTemplate !== undefined ? { enumerateTemplate: activeList.enumerateTemplate } : {}),
      depth: activeList.depth,
      labelDepth: activeList.labelDepth,
      itemIndex: activeList.itemIndex,
      ...(activeList.itemCommandSpan !== undefined ? { itemCommandSpan: activeList.itemCommandSpan } : {}),
      ...(activeList.kind === "enumerate" && activeList.labelCounter !== activeList.itemIndex ? { labelCounter: activeList.labelCounter } : {}),
      ownLeftMarginEm: activeList.ownLeftMarginEm,
      totalLeftMarginEm: activeList.totalLeftMarginEm,
      showLabel: pendingListShowLabel,
      ...(pendingListLabel !== undefined ? { label: pendingListLabel } : {}),
      listStart: activeList.sourceStart,
      fontSizePt: activeList.fontSizePt,
      ...(activeList.labelFontSizePt !== undefined ? { labelFontSizePt: activeList.labelFontSizePt } : {}),
      ...(activeList.spacing ? { spacing: activeList.spacing } : {}),
    };
  };

  const beginList = (kind: SimpleTexListKind, sourceStart: number, enumerateTemplate?: string) => {
    pendingListLabels.push({ show: pendingListShowLabel, label: pendingListLabel });
    pendingListShowLabel = false;
    pendingListLabel = undefined;
    const depth = currentQuoteDepth + listStack.length + 1;
    const labelDepth = listStack.filter((entry) => entry.kind === kind).length + 1;
    const margins =
      options?.listLeftMarginEmByDepth ?? articleListLeftMarginEmByDepth;
    const marginDepthIndex = options?.listLeftMarginEmByDepth
      ? listStack.length
      : depth - 1;
    // Beamer's description: its label column and `\labelsep`, in em of the
    // font the list registers use (the class font, also under beamerposter).
    const descriptionColumn = options?.descriptionLabelWidths?.get(sourceStart) ?? options?.descriptionLabelWidthPt;
    const descriptionMargin = kind === "description" && options?.descriptionLabelWidthPt !== undefined && descriptionColumn !== undefined
      ? descriptionColumn / (options.listDimensionFontSizePt ?? normalFontSizePt) + (options.listLabelSepEm ?? 0.5)
      : undefined;
    const ownMargin = (kind === "bibliography" ? options?.bibliographyMargins?.get(sourceStart) : undefined) ?? descriptionMargin ?? margins[
      Math.min(marginDepthIndex, margins.length - 1)
    ] ?? 1;
    const parent = listStack.at(-1);
    const selected = sizeAt(sourceStart);
    const inheritedSize = parent && (selected.selectionFrom ?? -1) < parent.sourceStart ? parent.fontSizePt : selected.sizePt;
    const inheritedSkip = parent && (selected.selectionFrom ?? -1) < parent.sourceStart ? parent.baselineSkipPt : selected.baselineSkip;
    const fontDepth = listStack.filter(entry => entry.kind === "itemize" || entry.kind === "enumerate").length;
    const bodySize = kind === "itemize" || kind === "enumerate" ? options?.listBodyFontSizes?.[fontDepth] : undefined;
    const bodySkip = kind === "itemize" || kind === "enumerate" ? options?.listBodyBaselineSkips?.[fontDepth] : undefined;
    const inheritedDisplaySkipCommand = parent && (selected.displaySkipSelectionFrom ?? -1) < parent.sourceStart
      ? parent.displaySkipCommand : selected.displaySkipCommand;
    const displaySkipCommand = (kind === "itemize" || kind === "enumerate"
      ? options?.listBodyDisplaySkipCommands?.[fontDepth] : undefined) ?? inheritedDisplaySkipCommand;
    const scopeRole = {
      kind: "list",
      ...(options?.listBodyFontSizes ? { fontSizePt: texLength(bodySize ?? inheritedSize) } : {}),
      sourceStart,
      listKind: kind,
      depth,
      labelDepth,
      ownLeftMarginEm: ownMargin,
      totalLeftMarginEm: (listStack.at(-1)?.totalLeftMarginEm ?? 0) + ownMargin,
    } as const;
    listStack.push({
      ...(enumerateTemplate !== undefined ? { enumerateTemplate } : {}),
      sourceStart,
      kind,
      depth,
      labelDepth,
      itemIndex: 0,
      labelCounter: 0,
      ownLeftMarginEm: ownMargin,
      totalLeftMarginEm: scopeRole.totalLeftMarginEm,
      scopeRole,
      fontSizePt: texLength(bodySize ?? inheritedSize),
      ...(displaySkipCommand !== undefined ? { displaySkipCommand } : {}),
      ...(bodySkip !== undefined || inheritedSkip !== undefined ? { baselineSkipPt: texLength(bodySkip ?? inheritedSkip ?? 12) } : {}),
    });
    return scopeRole;
  };

  const beginQuote = (
    name: SimpleTexQuoteEnvironmentName,
    sourceStart: number,
    verticalStart: boolean,
    attached: boolean
  ): Extract<SimpleTexScopePathRole, { readonly kind: "quote" }> => {
    currentQuoteDepth += 1;
    quoteNameStack.push(name);
    if (name === "quotation") {
      currentQuotationDepth += 1;
      quotationItemLabelPendingStack.push(true);
    } else {
      currentNonQuotationQuoteDepth += 1;
    }
    const role: MutableSimpleTexQuoteRole = {
      kind: "quote",
      depth: currentQuoteDepth,
      sourceStart,
      ...(name !== "quote" ? { variant: name } : {}),
      ...(verticalStart ? { verticalStart: true } : {}),
      ...(attached && !verticalStart ? { attached: true } : {}),
    };
    quoteRoleStack.push(role);
    return role;
  };

  const endQuote = (name: SimpleTexQuoteEnvironmentName, followedByText: boolean) => {
    const role = quoteRoleStack.pop();
    // Text straight after the box goes on in its line (`\end{quote}After`).
    if (role?.attached && followedByText) role.continued = true;
    currentQuoteDepth -= 1;
    quoteNameStack.pop();
    if (name === "quotation") {
      currentQuotationDepth -= 1;
      quotationItemLabelPendingStack.pop();
    } else {
      currentNonQuotationQuoteDepth -= 1;
    }
  };

  const beginTrivlist = (
    name: SimpleTexTrivlistEnvironmentName
  ): Extract<SimpleTexScopePathRole, { readonly kind: "trivlist" }> => {
    const depth = scopeStack.filter((role) => role.kind === "trivlist").length + 1;
    return {
      kind: "trivlist",
      ...(pendingListShowLabel || inheritedItemLabels.length > 0 ? { noParList: true } : {}),
      envName: name,
      depth,
      alignment: simpleTexTrivlistAlignment(name),
    };
  };

  let inheritedItemLabels = [...(options?.inheritedItemLabels ?? [])];
  const consumedTrivlistLabels = new Set<SimpleTexScopePathRole>();
  let prefix = consumeParagraphPrefix(0);
  let blockStart = sourceStartForNodeIndex(prefix.start);
  let currentNoIndent = prefix.noIndent;
  let currentQuoteDepth = 0;
  let currentNonQuotationQuoteDepth = 0;
  let currentQuotationDepth = 0;
  const quoteNameStack: SimpleTexQuoteEnvironmentName[] = [];
  const quoteRoleStack: MutableSimpleTexQuoteRole[] = [];
  const quotationItemLabelPendingStack: boolean[] = [];
  let previousParagraphBlockEnd: number | undefined;
  let index = prefix.start;

  const environmentSuppressesParagraphIndent = (): boolean =>
    currentNonQuotationQuoteDepth > 0 ||
    listStack.length > 0 ||
    scopeStack.some((role) => role.kind === "trivlist");

  // quotation's \listparindent 1.5em; verse's -1.5em (\itemindent and
  // \listparindent), its \leftmargin 1.5em wider: wrapped lines hang.
  const quotationFirstLineIndentEm = (): number | undefined =>
    listStack.length > 0 ? undefined
      : quoteNameStack.at(-1) === "verse" ? -latexArticleQuotationFirstLineIndentEm
        : currentQuotationDepth > 0 ? latexArticleQuotationFirstLineIndentEm : undefined;

  const noIndentForCurrentScope = (
    prefixNoIndent: boolean
  ): boolean => prefixNoIndent || environmentSuppressesParagraphIndent();

  const currentSimpleTexBlockItemScope = (): {
    readonly quoteDepth: number;
    readonly listScope?: SimpleTexListScope;
    readonly scopePath?: readonly SimpleTexScopePathRole[];
  } => {
    const listScope = currentSimpleTexListScope();
    const scopePath = currentSimpleTexScopePath();
    return {
      quoteDepth: currentQuoteDepth,
      ...(listScope ? { listScope: listScope } : {}),
      ...(scopePath ? { scopePath: scopePath } : {}),
    };
  };

  const verticalGlueBlockItem = (
    node: SimpleTexVerticalGlueNode
  ): SimpleTexVerticalGlueBlockItem => ({
    kind: "vertical-glue",
    text: node.text,
    command: node.command,
    sourceStart: node.sourceStart,
    sourceEnd: node.sourceEnd,
    size: node.size,
    ...(node.relativeSize ? { relativeSize: node.relativeSize } : {}),
    ...(node.stretch !== undefined ? { stretch: node.stretch } : {}),
    ...(node.shrink !== undefined ? { shrink: node.shrink } : {}),
    ...(node.stretchOrder !== undefined ? { stretchOrder: node.stretchOrder } : {}),
    ...(node.shrinkOrder !== undefined ? { shrinkOrder: node.shrinkOrder } : {}),
    ...currentSimpleTexBlockItemScope(),
  });

  const hasFollowingInlineMaterial = (start: number): boolean => {
    let lookahead = start;
    while (lookahead < sourceNodes.length) {
      const candidate = sourceNodes[lookahead];
      if (candidate?.kind === "space") {
        lookahead += 1;
        continue;
      }
      if (
        candidate?.kind === "vertical-glue" &&
        candidate.command === "vspace"
      ) {
        lookahead += 1;
        continue;
      }
      return candidate !== undefined && isSimpleTexInlineNode(candidate);
    }
    return false;
  };

  while (index < sourceNodes.length) {
    const node = sourceNodes[index];
    if (!node) {
      unsupportedCommand = true;
      scanState.aborted = true;
      break;
    }
    if (node.kind === "style-declaration" && node.listRegisters && listStack.length > 0) {
      const list = requireDefined(listStack.at(-1), "An active list is required.");
      const assignments = Object.fromEntries(Object.entries(node.listRegisters).flatMap(([name, value]) => {
        const glue = resolveListGlue(value, sizeAt(node.sourceStart).sizePt);
        return glue ? [[name, glue]] : [];
      }));
      list.spacing = { ...list.spacing, ...assignments };
    }

    if (node.kind === "unsupported-command") {
      if (hasNonSpaceSourceText(text, blockStart, node.sourceStart, sourceOffset)) {
        unsupportedCommand = true;
        scanState.aborted = true;
        break;
      }
      items.push({
        kind: "placeholder",
        text: node.text,
        reason: "Unsupported TeX command in vertical mode.",
        sourceStart: node.sourceStart,
        sourceEnd: node.sourceEnd,
        ...currentSimpleTexBlockItemScope(),
      });
      unsupportedCommand = true;
      prefix = consumeParagraphPrefix(index + 1);
      blockStart = sourceStartForNodeIndex(prefix.start);
      currentNoIndent = noIndentForCurrentScope(prefix.noIndent);
      index = prefix.start;
      continue;
    }

    if (node.kind === "display-math") {
      pushBlock(
        blockStart,
        node.sourceStart,
        currentNoIndent,
        quotationFirstLineIndentEm(),
        currentQuoteDepth,
        currentQuotationDepth,
        prefix.alignment,
        prefix.alignmentProfile,
        true,
        true
      );
      if (scanState.aborted) {
        break;
      }
      const displayState = sizeAt(node.sourceStart);
      const list = listStack.at(-1);
      const useListFont = list !== undefined && (displayState.selectionFrom ?? -1) < list.sourceStart;
      const displaySize = useListFont ? list.fontSizePt : displayState.sizePt;
      const displaySkip = useListFont ? list.baselineSkipPt : displayState.baselineSkip;
      const displaySkipCommand = list && (displayState.displaySkipSelectionFrom ?? -1) < list.sourceStart
        ? list.displaySkipCommand : displayState.displaySkipCommand;
      items.push({
        kind: "display-math",
        fontSizePt: displaySize,
        ...(previousParagraphBlockEnd !== undefined && hasExplicitParagraphBoundaryBetween(previousParagraphBlockEnd, node.sourceStart) ? { startsAfterExplicitPar: true } : {}),
        ...(displaySkip !== undefined ? { baselineSkip: displaySkip } : {}),
        ...(displaySkipCommand !== undefined ? { displaySkipCommand } : {}),
        normalFontSizePt,
        text: node.text,
        delimiter: node.delimiter,
        content: node.content,
        contentStart: node.contentStart,
        contentEnd: node.contentEnd,
        sourceStart: node.sourceStart,
        sourceEnd: node.sourceEnd,
        ...currentSimpleTexBlockItemScope(),
      });
      prefix = consumeParagraphPrefix(index + 1);
      blockStart = sourceStartForNodeIndex(prefix.start);
      currentNoIndent = true;
      horizontalModeResumedAfterDisplay = true;
      index = prefix.start;
      continue;
    }

    if (node.kind === "paragraph-break") {
      pushBlock(
        blockStart,
        node.sourceStart,
        currentNoIndent,
        quotationFirstLineIndentEm(),
        currentQuoteDepth,
        currentQuotationDepth,
        prefix.alignment,
        prefix.alignmentProfile,
        false
      );
      prefix = consumeParagraphPrefix(index + 1);
      blockStart = sourceStartForNodeIndex(prefix.start);
      currentNoIndent = noIndentForCurrentScope(prefix.noIndent);
      horizontalModeResumedAfterDisplay = false;
      index = prefix.start;
      continue;
    }

    if (node.kind === "environment-boundary") {
      pushBlock(
        blockStart,
        node.sourceStart,
        currentNoIndent || environmentSuppressesParagraphIndent(),
        quotationFirstLineIndentEm(),
        currentQuoteDepth,
        currentQuotationDepth,
        prefix.alignment,
        prefix.alignmentProfile,
        // endtrivlist executes leavevmode while an item label is pending.
        // Its empty label line still belongs to the closing alignment scope.
        node.boundary === "end" && (isSimpleTexListEnvironmentName(node.name) || isSimpleTexTrivlistEnvironmentName(node.name)),
        false,
        node.boundary === "end" && isSimpleTexTrivlistEnvironmentName(node.name)
      );
      if (scanState.aborted) {
        break;
      }
      if (node.boundary === "begin") {
        let scopeRole: ActiveSimpleTexEnvironment["scopeRole"];
        if (isSimpleTexQuoteEnvironmentName(node.name)) {
          const before = textSliceAtSourceOffsets(sourceOffset, node.sourceStart);
          scopeRole = beginQuote(node.name, node.sourceStart, quoteStartsInVerticalMode(before), quoteAttachesToText(before));
        } else if (isSimpleTexTrivlistEnvironmentName(node.name)) {
          scopeRole = beginTrivlist(node.name);
        } else if (isSimpleTexListEnvironmentName(node.name)) {
          scopeRole = beginList(node.name, node.sourceStart, options?.enumerateMiniTemplates ? node.enumerateTemplate : undefined);
          listTopologyStack.push({
            name: node.name,
            beginSpan: { from: node.sourceStart, to: node.sourceEnd },
            depth: listTopologyStack.length + 1,
            items: [],
          });
        } else {
          unsupportedCommand = true;
          scanState.aborted = true;
          break;
        }
        environmentStack.push({ name: node.name, scopeRole });
        scopeStack.push(scopeRole);
      } else {
        const openEnvironment = environmentStack.pop();
        if (openEnvironment?.name !== node.name) {
          unsupportedCommand = true;
          scanState.aborted = true;
          break;
        }
        const openScope = scopeStack.pop();
        if (openScope !== openEnvironment.scopeRole) {
          unsupportedCommand = true;
          scanState.aborted = true;
          break;
        }
        if (isSimpleTexQuoteEnvironmentName(node.name)) {
          endQuote(node.name, /^[^\s\\%{}$&]/u.test(textSliceAtSourceOffsets(node.sourceEnd, node.sourceEnd + 1)));
          if (currentQuoteDepth < 0) {
            unsupportedCommand = true;
            scanState.aborted = true;
            break;
          }
        } else if (isSimpleTexListEnvironmentName(node.name)) {
          listStack.pop();
          const topology = listTopologyStack.pop();
          if (topology) {
            closeOpenListItemTopology(topology, node.sourceStart);
            completedListTopologies.push({
              name: topology.name,
              beginSpan: topology.beginSpan,
              endSpan: { from: node.sourceStart, to: node.sourceEnd },
              depth: topology.depth,
              items: topology.items.map((item) => ({
                commandSpan: item.commandSpan,
                ...(item.labelSpan ? { labelSpan: item.labelSpan } : {}),
                contentSpan: {
                  from: item.contentFrom,
                  to: item.contentTo ?? node.sourceStart,
                },
                itemIndex: item.itemIndex,
              })),
            });
          }
          const parentLabel = pendingListLabels.pop();
          pendingListLabel = parentLabel?.label;
          pendingListShowLabel = parentLabel?.show ?? false;
        } else if (!isSimpleTexTrivlistEnvironmentName(node.name)) {
          unsupportedCommand = true;
          scanState.aborted = true;
          break;
        }
      }
      prefix = consumeParagraphPrefix(index + 1);
      blockStart = sourceStartForNodeIndex(prefix.start);
      currentNoIndent = noIndentForCurrentScope(prefix.noIndent);
      horizontalModeResumedAfterDisplay = false;
      index = prefix.start;
      continue;
    }

    if (node.kind === "item") {
      pushBlock(
        blockStart,
        node.sourceStart,
        currentNoIndent || environmentSuppressesParagraphIndent(),
        quotationFirstLineIndentEm(),
        currentQuoteDepth,
        currentQuotationDepth,
        prefix.alignment,
        prefix.alignmentProfile,
        true
      );
      if (scanState.aborted) {
        break;
      }
      const activeList = listStack.at(-1);
      if (!activeList) {
        unsupportedCommand = true;
        scanState.aborted = true;
        break;
      }
      activeList.itemIndex += 1;
      const labelSize = sizeAt(node.sourceStart);
      activeList.labelFontSizePt = (labelSize.selectionFrom ?? -1) > activeList.sourceStart ? labelSize.sizePt : activeList.fontSizePt;
      // latex.ltx's \@item advances \@listctr only in the no-item-argument
      // branch; custom and even empty [] labels leave the counter alone.
      if (activeList.kind === "enumerate" && node.labelNodes === undefined) activeList.labelCounter += 1;
      // Own the marker group with the command token. Covered text inside an
      // optional label must only hide its own glyphs, not the entire label.
      activeList.itemCommandSpan = { start: node.sourceStart, end: node.sourceStart + "\\item".length };
      pendingListShowLabel = true;
      pendingListLabel = node.labelNodes && node.labelSourceStart !== undefined && node.labelSourceEnd !== undefined
        ? {
            nodes: node.labelNodes,
            sourceStart: node.labelSourceStart,
            sourceEnd: node.labelSourceEnd,
          }
        : undefined;
      prefix = consumeParagraphPrefix(index + 1);
      blockStart = sourceStartForNodeIndex(prefix.start);
      const activeTopology = listTopologyStack.at(-1);
      if (activeTopology) {
        closeOpenListItemTopology(activeTopology, node.sourceStart);
        activeTopology.items.push({
          commandSpan: { from: node.sourceStart, to: node.sourceEnd },
          ...(node.labelSourceStart !== undefined && node.labelSourceEnd !== undefined
            ? { labelSpan: { from: node.labelSourceStart, to: node.labelSourceEnd } }
            : {}),
          contentFrom: Math.min(blockStart, sourceEnd),
          contentTo: null,
          itemIndex: activeList.itemIndex,
        });
      }
      currentNoIndent = true;
      horizontalModeResumedAfterDisplay = false;
      index = prefix.start;
      continue;
    }

    if (node.kind === "vertical-glue") {
      if (
        (
          hasNonSpaceSourceText(
            text,
            blockStart,
            node.sourceStart,
            sourceOffset
          ) &&
          // Font and style declarations do not leave vertical mode.
          !sourceNodes.slice(prefix.start, index).every(candidate =>
            candidate.kind === "space" || candidate.kind === "style-declaration" || candidate.kind === "font-declaration")
        ) ||
        (
          ["vspace", "smallskip", "medskip", "bigskip"].includes(node.command) &&
          horizontalModeResumedAfterDisplay &&
          hasFollowingInlineMaterial(index + 1)
        )
      ) {
        // LaTeX defines the named skips as \vspace of their skip registers.
        if (!["vspace", "smallskip", "medskip", "bigskip"].includes(node.command)) {
          unsupportedCommand = true;
          scanState.aborted = true;
          break;
        }
        // `\vspace` is special in LaTeX: in horizontal mode it emits a
        // `\vadjust` without ending the paragraph. Retain the command in the
        // paragraph's source range, omit it from inline shaping, and lower
        // its vertical effect only after line breaking has located the
        // containing line.
        pendingParagraphVerticalAdjustments.push(
          verticalGlueBlockItem(node)
        );
        index += 1;
        continue;
      }
      items.push(verticalGlueBlockItem(node));
      prefix = consumeParagraphPrefix(index + 1);
      blockStart = sourceStartForNodeIndex(prefix.start);
      currentNoIndent = noIndentForCurrentScope(prefix.noIndent);
      horizontalModeResumedAfterDisplay = false;
      index = prefix.start;
      continue;
    }

    if (node.kind === "vertical-rule") {
      if (hasNonSpaceSourceText(text, blockStart, node.sourceStart, sourceOffset)) {
        unsupportedCommand = true;
        scanState.aborted = true;
        break;
      }
      items.push({
        kind: "vertical-rule",
        text: node.text,
        sourceStart: node.sourceStart,
        sourceEnd: node.sourceEnd,
        width: node.width,
        height: node.height,
        depth: node.depth,
        ...currentSimpleTexBlockItemScope(),
      });
      prefix = consumeParagraphPrefix(index + 1);
      blockStart = sourceStartForNodeIndex(prefix.start);
      currentNoIndent = noIndentForCurrentScope(prefix.noIndent);
      index = prefix.start;
      continue;
    }

    if (node.kind === "penalty") {
      if (hasNonSpaceSourceText(text, blockStart, node.sourceStart, sourceOffset)) {
        unsupportedCommand = true;
        scanState.aborted = true;
        break;
      }
      items.push({
        kind: "penalty",
        text: node.text,
        sourceStart: node.sourceStart,
        sourceEnd: node.sourceEnd,
        penalty: node.penalty,
        ...currentSimpleTexBlockItemScope(),
      });
      prefix = consumeParagraphPrefix(index + 1);
      blockStart = sourceStartForNodeIndex(prefix.start);
      currentNoIndent = noIndentForCurrentScope(prefix.noIndent);
      index = prefix.start;
      continue;
    }

    if (node.kind === "box") {
      if (hasNonSpaceSourceText(text, blockStart, node.sourceStart, sourceOffset)) {
        unsupportedCommand = true;
        scanState.aborted = true;
        break;
      }
      const inheritedMargin = inheritedItemLabels.at(-1)?.totalLeftMarginEm ?? 0;
      const pendingItemLabels: SimpleTexListContext[] = inheritedItemLabels.map(label => ({
        ...label, inherited: true, totalLeftMarginEm: label.totalLeftMarginEm - inheritedMargin,
      }));
      for (const [depthIndex, list] of listStack.entries()) {
        const pending = depthIndex === listStack.length - 1 ? { show: pendingListShowLabel, label: pendingListLabel } : pendingListLabels[depthIndex + 1];
        if (!pending?.show || list.itemIndex <= 0) continue;
        pendingItemLabels.push({ fontDepth: listStack.slice(0, depthIndex + 1).filter(entry => entry.kind === "itemize" || entry.kind === "enumerate").length, kind: list.kind, depth: list.depth, labelDepth: list.labelDepth,
          itemIndex: list.itemIndex, labelCounter: list.labelCounter, showLabel: true,
          ownLeftMarginEm: list.ownLeftMarginEm, totalLeftMarginEm: list.totalLeftMarginEm,
          fontSizePt: list.fontSizePt, labelFontSizePt: list.labelFontSizePt ?? list.fontSizePt, listStart: list.sourceStart,
          ...(list.itemCommandSpan ? { itemCommandSpan: list.itemCommandSpan } : {}),
          ...(list.enumerateTemplate ? { enumerateTemplate: list.enumerateTemplate } : {}),
          ...(list.kind === "enumerate" ? { enumerateCounters: listStack.slice(0, depthIndex + 1).filter(entry => entry.kind === "enumerate").map(entry => entry.labelCounter) } : {}),
          ...(pending.label ? { label: pending.label } : {}) });
      }
      const clearsPendingLabels = options?.boxesClearingPendingItemLabels?.includes(node.sourceStart);
      const consumedItemLabels = clearsPendingLabels ? pendingItemLabels : [];
      if (clearsPendingLabels) {
        inheritedItemLabels = [];
        for (const role of scopeStack) if (role.kind === "trivlist") consumedTrivlistLabels.add(role);
      }
      if (consumedItemLabels.length) {
        pendingListShowLabel = false;
        pendingListLabel = undefined;
        for (const pending of pendingListLabels) { pending.show = false; pending.label = undefined; }
      }
      const body = rebaseSimpleTexBoxBody(node.body, blocks.length);
      blocks.push(...body.blocks);
      items.push({
        kind: "box",
        text: node.text,
        command: node.command,
        sourceStart: node.sourceStart,
        sourceEnd: node.sourceEnd,
        width: node.width,
        ...(node.height !== undefined ? { height: node.height } : {}),
        alignment: node.alignment,
        contentStart: node.contentStart,
        contentEnd: node.contentEnd,
        ...currentSimpleTexBlockItemScope(),
        items: body.items,
        ...(pendingItemLabels.length ? { pendingItemLabels } : {}),
        ...(consumedItemLabels.length ? { consumedItemLabels } : {}),
      });
      unsupportedCommand ||= node.body.unsupportedCommand;
      prefix = consumeParagraphPrefix(index + 1);
      blockStart = sourceStartForNodeIndex(prefix.start);
      currentNoIndent = noIndentForCurrentScope(prefix.noIndent);
      index = prefix.start;
      continue;
    }

    if (node.kind === "noindent" || node.kind === "alignment") {
      if (prefixControls.has(node.sourceStart) || node.kind === "alignment" && hasAlignmentGroups) {
        index += 1;
        continue;
      }
      unsupportedCommand = true;
      scanState.aborted = true;
      break;
    }

    index += 1;
  }
  if (!scanState.aborted) {
    if (
      currentQuoteDepth !== 0 ||
      listStack.length !== 0 ||
      environmentStack.length !== 0 ||
      scopeStack.length !== 0
    ) {
      unsupportedCommand = true;
      scanState.aborted = true;
    }
  }
  if (!scanState.aborted) {
    pushBlock(
      blockStart,
      sourceEnd,
      currentNoIndent || environmentSuppressesParagraphIndent(),
      quotationFirstLineIndentEm(),
      currentQuoteDepth,
      currentQuotationDepth,
      prefix.alignment,
      prefix.alignmentProfile,
      true
    );
  }
  completedListTopologies.sort((left, right) => left.beginSpan.from - right.beginSpan.from);
  return {
    blocks,
    items,
    partialFallbackSupported: unsupportedCommand && !scanState.aborted,
    unsupportedCommand,
    ...(scanState.aborted || completedListTopologies.length === 0
      ? {}
      : { listStructure: completedListTopologies }),
  };
}

function parseSimpleTexRelativeLength(
  raw: string
): { readonly value: number; readonly unit: "em" | "ex" } | null {
  const match =
    /^([+-]?(?:\d+(?:\.\d*)?|\.\d+))\s*(em|ex)$/iu.exec(raw.trim());
  if (!match?.[1] || !match[2]) {
    return null;
  }
  return {
    value: Number(match[1]),
    unit: match[2].toLowerCase() === "em" ? "em" : "ex",
  };
}

function hasNonSpaceSourceText(
  text: string,
  start: number,
  end: number,
  sourceOffset = 0
): boolean {
  for (let index = start; index < end; index += 1) {
    const char = text[index - sourceOffset];
    if (char === "%") {
      // Comments do not enter horizontal mode or turn a leading skip into a
      // paragraph adjustment. An escaped percent is already caught at its \.
      while (index < end && text[index - sourceOffset] !== "\n") index += 1;
      continue;
    }
    if (char !== " " && char !== "\n" && char !== "\r" && char !== "\t") {
      return true;
    }
  }
  return false;
}

function rebaseSimpleTexBoxBody(
  body: SimpleTexParagraphIr,
  blockIndexOffset: number
): {
  readonly blocks: readonly SimpleTexParagraphBlock[];
  readonly items: readonly SimpleTexBlockItem[];
} {
  return {
    blocks: body.blocks,
    items: rebaseSimpleTexBlockItems(body.items, blockIndexOffset),
  };
}

function rebaseSimpleTexBlockItems(
  items: readonly SimpleTexBlockItem[],
  blockIndexOffset: number
): readonly SimpleTexBlockItem[] {
  return items.map((item) => {
    if (item.kind === "paragraph") {
      return {
        ...item,
        blockIndex: item.blockIndex + blockIndexOffset,
      };
    }
    if (item.kind === "box") {
      return {
        ...item,
        items: rebaseSimpleTexBlockItems(item.items, blockIndexOffset),
      };
    }
    return item;
  });
}

function simpleTexBlockItemsContainPlaceholder(
  items: readonly SimpleTexBlockItem[]
): boolean {
  return items.some((item) =>
    item.kind === "placeholder" ||
    (item.kind === "box" && simpleTexBlockItemsContainPlaceholder(item.items))
  );
}

export function splitSimpleTexParagraphSegments(
  block: SimpleTexSegmentInput,
  options: SimpleTexIrOptions,
  alignment: TexParagraphAlignment,
  blockIndex: number
): SimpleTexParagraphSegment[] {
  const initialNoIndent =
    block.noIndent ||
    block.quotationItemFirstParagraph === true ||
    (options.tikzTextWidthNode === true && blockIndex === 0);
  if (alignment === "justified") {
    return [{
      text: block.text,
      sourceStart: block.sourceSpan.start,
      sourceEnd: block.sourceSpan.end,
      nodes: block.nodes,
      noIndent: initialNoIndent,
      ...(block.firstLineIndentEm !== undefined
        ? { firstLineIndentEm: block.firstLineIndentEm }
        : {}),
      ...(block.leadingInterwordSpace === true
        ? { leadingInterwordSpace: true }
        : {}),
      ...(block.quotationItemFirstParagraph === true
        ? { quotationItemFirstParagraph: true }
        : {}),
    }];
  }

  const segments: SimpleTexParagraphSegment[] = [];
  let segmentStart = block.sourceSpan.start;
  let nodeStart = 0;
  let noIndent = initialNoIndent;

  const pushSegment = (
    rawStart: number,
    rawEnd: number,
    rawNodes: readonly SimpleTexInlineNode[],
    segmentNoIndent: boolean,
    firstLineIndentEm: number | undefined,
    forcedBreakAfter?: SimpleTexParagraphSegment["forcedBreakAfter"]
  ) => {
    let start = rawStart;
    let end = rawEnd;
    while (start < end && (textCharAtSource(block, start) === " " || textCharAtSource(block, start) === "\n")) {
      start += 1;
    }
    while (end > start && (textCharAtSource(block, end - 1) === " " || textCharAtSource(block, end - 1) === "\n")) {
      end -= 1;
    }
    if (
      start < end ||
      (segments.length === 0 && block.listContext?.showLabel === true)
    ) {
      segments.push({
        text: block.text.slice(start - block.sourceSpan.start, end - block.sourceSpan.start),
        sourceStart: start,
        sourceEnd: end,
        // As in simpleTexInlineNodesForRange: a control word's node runs
        // into the trailing spaces trimmed here.
        nodes: rawNodes.filter((node) =>
          node.sourceStart >= start &&
          (node.sourceEnd <= end || node.kind !== "space" && node.sourceStart < end)
        ),
        noIndent: segmentNoIndent,
        ...(firstLineIndentEm !== undefined ? { firstLineIndentEm: firstLineIndentEm } : {}),
        ...(block.leadingInterwordSpace === true && segments.length === 0
          ? { leadingInterwordSpace: true }
          : {}),
        ...(block.quotationItemFirstParagraph === true && segments.length === 0
          ? { quotationItemFirstParagraph: true }
          : {}),
        ...(forcedBreakAfter !== undefined ? { forcedBreakAfter: forcedBreakAfter } : {}),
      });
    }
  };

  for (let index = 0; index < block.nodes.length; index += 1) {
    const node = requireArrayValue(block.nodes, index);
    if (node.kind !== "line-break" || (node.priority !== undefined && node.priority < 4)) {
      continue;
    }

    pushSegment(
      segmentStart,
      node.sourceStart,
      block.nodes.slice(nodeStart, index),
      noIndent,
      block.firstLineIndentEm,
      {
        sourceOffset: node.sourceStart,
        ...(node.lineLeading !== undefined ? { lineLeading: node.lineLeading } : {}),
        ...(node.paragraphEndBaselineSkip !== undefined ? { baselineSkip: node.paragraphEndBaselineSkip } : {}),
      }
    );
    index += 1;
    while (block.nodes[index]?.kind === "space") {
      index += 1;
    }
    segmentStart = block.nodes[index]?.sourceStart ?? block.sourceSpan.end;
    nodeStart = index;
    noIndent = block.quoteDepth > 0 || noIndentAfterForcedBreak(options, alignment);
    index -= 1;
  }

  pushSegment(
    segmentStart,
    block.sourceSpan.end,
    block.nodes.slice(nodeStart),
    noIndent,
    block.firstLineIndentEm
  );
  return segments;
}

function textCharAtSource(block: SimpleTexSegmentInput, sourceOffset: number): string {
  return block.text[sourceOffset - block.sourceSpan.start] ?? "";
}

function noIndentAfterForcedBreak(
  options: SimpleTexIrOptions,
  alignment: TexParagraphAlignment
): boolean {
  return !(
    options.tikzTextWidthNode === true &&
    alignment !== "justified" &&
    Number.isFinite(options.parindent) &&
    options.parindent !== undefined &&
    options.parindent > 0
  );
}

/** The font state after a font or style declaration, `fontState` being the state its enclosing list started in. */
function simpleTexFontStateAfterDeclaration(
  activeFontState: SimpleTexFontState,
  node: SimpleTexFontDeclarationNode | SimpleTexStyleDeclarationNode,
  fontState: SimpleTexFontState
): SimpleTexFontState {
  if (node.kind === "font-declaration") return simpleTexFontStateForDeclaration(activeFontState, node.command);
  if (node.restoreFontDeclarations) {
    const restored = node.restoreFontDeclarations.reduce(simpleTexFontStateForDeclaration, fontState);
    activeFontState = { ...activeFontState, family: restored.family, series: restored.series, shape: restored.shape };
  }
  if (node.restoreColor === null) {
    const { color: _color, ...restored } = activeFontState;
    activeFontState = restored;
  } else if (node.restoreColor !== undefined) activeFontState = { ...activeFontState, color: node.restoreColor };
  return {
    ...activeFontState,
    ...(node.sizePt !== undefined ? { sizePt: node.sizePt } : {}),
    ...(node.baselineSkipPt !== undefined ? { baselineSkipPt: node.baselineSkipPt } : {}),
    ...(node.color !== undefined ? { color: node.color } : {}),
    ...(node.tabularRegisters ? { tabularRegisters: { ...activeFontState.tabularRegisters, ...snapshotTabularRegisters(node.tabularRegisters, activeFontState) } } : {}),
  };
}

/**
 * The font state a list of inline nodes leaves in effect: its top-level font
 * and size declarations (a group's end restores its own). A paragraph's
 * forced line break (`\\`) keeps it, so the next line continues in it.
 */
export function simpleTexFontStateAfterNodes(
  nodes: readonly SimpleTexInlineNode[],
  fontState: SimpleTexFontState
): SimpleTexFontState {
  let activeFontState = fontState;
  for (const node of nodes) {
    if (node.kind === "font-declaration" || node.kind === "style-declaration") {
      activeFontState = simpleTexFontStateAfterDeclaration(activeFontState, node, fontState);
    }
  }
  return activeFontState;
}

export function simpleTexInlineNodesToTokens(
  nodes: readonly SimpleTexInlineNode[],
  fontState: SimpleTexFontState = defaultSimpleTexFontState
): SimpleTexToken[] {
  const tokens: SimpleTexToken[] = [];
  let skipPostLineBreakSpace = false;
  let activeFontState = fontState;

  for (const node of nodes) {
    if (node.kind === "comment") {
      continue;
    }
    if (node.kind === "line-break") {
      while (tokens.at(-1)?.kind === "space") {
        tokens.pop();
      }
      if (node.priority === 0 || node.priority === 1 || node.priority === 2 || node.priority === 3) {
        const penalties = [0, -51, -151, -301] as const;
        tokens.push({
          kind: "penalty",
          text: node.text,
          sourceStart: node.sourceStart,
          sourceEnd: node.sourceEnd,
          penalty: penalties[node.priority],
          fontState: activeFontState,
        });
      } else {
        tokens.push({
          kind: "forced-break",
          text: node.text,
          sourceStart: node.sourceStart,
          sourceEnd: node.sourceEnd,
          ...(node.lineLeading !== undefined ? { lineLeading: node.lineLeading } : {}),
          fontState: activeFontState,
        });
        skipPostLineBreakSpace = true;
      }
      continue;
    }

    if (node.kind === "font-command") {
      const childFontState = simpleTexFontStateForCommand(activeFontState, node.command);
      const beamerEmphasis = node.command === "emph" && activeFontState.emphasisStyle === "beamer";
      const childTokens = simpleTexInlineNodesToTokens(
        node.children,
        childFontState
      );
      // LaTeX's \check@icl (\maybe@ic after the font switch): when the new
      // font is upright, \sw@slant puts the italic correction of the
      // character before (TFM fonts' upright letters have one too: cmr's f,
      // cmss's y) ahead of the space and penalty between them, unless the
      // argument is empty or starts with , or . (\nocorrlist).
      const first = childTokens[0];
      if (
        !beamerEmphasis &&
        !simpleTexFontStateHasItalicCorrection(childFontState) &&
        first !== undefined &&
        !(first.kind === "text" && /^[,.]/u.test(first.text))
      ) {
        markTextTokenBeforeSkipItalicCorrection(tokens);
      }
      if (!beamerEmphasis) markLastTextTokenItalicCorrection(childTokens);
      if (skipPostLineBreakSpace && childTokens[0]?.kind === "space") {
        tokens.push(...childTokens.slice(1));
      } else {
        tokens.push(...childTokens);
      }
      skipPostLineBreakSpace = childTokens.at(-1)?.kind === "forced-break";
      continue;
    }

    if (node.kind === "color-command") {
      const childTokens = simpleTexInlineNodesToTokens(node.children, {
        ...activeFontState,
        color: node.color,
      });
      if (skipPostLineBreakSpace && childTokens[0]?.kind === "space") {
        tokens.push(...childTokens.slice(1));
      } else {
        tokens.push(...childTokens);
      }
      skipPostLineBreakSpace = childTokens.at(-1)?.kind === "forced-break";
      continue;
    }

    if (node.kind === "math") {
      tokens.push({
        kind: "math",
        text: node.text,
        delimiter: node.delimiter,
        content: node.content,
        contentStart: node.contentStart,
        contentEnd: node.contentEnd,
        sourceStart: node.sourceStart,
        sourceEnd: node.sourceEnd,
        fontState: activeFontState,
      });
      skipPostLineBreakSpace = false;
      continue;
    }

    if (node.kind === "mbox") {
      tokens.push({
        kind: "mbox",
        text: node.text,
        content: node.content,
        contentStart: node.contentStart,
        contentEnd: node.contentEnd,
        children: node.children,
        command: node.command,
        ...(node.boxWidth !== undefined ? { boxWidth: node.boxWidth } : {}),
        ...(node.boxAlign !== undefined ? { boxAlign: node.boxAlign } : {}),
        ...(node.backgroundColor !== undefined ? { backgroundColor: node.backgroundColor } : {}),
        ...(node.frameColor !== undefined ? { frameColor: node.frameColor } : {}),
        sourceStart: node.sourceStart,
        sourceEnd: node.sourceEnd,
        fontState: activeFontState,
      });
      skipPostLineBreakSpace = false;
      continue;
    }

    if (node.kind === "rule") {
      tokens.push({
        kind: "rule",
        text: node.text,
        ruleRaise: node.raise,
        ruleWidth: node.width,
        ruleHeight: node.height,
        ...(node.strut ? { ruleIsStrut: true as const, ruleStrutBaselineSkipPt: node.strutBaselineSkipPt ?? activeFontState.baselineSkipPt } : {}),
        sourceStart: node.sourceStart,
        sourceEnd: node.sourceEnd,
        fontState: activeFontState,
      });
      skipPostLineBreakSpace = false;
      continue;
    }

    if (node.kind === "transform-box") {
      tokens.push({ kind: "transform-box", text: node.text, transformBox: node, sourceStart: node.sourceStart, sourceEnd: node.sourceEnd, fontState: activeFontState });
      skipPostLineBreakSpace = false;
      continue;
    }
    if (node.kind === "tabular") {
      tokens.push({ kind: "tabular", text: node.text, table: node.table, sourceStart: node.sourceStart, sourceEnd: node.sourceEnd, fontState: activeFontState });
      skipPostLineBreakSpace = false;
      continue;
    }
    if (node.kind === "includegraphics") {
      tokens.push({
        kind: "includegraphics",
        text: node.text,
        graphicsFilename: node.filename,
        graphicsFilenameStart: node.filenameStart,
        graphicsFilenameEnd: node.filenameEnd,
        graphicsOptions: node.options,
        sourceStart: node.sourceStart,
        sourceEnd: node.sourceEnd,
        fontState: activeFontState,
      });
      skipPostLineBreakSpace = false;
      continue;
    }

    if (node.kind === "raisebox") {
      tokens.push({
        kind: "raisebox",
        text: node.text,
        content: node.content,
        contentStart: node.contentStart,
        contentEnd: node.contentEnd,
        children: node.children,
        lift: node.lift,
        ...(node.relativeLiftEm !== undefined ? { relativeLiftEm: node.relativeLiftEm } : {}),
        ...(node.childFontScale !== undefined ? { childFontScale: node.childFontScale } : {}),
        ...(node.script !== undefined ? { script: node.script } : {}),
        ...(node.boxHeight !== undefined ? { boxHeight: node.boxHeight } : {}),
        ...(node.boxDepth !== undefined ? { boxDepth: node.boxDepth } : {}),
        sourceStart: node.sourceStart,
        sourceEnd: node.sourceEnd,
        fontState: activeFontState,
      });
      skipPostLineBreakSpace = false;
      continue;
    }

    if (node.kind === "dimension-box") {
      tokens.push({
        kind: "dimension-box",
        text: node.text,
        content: node.content,
        contentStart: node.contentStart,
        contentEnd: node.contentEnd,
        children: node.children,
        dimensionCommand: node.command,
        sourceStart: node.sourceStart,
        sourceEnd: node.sourceEnd,
        fontState: activeFontState,
      });
      skipPostLineBreakSpace = false;
      continue;
    }

    if (node.kind === "font-declaration" || node.kind === "style-declaration") {
      activeFontState = simpleTexFontStateAfterDeclaration(activeFontState, node, fontState);
      continue;
    }

    if (node.kind === "group") {
      const childTokens = simpleTexInlineNodesToTokens(
        node.children,
        activeFontState
      );
      if (skipPostLineBreakSpace && childTokens[0]?.kind === "space") {
        tokens.push(...childTokens.slice(1));
      } else {
        tokens.push(...childTokens);
      }
      skipPostLineBreakSpace = childTokens.at(-1)?.kind === "forced-break";
      continue;
    }

    if (node.kind === "space") {
      if (skipPostLineBreakSpace) {
        continue;
      }
      tokens.push({
        kind: "space",
        text: " ",
        sourceStart: node.sourceStart,
        sourceEnd: node.sourceEnd,
        fontState: activeFontState,
        ...(node.nonBreaking !== undefined ? { nonBreaking: node.nonBreaking } : {}),
        ...(node.controlSpace !== undefined ? { controlSpace: node.controlSpace } : {}),
      });
      continue;
    }

    if (node.kind === "hskip") {
      tokens.push({
        kind: "hskip",
        text: node.text,
        sourceStart: node.sourceStart,
        sourceEnd: node.sourceEnd,
        fontState: activeFontState,
        skipWidth: node.width,
        ...(node.kern ? { skipKern: true as const } : {}),
        ...(node.star ? { skipStar: true as const } : {}),
        ...(node.infiniteStretch ? { skipInfiniteStretch: node.infiniteStretch } : {}),
      });
      skipPostLineBreakSpace = false;
      continue;
    }

    if (node.kind === "literal") {
      // Literal source is displayed in the typewriter face; OT1 typewriter
      // keeps \ { } _ # % ^ ~ & at their ASCII positions, unlike roman.
      const literalFontState: SimpleTexFontState = {
        ...activeFontState,
        family: "typewriter",
        series: "medium",
        shape: "upright",
      };
      const literalInfo: SimpleTexTokenLiteralInfo = node.detail
        ? { reason: node.reason, detail: node.detail }
        : { reason: node.reason };
      // Split on whitespace: text tokens must not contain spaces (TFM fonts
      // have no glyph at 0x20), and spaces are the only break opportunities
      // inside a literal run.
      const pattern = /([ \n]+)|([^ \n]+)/g;
      let match: RegExpExecArray | null;
      while ((match = pattern.exec(node.text)) !== null) {
        const segmentStart = node.sourceStart + match.index;
        const segmentEnd = segmentStart + match[0].length;
        if (match[1] !== undefined) {
          tokens.push({
            kind: "space",
            text: " ",
            sourceStart: segmentStart,
            sourceEnd: segmentEnd,
            fontState: literalFontState,
            literal: literalInfo,
          });
        } else {
          tokens.push({
            kind: "text",
            text: match[0],
            sourceStart: segmentStart,
            sourceEnd: segmentEnd,
            fontState: literalFontState,
            literal: literalInfo,
          });
        }
      }
      skipPostLineBreakSpace = false;
      continue;
    }

    skipPostLineBreakSpace = false;
    tokens.push({
      kind: "text",
      text: node.text,
      sourceStart: node.sourceStart,
      sourceEnd: node.sourceEnd,
      fontState: node.textCompanion ? { ...activeFontState, textCompanion: node.textCompanion } : activeFontState,
      ...(node.texLigatureSource !== undefined ? { texLigatureSource: node.texLigatureSource } : {}),
    });
    if (node.breakAfterPenalty !== undefined) tokens.push({ kind: "penalty", text: "", sourceStart: node.sourceEnd, sourceEnd: node.sourceEnd, penalty: node.breakAfterPenalty, fontState: activeFontState });
  }
  return tokens;
}

function simpleTexFontStateHasItalicCorrection(
  state: SimpleTexFontState | undefined
): boolean {
  return state?.shape === "italic" || state?.shape === "slanted";
}

/**
 * \sw@slant's \/: the italic correction of the character that ends the
 * list, once one skip and then one penalty before the font command are set
 * aside (nothing when something else ends it).
 */
function markTextTokenBeforeSkipItalicCorrection(tokens: SimpleTexToken[]): void {
  let index = tokens.length - 1;
  if (tokens[index]?.kind === "space") index -= 1;
  if (tokens[index]?.kind === "penalty") index -= 1;
  const token = tokens[index];
  if (token?.kind !== "text") return;
  tokens[index] = {
    ...token,
    italicCorrectionAfter: true,
    ...(token.italicCorrectionAfter ? { italicCorrectionUnconditional: true } : {}),
  };
}

function markLastTextTokenItalicCorrection(tokens: SimpleTexToken[]): void {
  for (let index = tokens.length - 1; index >= 0; index -= 1) {
    const token = tokens[index];
    if (token?.kind !== "text") {
      continue;
    }
    tokens[index] = {
      ...token,
      italicCorrectionAfter: true,
      ...(token.italicCorrectionAfter ? { italicCorrectionUnconditional: true } : {}),
    };
    break;
  }
}

export function simpleTexFontStateForCommand(
  current: SimpleTexFontState,
  command: SimpleTexFontCommandName
): SimpleTexFontState {
  if (command === "textit") {
    return { ...current, shape: "italic" };
  }
  if (command === "textsl") {
    return { ...current, shape: "slanted" };
  }
  if (command === "textup") {
    return { ...current, shape: "upright" };
  }
  if (command === "textbf") {
    return { ...current, series: "bold" };
  }
  if (command === "textmd") {
    return { ...current, series: "medium" };
  }
  if (command === "texttt") {
    return { ...current, family: "typewriter" };
  }
  if (command === "emph") {
    return {
      ...current,
      shape: current.emphasisStyle === "beamer" ? "italic" : current.shape === "italic" ? "upright" : "italic",
    };
  }
  if (command === "textnormal") {
    return { ...luaLatexNormalFontState, ...(current.sizePt !== undefined ? { sizePt: current.sizePt } : {}), ...(current.baselineSkipPt !== undefined ? { baselineSkipPt: current.baselineSkipPt } : {}), ...(current.emphasisStyle !== undefined ? { emphasisStyle: current.emphasisStyle } : {}), ...(current.color !== undefined ? { color: current.color } : {}), ...(current.tabularRegisters !== undefined ? { tabularRegisters: current.tabularRegisters } : {}) };
  }
  if (command === "textsf") {
    return { ...current, family: "sans" };
  }
  if (command === "textsc") {
    return { ...current, shape: "small-caps" };
  }
  return { ...current, family: "roman" };
}

export function simpleTexFontStateForDeclaration(
  current: SimpleTexFontState,
  command: SimpleTexFontDeclarationName
): SimpleTexFontState {
  if (command === "frenchspacing" || command === "nonfrenchspacing") return { ...current, frenchSpacing: command === "frenchspacing" };
  const next = fontStateForDeclaration(current, command);
  // The space factor codes are not the font's: font declarations keep them.
  return current.frenchSpacing === undefined ? next : { ...next, frenchSpacing: current.frenchSpacing };
}

function fontStateForDeclaration(
  current: SimpleTexFontState,
  command: SimpleTexFontDeclarationName
): SimpleTexFontState {
  if (command === "it") {
    return { ...defaultSimpleTexFontState, shape: "italic", ...(current.baselineSkipPt !== undefined ? { baselineSkipPt: current.baselineSkipPt } : {}), ...(current.emphasisStyle !== undefined ? { emphasisStyle: current.emphasisStyle } : {}), ...(current.tabularRegisters !== undefined ? { tabularRegisters: current.tabularRegisters } : {}) };
  }
  if (command === "bf") {
    return { ...defaultSimpleTexFontState, series: "bold", ...(current.baselineSkipPt !== undefined ? { baselineSkipPt: current.baselineSkipPt } : {}), ...(current.emphasisStyle !== undefined ? { emphasisStyle: current.emphasisStyle } : {}), ...(current.tabularRegisters !== undefined ? { tabularRegisters: current.tabularRegisters } : {}) };
  }
  if (command === "rm") {
    return { ...defaultSimpleTexFontState, ...(current.baselineSkipPt !== undefined ? { baselineSkipPt: current.baselineSkipPt } : {}), ...(current.emphasisStyle !== undefined ? { emphasisStyle: current.emphasisStyle } : {}), ...(current.tabularRegisters !== undefined ? { tabularRegisters: current.tabularRegisters } : {}) };
  }
  if (command === "sf") {
    return { ...defaultSimpleTexFontState, family: "sans", ...(current.baselineSkipPt !== undefined ? { baselineSkipPt: current.baselineSkipPt } : {}), ...(current.emphasisStyle !== undefined ? { emphasisStyle: current.emphasisStyle } : {}), ...(current.tabularRegisters !== undefined ? { tabularRegisters: current.tabularRegisters } : {}) };
  }
  if (command === "sl") {
    return { ...defaultSimpleTexFontState, shape: "slanted", ...(current.baselineSkipPt !== undefined ? { baselineSkipPt: current.baselineSkipPt } : {}), ...(current.emphasisStyle !== undefined ? { emphasisStyle: current.emphasisStyle } : {}), ...(current.tabularRegisters !== undefined ? { tabularRegisters: current.tabularRegisters } : {}) };
  }
  if (command === "sc") {
    return { ...defaultSimpleTexFontState, shape: "small-caps", ...(current.baselineSkipPt !== undefined ? { baselineSkipPt: current.baselineSkipPt } : {}), ...(current.emphasisStyle !== undefined ? { emphasisStyle: current.emphasisStyle } : {}), ...(current.tabularRegisters !== undefined ? { tabularRegisters: current.tabularRegisters } : {}) };
  }
  if (command === "tt") {
    return { ...defaultSimpleTexFontState, family: "typewriter", ...(current.baselineSkipPt !== undefined ? { baselineSkipPt: current.baselineSkipPt } : {}), ...(current.emphasisStyle !== undefined ? { emphasisStyle: current.emphasisStyle } : {}), ...(current.tabularRegisters !== undefined ? { tabularRegisters: current.tabularRegisters } : {}) };
  }
  if (command === "boldmath") {
    return { ...current, mathVersion: "bold" };
  }
  if (command === "unboldmath") {
    const { mathVersion: _mathVersion, ...rest } = current;
    return rest;
  }
  if (command === "em") {
    return {
      ...current,
      shape: current.shape === "italic" ? "upright" : "italic",
    };
  }
  if (command === "normalfont") {
    return { ...luaLatexNormalFontState, ...(current.sizePt !== undefined ? { sizePt: current.sizePt } : {}), ...(current.baselineSkipPt !== undefined ? { baselineSkipPt: current.baselineSkipPt } : {}), ...(current.emphasisStyle !== undefined ? { emphasisStyle: current.emphasisStyle } : {}), ...(current.color !== undefined ? { color: current.color } : {}), ...(current.tabularRegisters !== undefined ? { tabularRegisters: current.tabularRegisters } : {}) };
  }
  if (command === "itshape") {
    return { ...current, shape: "italic" };
  }
  if (command === "slshape") {
    return { ...current, shape: "slanted" };
  }
  if (command === "upshape") {
    return { ...current, shape: "upright" };
  }
  if (command === "scshape") {
    return { ...current, shape: "small-caps" };
  }
  if (command === "bfseries") {
    return { ...current, series: "bold" };
  }
  if (command === "mdseries") {
    return { ...current, series: "medium" };
  }
  if (command === "sffamily") {
    return { ...current, family: "sans" };
  }
  if (command === "ttfamily") {
    return { ...current, family: "typewriter" };
  }
  return { ...current, family: "roman" };
}
