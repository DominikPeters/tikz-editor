import type { SimpleTexBoxBlockItem } from "./ir.js";
import type { TexVListItem } from "./vlist/types.js";
import type { TexTabularLayoutProfile } from "./tabular/types.js";
import type { TexTextFontProfile } from "./fonts/text-profile.js";
import type { SimpleTexListKind, SimpleTexParagraphIrOptions, TexSpaceGlueProfile } from "./ir.js";
import type { TexMathBoxProvider } from "./layout-inline-items.js";
import type { DocumentGraphicsResolver } from "../../graphics/types.js";
import type { TexLength } from "./coordinates.js";
import type { TexDimensionContext } from "./dimensions.js";

/**
 * A generated list marker measured in ems of the surrounding paragraph font.
 *
 * SVG coordinates use the native math renderer's 100-units-per-TeX-point,
 * baseline-at-zero convention. A negative depth models TeX constructs such
 * as a raised Beamer marker without losing the marker's painted box geometry.
 */
export interface TexListMarkerProfile {
  readonly svgBody: string;
  readonly widthEm: number;
  readonly heightEm: number;
  readonly depthEm: number;
  /**
   * Additional horizontal displacement of the marker's label box.
   *
   * This models template wrappers such as Beamer inmargin's zero-width
   * `\llap`, independently from the list body's `\leftmargin`.
   */
  readonly rightEdgeOffsetEm?: number;
  /** Optional font glyph used instead of an authored SVG marker shape. */
  readonly glyph?: Readonly<{
    text: string;
    code: number;
    fontId: string;
    fontSizePt: number;
    color: string;
    /** Baseline offset from the surrounding marker baseline. */
    baselineOffsetEm: number;
  }>;
  /** Painted sub-rectangle relative to the marker box's top-left corner. */
  readonly paintBoundsEm?: Readonly<{
    x: number;
    y: number;
    width: number;
    height: number;
  }>;
  /** Optional text projected over a decorated enumerate marker. */
  readonly projectedText?: Readonly<{
    text: string;
    fontId: string;
    fontSizePt: number;
    color: string;
    xEm: number;
    /** Baseline offset from the surrounding marker baseline. */
    baselineOffsetEm: number;
  }>;
  /** The marker paint is a path; structural traces compare its text only. */
  readonly traceAsGlyph?: boolean;
}

/**
 * Resolved LaTeX list parameters for a document profile.
 *
 * Margins remain font-relative because the class definitions use `em`;
 * vertical lengths are absolute TeX points after the active size command has
 * selected `\@listi`, `\@listii`, and `\@listiii`.
 */
export interface TexListLayoutProfile {
  /** Class-owned list dimensions are assigned before later font changes. */
  readonly dimensionFontSizePt?: number;
  /** `\labelsep` in em of `dimensionFontSizePt`; LaTeX classes use 0.5em. */
  readonly labelSepEm?: number;
  readonly fontDepthOffset?: number;
  /** Beamer loads enumerate.sty's literal mini templates. */
  readonly enumerateMiniTemplates?: boolean;
  readonly resolveEnumerateText?: (counters: readonly number[], labelDepth: number) => string | undefined;
  /** Ambient paragraph glue, outside lists (which install their own parsep). */
  readonly paragraphSkipPt?: number;
  /** Beamer selects the incoming list body font before ending the preceding paragraph. */
  readonly selectBodyFontBeforeList?: boolean;
  /** Class-owned center/flushleft/flushright (trivlist) boundary skips. */
  readonly trivlistTopsepPt?: number;
  /** `minus` part of the class's topsep for center/flush environments. */
  readonly trivlistShrinkPt?: number;
  /** Live topsep after a class's begin-list hook, distinct from captured list boundary glue. */
  readonly liveListTopsepPt?: number;
  readonly trivlistPartopsepPt?: number;
  /** Size commands replace the first-level list defaults in LaTeX classes. */
  readonly sizeOverrides?: readonly { readonly fontSizePt: number; readonly topsepPt: number; readonly topsepStretchPt: number; readonly topsepShrinkPt: number; readonly parsepPt: number; readonly parsepStretchPt: number; readonly parsepShrinkPt: number; readonly itemsepPt: number; readonly itemsepStretchPt: number; readonly itemsepShrinkPt: number }[];
  /** Class-owned body font switches; omitted depths inherit the ambient font. */
  readonly bodyFontSizePtByDepth?: readonly (number | undefined)[];
  readonly bodyBaselineSkipPtByDepth?: readonly (number | undefined)[];
  readonly bodyDisplaySkipCommandByDepth?: SimpleTexParagraphIrOptions["listBodyDisplaySkipCommands"];
  readonly groupItemBodies?: boolean;
  /**
   * Beamer's quote, quotation and verse (beamerbaselocalstructure.sty): the
   * list sits in a `beamercolorbox[vmode]`, one box in the surrounding
   * vertical list (baselineskip or lineskip glue above it, depth 0 below),
   * with the class's \topsep inside at both ends and \leftmargin on both
   * sides.
   */
  readonly boxedQuotes?: boolean;
  /** The background (CSS color) of each boxed quote environment's \beamercolorbox, when its color has one. */
  readonly quoteBackgrounds?: Readonly<Partial<Record<"quote" | "quotation" | "verse", string>>>;
  /** The em of verse's font (\rmfamily\itshape) at a size, for its \leftmargin and \parsep. */
  readonly verseEmPt?: (sizePt: number) => number;
  /** LaTeX suppresses the first list's opening glue in a fresh minipage. */
  readonly suppressInitialTopsep?: boolean;
  readonly leftMarginEmByDepth: readonly number[];
  /**
   * Where a list's lines sit against the paragraph's own margins, in pt.
   * A list resets a box's \leftskip and \rightskip (Beamer's \raggedright
   * in a title box with a sep): its margins then count from the box's edges,
   * which lie these widths outside the paragraph's (negative).
   */
  readonly outerMarginsPt?: { readonly left: number; readonly right: number };
  /**
   * Beamer's description lists: the labels sit in a column this wide
   * (`description width`, 2cm), right-aligned, with the items' text after
   * it at its width plus `\labelsep`; a wider label pushes its first line
   * along. Without it, descriptions are LaTeX's: the label inline.
   */
  readonly descriptionLabelWidthPt?: number;
  /** A list's own column, from its widest label (`\begin{description}[Longest]`), keyed by the list's source start. */
  readonly descriptionLabelWidths?: ReadonlyMap<number, number>;
  readonly bibliographyMargins?: ReadonlyMap<number, number>;
  readonly bibliographyParsepPt?: number;
  readonly topsepPtByDepth: readonly number[];
  readonly topsepStretchPtByDepth?: readonly number[];
  readonly topsepShrinkPtByDepth?: readonly number[];
  readonly partopsepPtByDepth: readonly number[];
  readonly itemsepPtByDepth: readonly number[];
  readonly itemsepStretchPtByDepth?: readonly number[];
  readonly itemsepShrinkPtByDepth?: readonly number[];
  readonly parsepPtByDepth: readonly number[];
  readonly parsepStretchPtByDepth?: readonly number[];
  readonly parsepShrinkPtByDepth?: readonly number[];
  readonly initialItemBaselineAdjustmentPt: number;
  readonly itemizeMarkersByDepth?: readonly TexListMarkerProfile[];
  readonly resolveItemizeMarker?: (labelDepth: number, fontSizePt: number | undefined, listDepth?: number) => TexListMarkerProfile | undefined;
  readonly resolveEnumerateMarker?: (
    itemIndex: number,
    labelDepth: number,
    fontSizePt?: number
  ) => TexListMarkerProfile | undefined;
  /** Class-owned label color, independent of the surrounding list body. */
  readonly resolveLabelColor?: (kind: SimpleTexListKind, labelDepth: number, listDepth: number) => string | undefined;
}

export interface TexDisplayMathGlueProfile {
  readonly sizePt: number;
  readonly stretchPt: number;
  readonly shrinkPt: number;
}

/**
 * Class- and font-size-owned TeX display parameters.
 *
 * LaTeX installs these registers as part of size selection, so consumers such
 * as Beamer must be able to replace the article/10pt defaults without
 * changing the generic VList algorithm.
 */
export interface TexDisplayMathLayoutProfile {
  /** Class-specific registers installed by named size declarations. */
  readonly sizeOverrides?: Readonly<Partial<Record<"normalsize" | "small" | "footnotesize", Pick<TexDisplayMathLayoutProfile, "above" | "below">>>>;
  /**
   * Some outer environments enter horizontal mode before their first source
   * token. If that token is display math, TeX ships a zero-sized line and
   * uses that line's two-quad pre-display allowance to select display skips.
   */
  readonly leadingDisplay?: Readonly<{
    readonly emptyLineBaselineSkipPt: number;
  }>;
  readonly above: Readonly<{
    normal: TexDisplayMathGlueProfile;
    short: TexDisplayMathGlueProfile;
  }>;
  readonly below: Readonly<{
    normal: TexDisplayMathGlueProfile;
    short: TexDisplayMathGlueProfile;
  }>;
}

export interface TexLayoutIrOptions {
  /** A containing class environment can commit the horizontal mode resumed by a display. */
  readonly commitPostDisplayParagraph?: (sourceEnd: number) => boolean;
  readonly resolveBlockBox?: (box: SimpleTexBoxBlockItem) => readonly TexVListItem[] | undefined;
  readonly namedFontSizes?: SimpleTexParagraphIrOptions["namedFontSizes"];
  readonly width?: TexLength;
  /** Ambient TeX dimension registers, resolved before inline box lowering. */
  readonly dimensionContext?: TexDimensionContext;
  readonly parindent?: TexLength;
  readonly rightskipStretch?: TexLength;
  readonly baselineSkip?: TexLength;
  readonly initialPreviousDepth?: TexLength;
  readonly listProfile?: TexListLayoutProfile;
  readonly displayMathProfile?: TexDisplayMathLayoutProfile;
  readonly tabularProfile?: TexTabularLayoutProfile;
  readonly tikzTextWidthNode?: boolean;
  readonly spaceGlueProfile?: TexSpaceGlueProfile;
  readonly textFontProfile?: TexTextFontProfile;
  readonly mathBoxProvider?: TexMathBoxProvider;
  readonly graphicsResolver?: DocumentGraphicsResolver;
}
