import type { Span } from "../ast/types.js";
import type { TcolorboxGeometry, TcolorboxPlan } from "./tcolorbox.js";
import type {
  BeamerBlockBodyNode,
  BeamerColumnBodyNode,
  BeamerFrameBodyNode,
  BeamerParagraphBodyNode,
  BeamerTheoremBodyNode,
  BeamerTitlePageBodyNode,
  BeamerColumnsBodyNode,
  BeamerContentsBodyNode,
} from "./content-types.js";
import type {
  BeamerBlockTemplatePlan,
  BeamerTitlePageTemplatePlan,
  ResolvedBeamerTheme,
} from "./theme/types.js";
import type {
  BeamerEmbeddedTikzLayout,
  BeamerParagraphLayout,
  BeamerRect,
} from "./types.js";
import type { BeamerOverlayVisibility } from "./overlay.js";
import type { BeamerUnsupportedPlaceholder } from "./unsupported-placeholder.js";

export type PreparedUnsupportedFlowItem = {
  kind: "unsupported";
  visibility: BeamerOverlayVisibility;
  placeholder: BeamerUnsupportedPlaceholder;
  height: number;
};

export type LaidParagraph = {
  layout: BeamerParagraphLayout;
  svgBody: string;
  height: number;
  listMarkers: readonly {
    id: string;
    sourceSpan?: Span;
    bounds: BeamerRect;
    traceAsGlyph: boolean;
    visibility: "visible" | "hidden";
  }[];
};

export type PreparedBlock = {
  theme?: ResolvedBeamerTheme;
  node: BeamerBlockBodyNode | BeamerTheoremBodyNode;
  plan: BeamerBlockTemplatePlan;
  width: number;
  title: LaidParagraph | null;
  packageBox?: { plan: TcolorboxPlan; geometry: TcolorboxGeometry };
  /** A block laid out from the theme's `block begin` and `block end` templates. */
  interpreted?: {
    fills: readonly { x: number; y: number; width: number; height: number; color: string; radius?: number }[];
    bodyX: number;
    bodyWidth: number;
    titleColor: string;
    bodyColor: string;
  };
  body: LaidParagraph | null;
  /** Mixed supported text and bounded source cards, positioned within the body. */
  bodyFlow: { items: PositionedFrameFlowItem[]; extent: number } | null;
  titleXOffset: number;
  titleTop: number;
  titleAscent: number;
  titleDepth: number;
  titleBackgroundHeight: number;
  bodyBackgroundTop: number;
  bodyParagraphTop: number;
  bodyBackgroundHeight: number;
  backgroundTop: number;
  backgroundBottom: number;
  naturalHeight: number;
  flowBoxHeight: number;
  endingDepth: number;
};

export type PreparedTitlePage = {
  node: BeamerTitlePageBodyNode;
  plan: BeamerTitlePageTemplatePlan;
  width: number;
  text: readonly {
    paragraph: LaidParagraph;
    x: number;
    top: number;
    colorRole: string;
    fillWeight: number;
  }[];
  boxes: readonly {
    bounds: BeamerRect;
    colorRole: string;
    rounded: boolean;
  }[];
  naturalHeight: number;
  leadingFillWeight: number;
  trailingFillWeight: number;
};

export type PreparedColumns = {
  baselineSkip?: number;
  kind: "columns";
  visibility: BeamerOverlayVisibility;
  node: BeamerColumnsBodyNode;
  columns: PreparedColumnContent[];
  box: Pick<ColumnVerticalBox, "height" | "depth">;
};

export type PreparedColumnFlowItem =
  | (PreparedColumns & { height: number; leadingSkipPt?: number })
  | PreparedUnsupportedFlowItem
  | {
      kind: "paragraph";
      visibility: BeamerOverlayVisibility;
      paragraph: LaidParagraph;
      leadingSkipPt?: number;
      startsWithVerticalEnvironment?: boolean;
      replacesColumnHeadSkip?: boolean;
      advanceHeight: number;
      trailingSkipPt: number;
    }
  | {
      kind: "vertical-space";
      visibility: BeamerOverlayVisibility;
      node: Extract<BeamerFrameBodyNode, { kind: "vertical-space" }>;
      height: number;
      relativeUnitPt?: number;
    }
  | {
      kind: "tikzpicture";
      visibility: BeamerOverlayVisibility;
      id: string;
      sourceSpan: Span;
      horizontalAlignment: "left" | "center" | "right";
      width: number;
      height: number;
      model: BeamerEmbeddedTikzLayout["model"];
      coveredModel?: BeamerEmbeddedTikzLayout["model"];
      viewBox: BeamerEmbeddedTikzLayout["viewBox"];
      /** Painted statements under an overlay rule, with their bounds in the picture's SVG coordinates. */
      ruledShapes?: readonly { sourceSpan: Span; bounds: { x: number; y: number; width: number; height: number } }[];
      documentLengths?: BeamerEmbeddedTikzLayout["documentLengths"];
    }
  | {
      kind: "block";
      visibility: BeamerOverlayVisibility;
      block: PreparedBlock;
      height: number;
      leadingSkipPt?: number;
    };

export type PreparedColumnContent = {
  column: BeamerColumnBodyNode;
  width: number;
  flow: PreparedColumnFlowItem[];
  naturalHeight: number;
  box: ColumnVerticalBox;
};

export type PreparedFrameFlowItem =
  | PreparedUnsupportedFlowItem
  | { kind: "contents"; visibility: BeamerOverlayVisibility; contents: PreparedContents }
  | {
      kind: "title-page";
      visibility: BeamerOverlayVisibility;
      titlePage: PreparedTitlePage;
    }
  | {
      kind: "vertical-space";
      visibility: BeamerOverlayVisibility;
      node: Extract<BeamerFrameBodyNode, { kind: "vertical-space" }>;
      height: number;
      relativeUnitPt?: number;
    }
  | {
      kind: "paragraph";
      visibility: BeamerOverlayVisibility;
      node: BeamerParagraphBodyNode;
      paragraph: LaidParagraph;
      naturalHeight: number;
      boxHeight: number;
      startingBaselineSkip: number;
      leadingAdjustment: number;
      /** How much of `leadingAdjustment` (a frame-leading trivlist topsep) shrinks in an overfull frame. */
      leadingShrinkPt?: number;
      endingDepth: number;
      trailingListGlue: {
        naturalPt: number;
        shrinkPt: number;
      };
      /**
       * TeX vertical glue preserves `\prevdepth`. When a paragraph-owned
       * `\vspace` is followed by a columns hbox, retain the depth of the box
       * immediately preceding that glue rather than the enclosing vlist's
       * zero depth.
       */
      trailingVerticalSpacePreviousDepth: number | null;
      /**
       * The paragraph's `fill` glue is already set to the frame's fill unit
       * inside its own VList (it had glue between its lines), so the frame
       * flow adds none for it.
       */
      fillSet?: boolean;
    }
  | PreparedColumns
  | {
      kind: "block";
      visibility: BeamerOverlayVisibility;
      node: BeamerBlockBodyNode | BeamerTheoremBodyNode;
      block: PreparedBlock;
      naturalHeight: number;
      boxHeight: number;
      endingDepth: number;
      /** The \baselineskip in force where the block starts (a size declaration before it). */
      baselineSkip?: number;
    }
  | {
      kind: "tikzpicture";
      visibility: BeamerOverlayVisibility;
      node: Extract<BeamerFrameBodyNode, { kind: "tikzpicture" }>;
      tikz: Extract<PreparedColumnFlowItem, { kind: "tikzpicture" }>;
      naturalHeight: number;
      boxHeight: number;
      contentInsetTop: number;
      endingDepth: number;
      surroundingGlue: {
        top: {
          naturalPt: number;
          shrinkPt: number;
        };
        bottom: {
          naturalPt: number;
          shrinkPt: number;
        };
      };
    };

export type PositionedFrameFlowItem = {
  item: PreparedFrameFlowItem;
  contentTop: number;
  referenceY: number;
  visualTop: number;
  visualBottom: number;
};

export type PreparedContents = {
  node: BeamerContentsBodyNode;
  rows: { paragraph: LaidParagraph; x: number; top: number; fillWeight: number; colorRole: string;
    marker?: { bounds: BeamerRect; markup: string }; number?: { paragraph: LaidParagraph; x: number; top: number } }[];
  naturalHeight: number;
  fillWeight: number;
};

/**
 * TeX vertical boxes are positioned by a reference line, not their visual
 * top. Content may protrude above that line (notably Beamer's `[T]` columns),
 * so keep the box dimensions and the content/reference relationship separate.
 */
export type ColumnVerticalBox = {
  height: number;
  depth: number;
  referenceFromContentTop: number;
};
