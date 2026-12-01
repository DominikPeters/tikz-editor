import type { TextSourceMap } from "./source-map.js";
import type { TexMathFontPackages } from "./tex/math/package-fonts.js";
import type { TexTextFontProfile } from "./tex/fonts/text-profile.js";
import type { DocumentGraphicsResolver } from "../graphics/types.js";
import type { TexGraphicsPlacement } from "./tex/vlist/types.js";
import type { TextLayoutContext } from "./layout-context.js";

export type NodeTextFontStyle = "normal" | "italic";
export type NodeTextFontWeight = "normal" | "bold";
/** "serif" is no family (\familydefault's in a document), "roman" an explicit \rmfamily (\rmdefault's). */
export type NodeTextFontFamily = "serif" | "roman" | "sans" | "monospace";
export type NodeTextParagraphAlignment = "ragged-right" | "ragged-left" | "center" | "justified";

export type NodeTextValidationIssue = {
  code?: string;
  message: string;
};

export type NodeTextFontRequest = Pick<NodeTextMeasureRequest, "fontStyle" | "fontWeight" | "fontFamily" | "fontSizePt" | "documentFonts">;

export type NodeTextMeasureRequest = {
  text: string;
  textWidthPt: number | null;
  alignment?: NodeTextParagraphAlignment;
  fontStyle: NodeTextFontStyle;
  fontWeight: NodeTextFontWeight;
  fontFamily: NodeTextFontFamily;
  fontSizePt: number;
  /** The \baselineskip an explicit `\fontsize{size}{skip}` installed; the size's own otherwise. */
  baselineSkipPt?: number;
  sourceMap?: TextSourceMap;
  graphicsResolver?: DocumentGraphicsResolver;
  colorResolver?: NodeTextColorResolver;
  /** The fonts the document's preamble selects for node text and math (a TikZ document's; tikz-document-fonts.ts). */
  documentFonts?: NodeTextDocumentFonts;
};

/**
 * What a document's preamble changes in the fonts node text is set in: its
 * text font packages and encoding (as a text font profile) and what its
 * symbol-font packages change in math alphabets. One object per distinct
 * selection, so `key` identifies it in layout caches.
 */
export interface NodeTextDocumentFonts {
  readonly key: string;
  /** The text fonts, which node text inherits; the engine's own without it. */
  readonly textFontProfile?: TexTextFontProfile;
  /**
   * The family of a node whose font names none or \rmfamily (TikZ's serif)
   * under `textFontProfile`: the document's \familydefault ("normal").
   */
  readonly serifFamily?: "roman" | "normal";
  /** What the symbol-font packages change in math (bbold's \mathbb, dsfont's sans option). */
  readonly mathFontPackages?: TexMathFontPackages;
}

/** Resolves document-local xcolor names without rewriting the TeX source. */
export type NodeTextColorResolver = {
  /** Identifies all resolved colors, including document scope and revision. */
  readonly cacheKey: string;
  resolve(name: string): string | null;
};

export type NodeTextMetrics = {
  cacheKey: string;
  /** Canvas SVG identity; unchanged local layout shares it across source bindings. */
  renderKey?: string;
  width: number;
  height: number;
  baselineY: number;
  midLineY: number;
  paragraphId: string | null;
  renderSourceText: string;
  /** Native TeX graphics in the text payload's top-left coordinate system. */
  graphicsPlacements?: readonly TexGraphicsPlacement[];
};

export type NodeTextRenderPayload = {
  cacheKey: string;
  sourceCoordinateSpace?: "layout" | "document";
  viewBox: {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  body: string;
  /** Source-backed atomic graphics in payload view-box coordinates. */
  graphicsPlacements: readonly TexGraphicsPlacement[];
};

export type NodeTextLayoutKind = "single-line" | "wrapped" | "explicit-multiline" | "matrix-cell";

export type NodeTextRenderInfo =
  | {
      mode: "plain";
    }
  | {
      mode: "tex";
      cacheKey: string;
      renderKey?: string;
      paragraphId: string | null;
      renderSourceText: string;
      layoutKind: NodeTextLayoutKind;
      paragraphAlignment?: NodeTextParagraphAlignment;
      /** Native TeX graphics retained on the semantic text element. */
      graphicsPlacements?: readonly TexGraphicsPlacement[];
    };

export type NodeTextEngine = {
  /** Local owner of caret/selection reports; carry it with rendered results. */
  readonly layoutContext?: TextLayoutContext;
  /** Keep visible text alive independently of the engine's reusable cache. */
  createRenderScope?(previousContext?: TextLayoutContext | null): NodeTextRenderScope;
  validate(text: string): NodeTextValidationIssue | null;
  measure(request: NodeTextMeasureRequest): NodeTextMetrics | null;
  /**
   * The em (\fontdimen6) and ex (\fontdimen5) of the font a node's
   * lengths are given in, when the document's text fonts (a Beamer frame's,
   * a TikZ document's packages or encoding) select it; null for the default
   * fonts.
   */
  fontDimensions?(request: NodeTextFontRequest): { readonly quadPt: number; readonly xHeightPt: number } | null;
  /** Reuse layout after an unchanged text fragment moves within the source. */
  rebaseSource?(cacheKey: string, delta: number): NodeTextMetrics | null;
  /** Canvas payload: local coordinates where projection preserves segment topology,
   * otherwise document coordinates. Caret reports resolve through the layout context. */
  renderLayoutFromCache?(cacheKey: string): NodeTextRenderPayload | null;
  renderFromCache(cacheKey: string): NodeTextRenderPayload | null;
  /**
   * Resolve pending async renders and return the cache keys that became available
   * during this flush. Returns an empty list when nothing changed.
   */
  flushPending?(): Promise<readonly string[]>;
};

export interface NodeTextRenderScope {
  readonly layoutContext: TextLayoutContext;
  /** Synchronous capture; engine identity stays stable for incremental checkpoints. */
  run<T>(operation: () => T): T;
  retain(cacheKeys: readonly string[]): void;
}
