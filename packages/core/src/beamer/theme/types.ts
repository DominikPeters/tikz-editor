import type { Diagnostic } from "../../diagnostics/types.js";
import type { BeamerTitleInsert } from "./chrome-metadata.js";
import type { Span } from "../../ast/types.js";
import type { TexHyphenationLanguage } from "../../text/knuth-plass/languages/registry.js";
import type { TexFileFontSetup } from "../../text/tex/fonts/tex-file-faces.js";
import type { MappedText } from "../../text/source-map.js";
import type { TemplateParagraphMeasure, TemplateParagraphRequest } from "./template-machine.js";
import type {
  BeamerBlockEnvironment,
} from "../content-types.js";
import type {
  BeamerDelimitedSourceValue,
  BeamerDocumentModel,
  BeamerFrameModel,
  BeamerSectionModel,
  BeamerThemeKind,
  BeamerThemeUseModel,
} from "../types.js";
import type { BeamerPageGeometry, BeamerRect } from "../types.js";

export type BeamerThemeFontRole =
  | "normal-text"
  | "title"
  | "subtitle"
  | "author"
  | "institute"
  | "date"
  | "frame-title"
  | "frame-subtitle"
  | "headline"
  | "section-in-head-foot"
  | "subsection-in-head-foot"
  | "title-in-sidebar"
  | "author-in-sidebar"
  | "section-in-sidebar"
  | "subsection-in-sidebar"
  | "footline"
  | "page-number"
  | "block-title"
  | "block-body";

/** A fontspec family whose faces are runtime OpenType fonts (runtime-registry.ts ids). */
export type BeamerRuntimeTypeface = {
  readonly kind: "runtime";
  readonly name: string;
  readonly upright: `otf:${string}`;
  readonly italic: `otf:${string}`;
  readonly bold: `otf:${string}`;
  readonly boldItalic: `otf:${string}`;
};

export type BeamerThemeFont = {
  family: "serif" | "sans" | "monospace";
  typeface?: "fira" | BeamerRuntimeTypeface;
  /** Document-level fontspec families so inline \textrm/\textsf/\texttt use them. */
  fontspecFamilies?: {
    readonly serif?: BeamerRuntimeTypeface;
    readonly sans?: BeamerRuntimeTypeface;
    readonly monospace?: BeamerRuntimeTypeface;
  };
  /** Document-level \newfontfamily commands so inline switches work in frame bodies. */
  fontFamilyCommands?: Readonly<Record<string, BeamerRuntimeTypeface>>;
  /**
   * The text encoding fontenc or babel selects (T1, T2A), whose EC/LH fonts
   * then set the role's text; `romanOnly` when every family is cmr (lmodern
   * with T2A).
   */
  textEncoding?: { readonly encoding: "T1" | "T2A" | "LGR" | "T5"; readonly romanOnly: boolean };
  /**
   * The families pdfLaTeX font packages (times, helvet, newtxtext) set,
   * whose faces, read from the TeX installation, set the role's text in
   * those families; the rest keep the role's other fonts.
   */
  textPackages?: TexFileFontSetup;
  /** babel's \frenchspacing, which its Cyrillic languages select. */
  frenchSpacing?: boolean;
  /** Hyphenation patterns of babel's main language, when not English's. */
  hyphenation?: TexHyphenationLanguage;
  /** professionalfonts suppresses Beamer's replacements of math alphabets. */
  suppressMathReplacements?: boolean;
  mathFamily?: "serif" | "sans";
  /** type1cm (beamerposter loads it) replaces the CM math shapes' sizes. */
  computerModernSizes?: "type1cm";
  series: "medium" | "bold";
  shape: "upright" | "italic" | "slanted" | "small-caps";
  sizePt: number;
  lineHeightPt: number;
  /**
   * Records a source-requested face which the current native profile
   * substitutes. The layout engine still uses the resolved family above.
   */
  substitutedFor?: string;
};

export type BeamerThemeColor = {
  parent?: string;
  /** Authored parent lists are visited in order, then the role's own fields. */
  parents?: readonly string[];
  use?: readonly string[];
  fg?: string;
  bg?: string;
  fgExpression?: { value: string; span: Span; authored?: true };
  bgExpression?: { value: string; span: Span; authored?: true };
  /** Optional unquantized RGB channels used when downstream xcolor mixes. */
  fgRgb?: readonly [number, number, number];
  /**
   * Deferred `foreground.fg!percentage!background.bg` mix.
   *
   * Beamer color declarations such as `navigation symbols` retain references
   * to other color roles. Keeping that relationship in the resolved theme
   * lets a later color theme update `structure` without requiring every
   * dependent role to be patched by hand.
   */
  fgMix?: {
    foregroundRole: string;
    backgroundRole: string;
    foregroundPercent: number;
  };
  /** Deferred background counterpart of `fgMix`. */
  bgMix?: {
    foregroundRole: string;
    backgroundRole: string;
    foregroundPercent: number;
  };
};

export type ResolvedBeamerThemeColor = {
  fg?: string;
  bg?: string;
};

export type BeamerThemeDimensions = {
  textMarginLeftPt: number;
  textMarginRightPt: number;
  listLeftMarginEmByDepth: readonly [number, number, number];
  /** `\labelsep` in em of the class font; LaTeX's default is 0.5em. */
  listLabelSepEm?: number;
  sidebarWidthLeft:
    | { kind: "absolute"; valuePt: number }
    | { kind: "page-width"; ratio: number };
  sidebarWidthRight:
    | { kind: "absolute"; valuePt: number }
    | { kind: "page-width"; ratio: number };
};

export type BeamerThemeTemplateRef = {
  id: string;
  options: Readonly<Record<string, string | boolean | number>>;
};

export type BeamerThemeTemplates = {
  sidebar: BeamerThemeTemplateRef;
  headline: BeamerThemeTemplateRef;
  footline: BeamerThemeTemplateRef;
  navigationSymbols: BeamerThemeTemplateRef;
  frameTitle: BeamerThemeTemplateRef;
  titlePage: BeamerThemeTemplateRef;
  sectionPage: BeamerThemeTemplateRef;
  block: BeamerThemeTemplateRef;
  bullets: readonly [
    BeamerThemeTemplateRef,
    BeamerThemeTemplateRef,
    BeamerThemeTemplateRef,
  ];
  enumerations: readonly [
    BeamerThemeTemplateRef,
    BeamerThemeTemplateRef,
    BeamerThemeTemplateRef,
  ];
};

export type BeamerThemeComponentProvenance = {
  kind: BeamerThemeKind | "class-defaults";
  name: string;
  source: BeamerThemeUseModel | null;
};

/**
 * Fully reduced theme state consumed by frame composition.
 *
 * Theme names are intentionally absent from the renderer-facing decisions:
 * structural variation is represented by template references, while colors,
 * fonts, dimensions, and options are resolved data.
 */
export type ResolvedBeamerTheme = {
  id: string;
  colors: Readonly<Record<string, BeamerThemeColor>>;
  /** Preamble xcolor definitions; colorlet aliases have declaration-time values. */
  colorAliases?: Readonly<Record<string, string>>;
  colorAliasRgb?: Readonly<Record<string, readonly [number, number, number]>>;
  fonts: Readonly<Record<BeamerThemeFontRole, BeamerThemeFont>>;
  /** Face fields explicitly assigned to a role, excluding inherited parent values. */
  fontRoleOverrides?: Readonly<Partial<Record<BeamerThemeFontRole, readonly ("family" | "series" | "shape")[]>>>;
  /** `\setbeamertemplate{role}[choice]` in force at the end of the preamble, local theme files included. */
  templateChoices?: Readonly<Record<string, string>>;
  dimensions: Readonly<BeamerThemeDimensions>;
  templates: Readonly<BeamerThemeTemplates>;
  options: Readonly<Record<string, string | boolean>>;
  appliedComponents: readonly BeamerThemeComponentProvenance[];
  diagnostics: readonly Diagnostic[];
  /** `\setbeamerfont` declarations by element name, including elements that are not font roles. */
  elementFonts?: Readonly<Record<string, BeamerTemplateElementFont>>;
  /** Template bodies from the preamble and local theme files that the interpreter lays out. */
  interpreted?: {
    templates: Readonly<Record<string, BeamerInterpretedTemplate>>;
    /** The effective preamble in reading order, which defines the templates' macros and spacing registers. */
    units: readonly BeamerTemplateProgramUnit[];
  };
};

/** A `\setbeamerfont` element's declarations, applied over the font in force at `\usebeamerfont`. */
export type BeamerTemplateElementFont = {
  family?: BeamerThemeFont["family"];
  typeface?: BeamerThemeFont["typeface"];
  series?: BeamerThemeFont["series"];
  shape?: BeamerThemeFont["shape"];
  sizePt?: number;
  lineHeightPt?: number;
};

/** The source of a `\setbeamertemplate` body that the interpreter lays out. */
export type BeamerInterpretedTemplate = {
  /** The template name: `headline`, `footline`, `block begin`, `block alerted end`, ... */
  role: string;
  body: string;
  /** The theme file defining it, or null for the main document. */
  file: string | null;
  /** Offset of `body` in the main document, when it is the main document's text. */
  offset: number | null;
  /** Where diagnostics are reported. */
  reportAt: Span;
  /** The stock template this one replaced, used when the body cannot be laid out. */
  fallback: BeamerThemeTemplateRef;
  /** The first construct outside the vocabulary, found when the theme was resolved. */
  unsupported?: string;
  /**
   * `\addtobeamertemplate` material, oldest first: each one's `before` goes
   * in front of everything so far and its `after` behind it.
   */
  additions?: readonly BeamerTemplateAddition[];
};

/** One `\addtobeamertemplate{name}{before}{after}`. */
export type BeamerTemplateAddition = {
  before: string;
  after: string;
  /** Offsets of `before` and `after` in the main document, when they are its text. */
  beforeOffset: number | null;
  afterOffset: number | null;
  span: Span;
};

/** Text whose definitions (macros, lengths) the interpreter runs before laying out a template. */
/**
 * A piece of the effective preamble, in TeX's reading order: the main
 * preamble up to a local theme's load command, that theme file's text (and
 * the files it loads in turn, spliced in alike), the main preamble after it.
 */
export type BeamerTemplateProgramUnit = {
  /** The theme file, or null for the main document. */
  file: string | null;
  text: string;
  /** Offset of `text` in the main document, or null for a theme file (its templates are not edited in place). */
  offset: number | null;
  /** Offset of `text` in its own file. */
  fileOffset: number;
};

export type BeamerThemeUse = {
  kind: BeamerThemeKind;
  name: string;
  options: Readonly<Record<string, string | boolean>>;
  source: BeamerThemeUseModel;
};

export type BeamerTemplateTextSource =
  | {
      kind: "mapped";
      value: BeamerDelimitedSourceValue;
      /** A title-page field: typeset as this insert does (`\inst`, `\and`). */
      insert?: BeamerTitleInsert;
    }
  | {
      /** Interpreted template text, with its own source mapping. */
      kind: "text";
      mapped: MappedText;
      sourceSpan: Span;
    }
  | {
      kind: "derived";
      text: string;
      sourceSpan: Span;
    };

export type BeamerTemplatePathCommand =
  | {
      kind: "move";
      x: number;
      y: number;
    }
  | {
      kind: "line";
      x: number;
      y: number;
    }
  | {
      kind: "cubic";
      control1X: number;
      control1Y: number;
      control2X: number;
      control2Y: number;
      x: number;
      y: number;
    }
  | {
      kind: "close";
    };

export type BeamerTemplateVectorShape =
  | {
      kind: "path";
      commands: readonly BeamerTemplatePathCommand[];
      fillColorRole?: string;
      fillOpacity?: number;
      strokeColorRole?: string;
      strokeWidthPt?: number;
      lineCap?: "butt" | "round" | "square";
      lineJoin?: "miter" | "round" | "bevel";
    }
  | {
      kind: "rect";
      x: number;
      y: number;
      width: number;
      height: number;
      fillColorRole?: string;
      fillOpacity?: number;
      fillGradient?: {
        direction: "horizontal" | "vertical";
        stops: readonly {
          offset: number;
          colorRole: string;
          paint: "foreground" | "background";
          opacity?: number;
        }[];
      };
      strokeColorRole?: string;
      strokeWidthPt?: number;
    }
  | {
      kind: "circle";
      cx: number;
      cy: number;
      radius: number;
      fillColorRole?: string;
      fillOpacity?: number;
      strokeColorRole?: string;
      strokeWidthPt?: number;
    };

export type BeamerTemplatePrimitive =
  | {
      kind: "fill";
      id: string;
      sourceSpan: Span;
      bounds: BeamerRect;
      colorRole: string;
      /** Color-box fills use the background; rules/hooks use the foreground. */
      paint?: "background" | "foreground";
      /** TikZ paints paths in the PDF without emitting TeX rule nodes. */
      tikzPath?: boolean;
      /** An explicit CSS colour, from an interpreted template. */
      colorHex?: string;
    }
  | {
      kind: "text";
      id: string;
      sourceSpan: Span;
      bounds: BeamerRect;
      source: BeamerTemplateTextSource;
      fontRole: BeamerThemeFontRole;
      colorRole: string;
      alignment: "left" | "center" | "right";
      verticalAlignment: "top" | "center" | "bottom";
      /** Optional absolute page baseline for single-line template text. */
      baselineY?: number;
      /** Paragraph baseline register inherited at template paragraph termination. */
      baselineSkipPt?: number;
      /** Fixed interword glue for template-generated spacing such as `\,`. */
      interwordSpacePt?: number;
      justify?: boolean;
      /** Templates such as sidebar metadata preserve whole-word wrapping. */
      disableAutomaticHyphenation?: boolean;
      /** Stock short metadata is set in an unbreakable TeX hbox. */
      unbreakable?: boolean;
      /** An interpreted template's font and colour, replacing the role's. */
      font?: BeamerThemeFont;
      colorHex?: string;
    }
  | {
      kind: "vector";
      id: string;
      sourceSpan: Span;
      bounds: BeamerRect;
      templateId: string;
      layoutKind:
        | "background"
        | "frame-title"
        | "navigation-symbols"
        | "mini-frame-navigation"
        | "headline-decoration";
      shapes: readonly BeamerTemplateVectorShape[];
    };

export type BeamerChromeTemplatePlan = {
  inset: number;
  primitives: BeamerTemplatePrimitive[];
  /** What could not be drawn as the template says, found while laying it out for this frame. */
  diagnostics?: Diagnostic[];
};

export type BeamerFrameChromePlan = {
  topInset: number;
  headlineInset: number;
  frameTitleInset: number;
  bottomInset: number;
  primitives: BeamerTemplatePrimitive[];
  diagnostics?: Diagnostic[];
};

/**
 * One frame entry in Beamer's document-wide navigation model.
 *
 * Beamer writes the equivalent information to its `.nav` file independently
 * from the outer theme which eventually consumes it.
 */
export type BeamerNavigationFrameEntry = {
  frame: BeamerFrameModel;
  frameIndex: number;
};

export type BeamerNavigationSubsectionEntry = {
  subsection: BeamerSectionModel;
  subsectionIndex: number;
  /** The short title when supplied, otherwise the long source title. */
  title: BeamerDelimitedSourceValue;
  frames: readonly BeamerNavigationFrameEntry[];
};

export type BeamerNavigationSectionEntry = {
  section: BeamerSectionModel;
  sectionIndex: number;
  /** The short title when supplied, otherwise the long source title. */
  title: BeamerDelimitedSourceValue;
  frames: readonly BeamerNavigationFrameEntry[];
  directFrames: readonly BeamerNavigationFrameEntry[];
  subsections: readonly BeamerNavigationSubsectionEntry[];
};

export type BeamerNavigationModel = {
  frames: readonly BeamerNavigationFrameEntry[];
  sections: readonly BeamerNavigationSectionEntry[];
  /** Frames before the first section, matching Beamer's section number zero. */
  unsectionedFrames: readonly BeamerNavigationFrameEntry[];
  /** Subsections encountered before any top-level section. */
  orphanSubsections: readonly BeamerNavigationSubsectionEntry[];
};

/**
 * Frame-local view over the immutable navigation model.
 *
 * Template planners receive this snapshot instead of reconstructing section
 * topology from source spans or frame arrays.
 */
export type BeamerFrameNavigationSnapshot = {
  model: BeamerNavigationModel;
  currentFrame: BeamerNavigationFrameEntry;
  currentSection: BeamerNavigationSectionEntry | null;
  currentSubsection: BeamerNavigationSubsectionEntry | null;
  frameIndexInSection: number | null;
  frameIndexInSubsection: number | null;
};

export type BeamerTitlePageTemplatePlan = {
  templateId: string;
  style: "colorbox" | "rounded" | "inmargin" | "metropolis" | "moloch";
  shadow: boolean;
  outerBleedPt: number;
  paddingPt: number;
};

export type BeamerFrameTemplateContext = {
  /** Natural text width for horizontal template glue, measured by the shared frontend. */
  measureTemplateTextWidth?: (text: string, role: BeamerThemeFontRole) => number;
  measureSidebarMetadata?: (value: BeamerDelimitedSourceValue, role: "title-in-sidebar" | "author-in-sidebar", width: number) => { firstHeight: number; extent: number; endingDepth: number } | null;
  /** Measured strut-backed paragraphs for the stock frame-title color box. */
  measureFrameHeading?: (value: BeamerDelimitedSourceValue, role: "frame-title" | "frame-subtitle", width: number, struts?: { start: string; end: string; baselineSkipPt?: number }) => {
    firstHeight: number; extent: number; endingDepth: number; baselineSkip: number; xHeight: number;
  } | null;
  /** Lays out a paragraph of an interpreted template (width, alignment and font given). */
  measureTemplateParagraph?: (request: TemplateParagraphRequest) => TemplateParagraphMeasure | null;
  /** User length registers set in the preamble, in points. */
  lengthRegisters?: ReadonlyMap<string, number>;
  document: BeamerDocumentModel;
  frame: BeamerFrameModel;
  frameIndex: number;
  totalFrames: number;
  navigation: BeamerFrameNavigationSnapshot;
  step: number;
  page: BeamerPageGeometry;
  theme: ResolvedBeamerTheme;
};

export type BeamerBlockTemplatePlan = {
  templateId: string;
  style: "default" | "rounded" | "modern" | "inmargin";
  shadow: boolean;
  titleColorRole: string;
  bodyColorRole: string;
  titleFontRole: "block-title";
  bodyFontRole: "block-body";
  /**
   * Source-derived box constants. Rounded blocks use bp because their PGF
   * paths are specified in bp in beamerbaseboxes.sty.
   */
  geometry: {
    beforeSkipPt: number;
    afterSkipPt: number;
    outerBleedPt: number;
    roundedTopInsetPt: number;
    titleDepthFloorPt: number;
    titleExtraHeightPt: number;
    transitionHeightPt: number;
    bodyTopPaddingPt: number;
    bodyExtraHeightPt: number;
    /**
     * Natural TeX vbox material. This is deliberately separate from the PGF
     * paint geometry above: beamerbaseboxes.sty mixes pt layout skips with bp
     * path coordinates.
     */
    boxTopSkipPt: number;
    titleBodyGapPt: number;
    /**
     * When set, the body colorbox establishes its first paragraph baseline
     * with this baseline skip after an empty vbox. `bodyInitialVSkipEx`
     * models the preceding ex-relative correction. This is the default
     * Beamer block template's `vmode` behavior; rounded blocks instead use
     * the fixed `bodyTopPaddingPt`.
     */
    bodyFirstBaselineSkipPt: number | null;
    bodyInitialVSkipEx: number;
    /**
     * Default blocks remain separate vertical-list material, so the outer
     * frame computes inter-line glue against the title line's ascent.
     * Rounded blocks are packaged as one box.
     */
    flowBoxHeight: "natural" | "title-ascent" | "title-background";
    /**
     * Explicit vertical glue after the default body colorbox preserves the
     * box's depth as TeX's `\prevdepth`. Rounded boxes raise their body hbox
     * and expose zero depth instead.
     */
    flowEndingDepth: "zero" | "body-last-line";
    bodyBottomRaisePt: number;
    boxBottomSkipPt: number;
    cornerRadiusPt: number;
    shadowExtentPt: number;
  };
};

export type BeamerBlockTemplateContext = {
  environment: BeamerBlockEnvironment;
  theme: ResolvedBeamerTheme;
  /** The template drawing this environment when it is not the theme's stock one (`interpreted/block`). */
  templateId?: string;
};
