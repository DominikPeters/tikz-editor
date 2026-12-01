import type { ParagraphLayoutReport } from "./knuth-plass/index.js";
import type { TexMathFontPackages } from "./tex/math/package-fonts.js";
import { preloadEnglishHyphenator } from "./knuth-plass/paragraph/hyphenate.js";
import {
  computerModernTexMetricProvider,
  createTexDerivedInlineMathBoxProvider,
  getSimpleTexFallbackReason,
  layoutSimpleTexParagraph,
  luaLatexDefaultTextFontProfile,
  projectSimpleTexSourceByPolicy,
  renderTexParagraphSvgBody,
  renderTexVListSvgMetadata,
  simpleTexSourceHasLineBreak,
} from "./tex/index.js";
import type {
  ResolvedTexFont,
  SimpleTexFontState,
  TexMathFontProfile,
  TexTextFontProfile,
} from "./tex/index.js";
import {
  texLength,
  texLineX,
  type TexLength,
  type TexVListY,
} from "./tex/coordinates.js";
import { collectTexGraphicsPlacements } from "./tex/vlist/graphics-placements.js";
import {
  remapParagraphLayoutReportSourceMap,
  remapTexVListLayoutSourceMap,
} from "./tex/source-map-report.js";
import type { TexVListLayout } from "./tex/vlist/index.js";
import type { DocumentGraphicsResolver } from "../graphics/types.js";
import type {
  NodeTextColorResolver,
  NodeTextEngine,
  NodeTextFontRequest,
  NodeTextFontFamily,
  NodeTextMeasureRequest,
  NodeTextParagraphAlignment,
  NodeTextRenderPayload,
  NodeTextRenderScope,
  NodeTextValidationIssue,
} from "./types.js";
import {
  createIdentityMappedText,
  mapTransformedTextWithFallback,
  translateTextSourceMap,
  type TextSourceMap,
} from "./source-map.js";
import {
  createTextLayoutContext,
  setActiveTextLayoutContext,
  type TextLayoutContext,
} from "./layout-context.js";
import { TexWeightedLruCache } from "./tex/cache.js";
import { preloadTexGlyphOutlines, texGlyphOutlineGeneration } from "./tex/fonts/glyph-outlines.js";
import { estimateVListLayoutBytes } from "./layout-cache-size.js";

export { renderTexVListSvgMetadata };

type CachedRenderEntry = {
  readonly cacheKey: string;
  /** Rendered glyphs are blank for fonts whose outlines had not loaded yet. */
  readonly outlineGeneration: number;
  readonly layoutCacheKey: string;
  readonly sourceMap?: TextSourceMap;
  readonly layout: CachedTextLayout;
  readonly canRenderLocalSource: boolean;
  readonly paragraphId: string;
  readonly retainedBytes: number;
};

/** Geometry and SVG use paragraph-local coordinates and outlive source bindings. */
type CachedTextLayout = {
  readonly payload: NodeTextRenderPayload;
  readonly baseWidthPt: number;
  readonly baseHeightPt: number;
  readonly baseLineYPt: number;
  readonly midLineYPt: number;
  readonly paragraphId: string;
  readonly renderSourceText: string;
  readonly report: ParagraphLayoutReport<"layout">;
  readonly vlistLayout: TexVListLayout<"layout">;
  readonly lineHeightPt: TexLength;
  readonly requestedAlignment: NodeTextParagraphAlignment | null;
  readonly retainedBytes: number;
};

type TextFontOptions = {
  readonly fontStyle: "normal" | "italic";
  readonly fontWeight: "normal" | "bold";
  readonly fontFamily: NodeTextFontFamily;
};

type TexSharedLayout = {
  readonly report: ParagraphLayoutReport<"layout">;
  readonly vlistLayout: TexVListLayout<"layout">;
  readonly contentWidthPt: TexLength;
  readonly renderFont: ResolvedTexFont;
  readonly isSingleNaturalLine: boolean;
  readonly retainedBytes: number;
};

const TEX_TEXT_BASE_FONT_SIZE = 10;
const TEX_NATURAL_TEXT_LAYOUT_WIDTH_PT = 16384;
const SINGLE_LINE_WIDTH_EPSILON_PT = 1e-4;
const LATEX_NORMAL_BASELINESKIP_EM = 1.2;
const LATEX_NORMAL_STRUT_HEIGHT_EM = 0.85;
const RENDER_CACHE_LIMIT = 2048;
const TEX_LAYOUT_CACHE_LIMIT = 512;
const VALIDATION_CACHE_LIMIT = 512;
const SOURCE_MAP_KEY_CACHE_BYTES = 4 * 1024 * 1024;
const RENDER_CACHE_BYTES = 32 * 1024 * 1024;
const TEX_LAYOUT_CACHE_BYTES = 16 * 1024 * 1024;
const VALIDATION_CACHE_BYTES = 1024 * 1024;
let sharedEnginePromise: Promise<NodeTextEngine> | null = null;
const NO_MATH_PROFILE: object = {};
const profiledEnginePromises = new WeakMap<object, WeakMap<object, Promise<NodeTextEngine>>>();
const retainedEntriesByContext = new WeakMap<TextLayoutContext, {
  readonly owner: object;
  readonly entries: ReadonlyMap<string, CachedRenderEntry>;
}>();

export type TexNodeTextEngineOptions = {
  readonly namedFontSizes?: Parameters<typeof layoutSimpleTexParagraph>[1]["namedFontSizes"];
  /**
   * Document-class math substitutions used inside node text. For example,
   * Beamer keeps Computer Modern symbols but maps literal Latin math letters
   * to the sans text family.
   */
  readonly mathFontProfile?: TexMathFontProfile;
  /**
   * The text fonts of the document the engine's pictures are in, which node
   * text inherits as TeX's does (a Beamer frame's: beamerTikzTextFonts).
   * Node text's own family (`\rmfamily`, `\sffamily`, `\ttfamily`) is
   * resolved through it; a TikZ picture's font always names its family
   * there. A request's `documentFonts` (a TikZ document's preamble) take
   * precedence; without either, Latin Modern.
   */
  readonly textFontProfile?: TexTextFontProfile;
};

export async function createTexNodeTextEngine(
  options: TexNodeTextEngineOptions = {}
): Promise<NodeTextEngine> {
  // A class-size table is part of the layout context, including when the
  // math font profile happens to be shared with another document.
  if (options.namedFontSizes) return initializeEngine(options);
  if (!options.mathFontProfile && !options.textFontProfile) {
    sharedEnginePromise ??= initializeEngine(options);
    return sharedEnginePromise;
  }
  // Engines are shared per math and text profile (each profile object is a document's, cached by its creator).
  const textKey: object = options.textFontProfile ?? luaLatexDefaultTextFontProfile;
  let byText = profiledEnginePromises.get(options.mathFontProfile ?? NO_MATH_PROFILE);
  if (!byText) {
    byText = new WeakMap();
    profiledEnginePromises.set(options.mathFontProfile ?? NO_MATH_PROFILE, byText);
  }
  let promise = byText.get(textKey);
  if (!promise) {
    promise = initializeEngine(options);
    byText.set(textKey, promise);
  }
  return promise;
}

async function initializeEngine(
  options: TexNodeTextEngineOptions
): Promise<NodeTextEngine> {
  await Promise.all([preloadEnglishHyphenator(), preloadTexGlyphOutlines()]);

  const entriesByParagraph = new Map<string, CachedRenderEntry>();
  const renderCache = new TexWeightedLruCache<string, CachedRenderEntry>(RENDER_CACHE_LIMIT, RENDER_CACHE_BYTES, {
    retainOversizedEntry: true,
    version: texGlyphOutlineGeneration,
    onEvict: (_key, entry) => { if (entriesByParagraph.get(entry.paragraphId) === entry) entriesByParagraph.delete(entry.paragraphId); },
  });
  const layoutCache = new TexWeightedLruCache<string, TexSharedLayout>(TEX_LAYOUT_CACHE_LIMIT, TEX_LAYOUT_CACHE_BYTES, { version: texGlyphOutlineGeneration });
  const validationCache = new TexWeightedLruCache<string, NodeTextValidationIssue | null>(VALIDATION_CACHE_LIMIT, VALIDATION_CACHE_BYTES);
  // Reports are owned by live render entries rather than a separately evicted
  // registry. Dropping a render entry drops its metadata in the same operation.
  const layoutContext = createTextLayoutContext({
    getParagraphReport: (paragraphId) => { const entry = entriesByParagraph.get(paragraphId); return entry ? resolveTextReports(entry).report : null; },
    getParagraphReports: () => [...entriesByParagraph.values()].map((entry) => resolveTextReports(entry).report),
    getVListLayouts: () => [...entriesByParagraph.values()].map((entry) => ({ paragraphId: entry.paragraphId, layout: resolveTextReports(entry).vlistLayout })),
    getVListLayout: (paragraphId) => { const entry = entriesByParagraph.get(paragraphId); return entry ? resolveTextReports(entry).vlistLayout : null; },
  });
  const owner = {};
  let activeScope: { readonly context: TextLayoutContext; readonly entries: Map<string, CachedRenderEntry>; readonly byParagraph: Map<string, CachedRenderEntry>; readonly previous: ReadonlyMap<string, CachedRenderEntry> | null } | null = null;
  const sourceMapKeys = new TexWeightedLruCache<string, string>(RENDER_CACHE_LIMIT, SOURCE_MAP_KEY_CACHE_BYTES);
  let sourceMapSequence = 0n;
  let paragraphSequence = 0n;
  // Reports share an engine-local registry. IDs must be collision-free there;
  // hashes of source maps or layout keys cannot provide that guarantee.
  const nextParagraphId = () => `tex:${++paragraphSequence}`;

  function bindingKey(layoutCacheKey: string, sourceMap: TextSourceMap | undefined): string {
    let sourceMapKey: string | null = null;
    if (sourceMap) {
      const serialized = JSON.stringify([
        sourceMap.inputText.length,
        sourceMap.charOrigins,
        sourceMap.boundaryOrigins,
      ]);
      sourceMapKey = sourceMapKeys.get(serialized) ?? null;
      if (sourceMapKey === null) {
        if (serialized.length * 2 + 64 <= SOURCE_MAP_KEY_CACHE_BYTES) {
          // Exact string equality interns maps; tokens are never recycled.
          // Evicting an interned map can cause a miss, never a false hit.
          sourceMapKey = (++sourceMapSequence).toString(36);
          sourceMapKeys.set(serialized, sourceMapKey, serialized.length * 2 + 64);
        } else {
          // Very large maps retain exact lookup without another cache copy.
          sourceMapKey = serialized;
        }
      }
    }
    return sourceMapKey === null
      ? layoutCacheKey
      : `${layoutCacheKey}|sm:${sourceMapKey}`;

  }
  function findEntry(cacheKey: string, scope = activeScope): CachedRenderEntry | undefined {
    return current(scope?.entries.get(cacheKey)) ?? current(scope?.previous?.get(cacheKey)) ?? renderCache.get(cacheKey);
  }
  function retainEntry(entry: CachedRenderEntry): void {
    activeScope?.entries.set(entry.cacheKey, entry);
    activeScope?.byParagraph.set(entry.paragraphId, entry);
  }
  function metrics(entry: CachedRenderEntry) {
    const layout = entry.layout;
    return { cacheKey: entry.cacheKey, renderKey: entry.canRenderLocalSource ? layout.payload.cacheKey : entry.cacheKey,
      width: layout.baseWidthPt, height: layout.baseHeightPt, baselineY: layout.baseLineYPt,
      midLineY: layout.midLineYPt, paragraphId: entry.paragraphId, renderSourceText: layout.renderSourceText,
      graphicsPlacements: layout.vlistLayout.graphicsPlacements.length
        ? resolveTextReports(entry).vlistLayout.graphicsPlacements : layout.vlistLayout.graphicsPlacements };
  }

  const engine: NodeTextEngine = {
    layoutContext,
    createRenderScope(previousContext): NodeTextRenderScope {
      const previous = previousContext ? retainedEntriesByContext.get(previousContext) : undefined;
      const scopeEntries = new Map<string, CachedRenderEntry>();
      const byParagraph = new Map<string, CachedRenderEntry>();
      const ownedEntries = () => byParagraph.values();
      const context = createTextLayoutContext({
        getParagraphReport: (paragraphId) => { const entry = byParagraph.get(paragraphId); return entry ? resolveTextReports(entry).report : null; },
        getParagraphReports: () => [...ownedEntries()].map((entry) => resolveTextReports(entry).report),
        getVListLayouts: () => [...ownedEntries()].map((entry) => ({ paragraphId: entry.paragraphId, layout: resolveTextReports(entry).vlistLayout })),
        getVListLayout: (paragraphId) => { const entry = byParagraph.get(paragraphId); return entry ? resolveTextReports(entry).vlistLayout : null; },
      });
      const scope = { context, entries: scopeEntries, byParagraph, previous: previous?.owner === owner ? previous.entries : null };
      retainedEntriesByContext.set(context, { owner, entries: scopeEntries });
      return {
        layoutContext: context,
        run(operation) {
          const parent = activeScope;
          activeScope = scope;
          try { return operation(); } finally { activeScope = parent; }
        },
        retain(cacheKeys) {
          const retained = new Map<string, CachedRenderEntry>();
          for (const key of cacheKeys) {
            const entry = findEntry(key, scope);
            if (entry) retained.set(key, entry);
          }
          scopeEntries.clear();
          byParagraph.clear();
          for (const [key, entry] of retained) {
            scopeEntries.set(key, entry);
            byParagraph.set(entry.paragraphId, entry);
          }
          scope.previous = null;
        },
      };
    },
    validate(text: string): NodeTextValidationIssue | null {
      const cached = validationCache.get(text);
      if (cached !== undefined) return cached;
      const prepared = normalizeTexTextInput(text);
      if (prepared.text.trim().length === 0) {
        validationCache.set(text, null, text.length * 2 + 64);
        return null;
      }
      const fallbackReason = getSimpleTexFallbackReason(
        prepared.text,
        TEX_NATURAL_TEXT_LAYOUT_WIDTH_PT
      );
      const issue = fallbackReason
        ? {
          code: "unsupported-node-tex",
          message: fallbackReason,
        }
        : null;
      validationCache.set(text, issue, text.length * 2 + (issue?.message.length ?? 0) * 2 + 128);
      return issue;
    },

    fontDimensions(request: NodeTextFontRequest) {
      const documentProfile = request.documentFonts?.textFontProfile ?? options.textFontProfile;
      if (documentProfile === undefined) return null;
      const profile = texTextFontProfileForNodeFont(request, documentProfile,
        request.documentFonts?.textFontProfile !== undefined ? request.documentFonts.serifFamily ?? "roman" : "roman");
      const size = Number.isFinite(request.fontSizePt) && request.fontSizePt > 0 ? request.fontSizePt : TEX_TEXT_BASE_FONT_SIZE;
      const font = profile.resolveTextFont(profile.defaultFontState, texLength(size), computerModernTexMetricProvider);
      // TeX holds font dimensions in scaled points.
      const sp = (value: number) => Math.round(value * Number(font.atPt) * 65_536) / 65_536;
      return { quadPt: sp(font.data.fontdimen.quad), xHeightPt: sp(font.data.fontdimen.xheight) };
    },

    measure(request: NodeTextMeasureRequest) {
      setActiveTextLayoutContext(activeScope?.context ?? layoutContext);
      const prepared = normalizeTexTextInput(request.text, {
        fontStyle: request.fontStyle,
        fontWeight: request.fontWeight,
        fontFamily: request.fontFamily,
      }, request.sourceMap);
      if (prepared.text.trim().length === 0) {
        return null;
      }

      const fontSizePt =
        Number.isFinite(request.fontSizePt) && request.fontSizePt > 0
          ? request.fontSizePt
          : TEX_TEXT_BASE_FONT_SIZE;
      const baselineSkipPt = request.baselineSkipPt !== undefined && Number.isFinite(request.baselineSkipPt) && request.baselineSkipPt > 0
        ? request.baselineSkipPt
        : null;
      const layoutInput = request.textWidthPt == null
        ? normalizeRestrictedHorizontalModeInput(prepared)
        : prepared;
      const alignment = resolveParagraphAlignment(
        request.textWidthPt,
        request.alignment
      );
      const layoutCacheKey = measurementKey(
        layoutInput.text,
        request.textWidthPt,
        layoutInput.font,
        fontSizePt,
        baselineSkipPt,
        alignment,
        request.graphicsResolver?.cacheKey ?? null,
        request.colorResolver?.cacheKey ?? null,
        request.documentFonts?.key ?? null
      );
      const cacheKey = bindingKey(layoutCacheKey, layoutInput.sourceMap);

      let entry = findEntry(cacheKey) ?? null;
      if (!entry) {
        entry = buildTexTextCacheEntry({
          cacheKey,
          layoutCacheKey,
          layoutCache,
          sourceText: layoutInput.text,
          textWidthPt: request.textWidthPt,
          font: layoutInput.font,
          fontSizePt,
          ...(baselineSkipPt !== null ? { baselineSkipPt } : {}),
          alignment,
          requestedAlignment: request.alignment ?? null,
          ...(layoutInput.sourceMap !== undefined ? { sourceMap: layoutInput.sourceMap } : {}),
          ...(request.graphicsResolver !== undefined ? { graphicsResolver: request.graphicsResolver } : {}),
          ...(request.colorResolver !== undefined ? { colorResolver: request.colorResolver } : {}),
          ...(request.documentFonts?.mathFontPackages !== undefined ? { mathFontPackages: request.documentFonts.mathFontPackages } : {}),
          ...(options.mathFontProfile !== undefined ? { mathFontProfile: options.mathFontProfile } : {}),
          // The document's text fonts: the request's (a TikZ document's preamble), else the engine's (a Beamer frame's).
          ...(request.documentFonts?.textFontProfile !== undefined
            ? { documentTextFontProfile: request.documentFonts.textFontProfile, documentSerifFamily: request.documentFonts.serifFamily ?? "roman" }
            : options.textFontProfile !== undefined ? { documentTextFontProfile: options.textFontProfile, documentSerifFamily: "roman" as const } : {}),
          ...(options.namedFontSizes !== undefined ? { namedFontSizes: options.namedFontSizes } : {}),
          nextParagraphId,
        });
        if (!entry) {
          return null;
        }
        if (renderCache.set(cacheKey, entry, cacheKey.length * 2 + entry.retainedBytes)) {
          entriesByParagraph.set(entry.paragraphId, entry);
        }
      }
      retainEntry(entry);
      return metrics(entry);
    },

    rebaseSource(cacheKey, delta) {
      const previous = findEntry(cacheKey);
      if (!previous?.sourceMap) return null;
      // Definition locations can move independently of an invocation. Semantic
      // replay supplies a fresh binding for those cases.
      const isMacro = (origin: { kind: string }) => origin.kind === "macro-argument" || origin.kind === "macro-generated";
      if (previous.sourceMap.charOrigins.some(isMacro) || previous.sourceMap.boundaryOrigins.some((anchor) =>
        anchor.kind === "range" && (anchor.policy === "macro" || (anchor.projection && isMacro(anchor.projection))))) return null;
      const sourceMap = translateTextSourceMap(previous.sourceMap, delta);
      const nextKey = bindingKey(previous.layoutCacheKey, sourceMap);
      let entry = findEntry(nextKey);
      if (!entry) {
        entry = { ...previous, cacheKey: nextKey, sourceMap };
        if (renderCache.set(nextKey, entry, nextKey.length * 2 + entry.retainedBytes)) {
          entriesByParagraph.set(entry.paragraphId, entry);
        }
      }
      retainEntry(entry);
      return metrics(entry);
    },

    renderLayoutFromCache(cacheKey) {
      setActiveTextLayoutContext(activeScope?.context ?? layoutContext);
      const entry = findEntry(cacheKey);
      if (entry) retainEntry(entry);
      return entry ? (entry.canRenderLocalSource ? entry.layout.payload : resolveTextPayload(entry)) : null;
    },

    renderFromCache(cacheKey: string): NodeTextRenderPayload | null {
      setActiveTextLayoutContext(activeScope?.context ?? layoutContext);
      const entry = findEntry(cacheKey);
      if (!entry) return null;
      retainEntry(entry);
      return resolveTextPayload(entry);
    },
  };
  return engine;
}

function buildTexSharedLayout(params: {
  readonly layoutCacheKey: string;
  readonly layoutCache: TexWeightedLruCache<string, TexSharedLayout>;
  readonly sourceText: string;
  readonly textWidthPt: number | null;
  readonly font: TextFontOptions;
  readonly fontSizePt: number;
  readonly baselineSkipPt?: number;
  readonly alignment: NodeTextParagraphAlignment | null;
  readonly graphicsResolver?: DocumentGraphicsResolver;
  readonly colorResolver?: NodeTextColorResolver;
  readonly mathFontProfile?: TexMathFontProfile;
  readonly documentTextFontProfile?: TexTextFontProfile;
  readonly documentSerifFamily?: "roman" | "normal";
  readonly mathFontPackages?: TexMathFontPackages;
  readonly namedFontSizes?: TexNodeTextEngineOptions["namedFontSizes"];
  readonly nextParagraphId: () => string;
}): TexSharedLayout | null {
  const cached = params.layoutCache.get(params.layoutCacheKey);
  if (cached) {
    return cached;
  }

  const isNaturalWidthLayout = params.textWidthPt == null;
  let explicitLineBreaks: boolean | undefined;
  const hasExplicitLineBreaks = () =>
    explicitLineBreaks ??= hasExplicitMultilineBreaks(params.sourceText);
  const layoutWidthPt = texLength(
    params.textWidthPt ?? TEX_NATURAL_TEXT_LAYOUT_WIDTH_PT
  );
  const metricProvider = computerModernTexMetricProvider;
  const textFontProfile = texTextFontProfileForNodeFont(params.font, params.documentTextFontProfile, params.documentSerifFamily);
  const renderFont = textFontProfile.resolveTextFont(
    textFontProfile.defaultFontState,
    texLength(params.fontSizePt),
    metricProvider
  );
  const paragraphId = params.nextParagraphId();

  const baselineSkip = params.baselineSkipPt ?? texNodeBaselineSkipPt(renderFont.sizePt ?? renderFont.atPt, params.namedFontSizes);
  const runLayout = (
    width: TexLength,
    alignment: NodeTextParagraphAlignment
  ) => layoutSimpleTexParagraph(params.sourceText, {
    paragraphId,
    width,
    alignment,
    font: renderFont,
    baselineSkip,
    metricProvider,
    textFontProfile,
    tikzTextWidthNode: true,
    // TikZ applies `\spaceskip.3333em \xspaceskip.5em` (tikz.code.tex,
    // \tikz@text@action) only inside the minipage of a `text width` node.
    // A natural-width node is an \hbox (or \halign rows for `align`), whose
    // interword glue is the font's own space, extra space and spacekern.
    ...(isNaturalWidthLayout ? { spaceGlueProfile: "font-fixed" as const } : {}),
    ...(params.namedFontSizes !== undefined ? { namedFontSizes: params.namedFontSizes } : {}),
    // The natural-width sentinel is an implementation detail, not a TeX
    // document register. Keep named width registers unresolved in that mode.
    ...(isNaturalWidthLayout ? { dimensionContext: null } : {}),
    fallbackPolicy: "placeholder",
    mathBoxProvider: createTexDerivedInlineMathBoxProvider({
      baseAtPt: params.fontSizePt,
      deferInlineSvg: true,
      ...(params.mathFontProfile
        ? { fontProfile: params.mathFontProfile }
        : {}),
      ...(params.mathFontPackages ? { mathFontPackages: params.mathFontPackages } : {}),
      // \text in node math is set in the node's text font, as TeX's current font.
      textFontProfile,
    }),
    ...(params.graphicsResolver
      ? { graphicsResolver: params.graphicsResolver }
      : {}),
    ...(params.colorResolver ? { colorResolver: params.colorResolver } : {}),
  });

  let layout: ReturnType<typeof layoutSimpleTexParagraph>;
  try {
    layout = runLayout(
      layoutWidthPt,
      isNaturalWidthLayout ? "ragged-right" : params.alignment ?? "ragged-right"
    );
  } catch {
    return null;
  }
  if (
    !layout.supported &&
    params.alignment === "ragged-left" &&
    hasExplicitLineBreaks()
  ) {
    // The breaker can reject very wide ragged-left forced-line paragraphs
    // because their left skip has effectively unbounded stretch. Centering
    // finds the identical breaks; move those fixed lines to the right edge.
    try {
      const centered = runLayout(layoutWidthPt, "center");
      if (centered.supported && centered.report && centered.vlistLayout) {
        layout = {
          ...centered,
          report: {
            ...centered.report,
            alignment: "ragged-left",
            lines: centered.report.lines.map((line) => {
              const xStart = texLineX(layoutWidthPt - line.width);
              return {
                ...line,
                xStart,
                xEnd: texLineX(xStart + line.width),
              };
            }),
          },
        };
      }
    } catch {
      return null;
    }
  }
  if (!layout.supported || !layout.report || !layout.vlistLayout) {
    return null;
  }
  let baseReport = layout.report;
  let baseVListLayout = layout.vlistLayout;

  let contentWidthPt = isNaturalWidthLayout
    ? texParagraphNaturalContentWidth(baseReport)
    : layoutWidthPt;
  if (
    isNaturalWidthLayout &&
    params.alignment &&
    hasExplicitLineBreaks()
  ) {
    // A centered or right-aligned paragraph has no feasible solution at the
    // deliberately enormous discovery width. First discover the longest
    // forced line ragged-right, then lay out again at that natural width.
    contentWidthPt = texLength(contentWidthPt + SINGLE_LINE_WIDTH_EPSILON_PT);
    try {
      const alignedLayout = runLayout(contentWidthPt, params.alignment);
      if (
        alignedLayout.supported &&
        alignedLayout.report &&
        alignedLayout.vlistLayout
      ) {
        baseReport = alignedLayout.report;
        baseVListLayout = alignedLayout.vlistLayout;
      }
    } catch {
      return null;
    }
  }
  const report = isNaturalWidthLayout
    ? shrinkTexParagraphReportToWidth(
      baseReport,
      contentWidthPt,
      hasExplicitLineBreaks()
        ? "fixed-lines"
        : undefined
    )
    : baseReport;
  const vlistLayout = isNaturalWidthLayout
    ? shrinkTexVListLayoutToWidth(baseVListLayout, contentWidthPt, report)
    : baseVListLayout;
  const shared: TexSharedLayout = {
    report,
    vlistLayout,
    contentWidthPt,
    renderFont,
    isSingleNaturalLine:
      isNaturalWidthLayout && !hasExplicitLineBreaks() && report.lines.length === 1,
    // Conservative estimate of owned layout structures, excluding shared font
    // tables. Avoid a second traversal of every glyph/caret graph on cold paths.
    retainedBytes: params.sourceText.length * 256 + estimateVListLayoutBytes(vlistLayout),
  };
  params.layoutCache.set(params.layoutCacheKey, shared, params.layoutCacheKey.length * 2 + shared.retainedBytes);
  return shared;
}

function buildTexTextCacheEntry(params: {
  readonly cacheKey: string;
  readonly layoutCacheKey: string;
  readonly layoutCache: TexWeightedLruCache<string, TexSharedLayout>;
  readonly sourceText: string;
  readonly textWidthPt: number | null;
  readonly font: TextFontOptions;
  readonly fontSizePt: number;
  readonly baselineSkipPt?: number;
  readonly alignment: NodeTextParagraphAlignment | null;
  readonly requestedAlignment: NodeTextParagraphAlignment | null;
  readonly sourceMap?: TextSourceMap;
  readonly graphicsResolver?: DocumentGraphicsResolver;
  readonly colorResolver?: NodeTextColorResolver;
  readonly mathFontProfile?: TexMathFontProfile;
  readonly documentTextFontProfile?: TexTextFontProfile;
  readonly documentSerifFamily?: "roman" | "normal";
  readonly mathFontPackages?: TexMathFontPackages;
  readonly namedFontSizes?: TexNodeTextEngineOptions["namedFontSizes"];
  readonly nextParagraphId: () => string;
}): CachedRenderEntry | null {
  const shared = buildTexSharedLayout(params);
  if (!shared) {
    return null;
  }

  const { contentWidthPt, renderFont } = shared;
  const paragraphId = params.nextParagraphId();
  const report = { ...shared.report, paragraphId };
  const remappedVList = shared.vlistLayout;
  const vlistLayout = {
    ...remappedVList,
    reports: remappedVList.reports.map((candidate) =>
      "paragraphId" in candidate &&
      candidate.paragraphId === shared.report.paragraphId
        ? report
        : candidate
    ),
    graphicsPlacements: remappedVList.graphicsPlacements.map((placement) => ({
      ...placement,
      id: placement.id.replace(shared.report.paragraphId, paragraphId),
      paragraphId,
    })),
  };

  const baselineMetrics = texNormalBaselineMetrics(renderFont, params.namedFontSizes, params.baselineSkipPt);
  const lineHeightPt = baselineMetrics.baselineskip;
  const singleNaturalLine =
    shared.isSingleNaturalLine
      ? report.lines[0]
      : undefined;
  const firstLineTop = texVListPlacedLineTop(
    vlistLayout,
    report.lines[0]?.lineIndex ?? 0
  );
  const firstLineAscent = texLength(
    vlistLayout.baseline.kind === "explicit"
      ? vlistLayout.baseline.y - firstLineTop
      : baselineMetrics.strutHeight
  );
  const measuredFirstLineAscent = texLength(
    singleNaturalLine?.ascent ?? firstLineAscent
  );
  const heightPt = texLength(
    singleNaturalLine
      ? Math.max(0, singleNaturalLine.ascent + singleNaturalLine.descent)
      : Math.max(
        lineHeightPt,
        vlistLayout.metrics.height + vlistLayout.metrics.depth
      )
  );
  const body = renderTexParagraphSvgBody(report, {
    lineHeightPt,
    vlistLayout,
    metricProvider: computerModernTexMetricProvider,
    alignment: params.requestedAlignment,
  });

  const layout: CachedTextLayout = {
    payload: {
      cacheKey: params.cacheKey,
      sourceCoordinateSpace: "layout",
      viewBox: {
        x: 0,
        y: 0,
        width: contentWidthPt,
        height: heightPt,
      },
      body,
      graphicsPlacements: vlistLayout.graphicsPlacements,
    },
    baseWidthPt: contentWidthPt,
    baseHeightPt: heightPt,
    baseLineYPt: heightPt / 2 - measuredFirstLineAscent,
    midLineYPt: 0,
    paragraphId,
    renderSourceText: params.sourceText,
    report,
    vlistLayout,
    lineHeightPt,
    requestedAlignment: params.requestedAlignment,
    retainedBytes: shared.retainedBytes + body.length * 2 + params.sourceText.length * 2 + 256,
  };
  return { cacheKey: params.cacheKey, outlineGeneration: texGlyphOutlineGeneration(), layoutCacheKey: params.layoutCacheKey, ...(params.sourceMap ? { sourceMap: structuredClone(params.sourceMap) } : {}),
    layout, paragraphId, canRenderLocalSource: isDirectTextSourceMap(params.sourceMap),
    // Conservative per-binding accounting includes retained shared layout and
    // a possible resolved report; eviction never leaves an unbounded side cache.
    retainedBytes: layout.retainedBytes * 2 + (params.sourceMap ? params.sourceMap.charOrigins.length * 160 + params.sourceMap.boundaryOrigins.length * 96 : 0) };
}

function current(entry: CachedRenderEntry | undefined): CachedRenderEntry | undefined {
  return entry?.outlineGeneration === texGlyphOutlineGeneration() ? entry : undefined;
}

/** Uniform direct projection preserves DOM segment topology. Macro/generated
 * projections can split segments, so their SVG uses the resolved report. */
function isDirectTextSourceMap(map: TextSourceMap | undefined): boolean {
  if (!map) return true;
  const first = map.charOrigins[0];
  if (first?.kind !== "direct") return false;
  return map.charOrigins.every((origin, index) => origin.kind === "direct" &&
    origin.from === first.from + index && origin.to === first.from + index + 1) &&
    map.boundaryOrigins.every((anchor, index) => anchor.kind === "offset" && anchor.offset === first.from + index);
}

const projectedReports = new WeakMap<CachedRenderEntry, { report: ParagraphLayoutReport; vlistLayout: TexVListLayout }>();
const projectedPayloads = new WeakMap<CachedRenderEntry, NodeTextRenderPayload>();

/** Resolve only when an editor asks for caret/selection data in this snapshot. */
function resolveTextReports(entry: CachedRenderEntry) {
  let resolved = projectedReports.get(entry);
  if (resolved) return resolved;
  const report = remapParagraphLayoutReportSourceMap(entry.layout.report, entry.sourceMap);
  const mapped = remapTexVListLayoutSourceMap(entry.layout.vlistLayout, entry.sourceMap);
  const vlistLayout = { ...mapped, reports: mapped.reports.map(candidate =>
    "paragraphId" in candidate && candidate.paragraphId === entry.paragraphId ? report : candidate) };
  resolved = { report, vlistLayout };
  projectedReports.set(entry, resolved);
  return resolved;
}

/** Compatibility/export API: document-coordinate SVG is produced on demand. */
function resolveTextPayload(entry: CachedRenderEntry): NodeTextRenderPayload {
  if (!entry.sourceMap) return entry.layout.payload;
  let payload = projectedPayloads.get(entry);
  if (!payload) {
    const { report, vlistLayout } = resolveTextReports(entry);
    payload = { ...entry.layout.payload, cacheKey: entry.cacheKey, sourceCoordinateSpace: "document",
      body: renderTexParagraphSvgBody(report, { lineHeightPt: entry.layout.lineHeightPt, vlistLayout,
        metricProvider: computerModernTexMetricProvider, alignment: entry.layout.requestedAlignment }),
      graphicsPlacements: vlistLayout.graphicsPlacements };
    projectedPayloads.set(entry, payload);
  }
  return payload;
}

export function renderTexParagraphDebugSvgBody(params: {
  readonly text: string;
  readonly width: number;
  readonly alignment?: NodeTextParagraphAlignment | null;
}): string | null {
  const metricProvider = computerModernTexMetricProvider;
  const renderFont = luaLatexDefaultTextFontProfile.resolveTextFont(
    luaLatexDefaultTextFontProfile.defaultFontState,
    texLength(TEX_TEXT_BASE_FONT_SIZE),
    metricProvider
  );
  const layout = layoutSimpleTexParagraph(params.text, {
    paragraphId: "tex:debug-placeholder",
    width: texLength(params.width),
    alignment: params.alignment ?? "ragged-right",
    font: renderFont,
    metricProvider,
    textFontProfile: luaLatexDefaultTextFontProfile,
    tikzTextWidthNode: true,
    fallbackPolicy: "placeholder",
    mathBoxProvider: createTexDerivedInlineMathBoxProvider({
      baseAtPt: TEX_TEXT_BASE_FONT_SIZE,
    }),
  });
  if (!layout.supported || !layout.report || !layout.vlistLayout) {
    return null;
  }

  return renderTexParagraphSvgBody(layout.report, {
    lineHeightPt: texNormalBaselineMetrics(renderFont).baselineskip,
    vlistLayout: layout.vlistLayout,
    metricProvider,
    alignment: params.alignment ?? null,
  });
}

function texTextFontProfileForNodeFont(
  font: TextFontOptions,
  documentProfile?: TexTextFontProfile,
  serifFamily: "roman" | "normal" = "roman"
): TexTextFontProfile {
  const base = documentProfile ?? luaLatexDefaultTextFontProfile;
  const defaultFontState: SimpleTexFontState = {
    ...base.defaultFontState,
    // A document profile's `normal` family is its \familydefault (a Beamer
    // frame's role family); TikZ's serif is no family at all (`serifFamily`
    // says which a document sets it in), and an explicit \rmfamily is roman.
    family: font.fontFamily === "monospace" ? "typewriter" : font.fontFamily === "sans" ? "sans"
      : !documentProfile ? "normal" : font.fontFamily === "roman" ? "roman" : serifFamily,
    series: font.fontWeight === "bold" ? "bold" : "medium",
    shape: font.fontStyle === "italic" ? "italic" : "upright",
  };
  return {
    ...base,
    defaultFontState,
  };
}

function texParagraphNaturalContentWidth(
  report: ParagraphLayoutReport
): TexLength {
  let width = texLength(0);
  for (const line of report.lines) {
    const lineRight = Math.max(
      line.xEnd,
      ...line.segments.map((segment) => segment.x + segment.width)
    );
    width = texLength(
      Math.max(width, lineRight - Math.min(0, line.xStart))
    );
  }
  return texLength(Math.max(SINGLE_LINE_WIDTH_EPSILON_PT, width));
}

function shrinkTexParagraphReportToWidth(
  report: ParagraphLayoutReport<"layout">,
  width: TexLength,
  layoutMode?: ParagraphLayoutReport["layoutMode"]
): ParagraphLayoutReport<"layout"> {
  return {
    ...report,
    width,
    layoutMode: layoutMode ?? report.layoutMode,
    lines: report.lines.map((line) => ({
      ...line,
      targetWidth: texLength(Math.min(line.targetWidth, width)),
    })),
  };
}

function shrinkTexVListLayoutToWidth(
  layout: TexVListLayout<"layout">,
  width: TexLength,
  report: ParagraphLayoutReport<"layout">
): TexVListLayout<"layout"> {
  return {
    ...layout,
    metrics: { ...layout.metrics, width },
    graphicsPlacements: collectTexGraphicsPlacements(
      [report],
      layout.linePlacements
    ),
    reports: layout.reports.map((candidate) =>
      "paragraphId" in candidate &&
      candidate.paragraphId === report.paragraphId
        ? report
        : candidate
    ),
  };
}

function texVListPlacedLineTop(
  layout: TexVListLayout,
  lineIndex: number
): TexVListY {
  const placement = layout.linePlacements.find(
    (entry) => entry.lineIndex === lineIndex
  );
  if (!placement) {
    throw new Error(`TeX vlist layout is missing line placement ${lineIndex}.`);
  }
  return placement.y;
}

function texNormalBaselineMetrics(font: ResolvedTexFont, namedFontSizes?: TexNodeTextEngineOptions["namedFontSizes"], baselineSkipPt?: number): {
  readonly baselineskip: TexLength;
  readonly strutHeight: TexLength;
} {
  // A scaled face (helvet's `scaled`) is still the font of the size asked
  // for: \fontsize set the baseline skip and strut from that size.
  const sizePt = font.sizePt ?? font.atPt;
  return {
    baselineskip: texLength(baselineSkipPt ?? texNodeBaselineSkipPt(sizePt, namedFontSizes)),
    strutHeight: texLength(sizePt * LATEX_NORMAL_STRUT_HEIGHT_EM),
  };
}

// size10.clo's \baselineskip for each of its sizes (\tiny to \Huge).
const LATEX_10PT_BASELINE_SKIPS: readonly (readonly [number, number])[] = [
  [5, 6], [7, 8], [8, 9.5], [9, 11], [10, 12], [12, 14], [14.4, 18], [17.28, 22], [20.74, 25], [24.88, 30],
];

/**
 * Node text is typeset with the \baselineskip of the size it is set in:
 * a `text width` node's minipage and an `align` node's lines keep the one
 * the class's size command installed (13.6pt for Beamer's 11pt \normalsize,
 * 11pt for article's \small). The document's size table when it has one,
 * else the standard 10pt class's; a size outside the table gets 1.2em.
 */
function texNodeBaselineSkipPt(sizePt: number, namedFontSizes?: TexNodeTextEngineOptions["namedFontSizes"]): number {
  const table = namedFontSizes ? Object.values(namedFontSizes).map(entry => [entry.sizePt, entry.baselineSkipPt] as const) : LATEX_10PT_BASELINE_SKIPS;
  return table.find(([size]) => Math.abs(size - sizePt) < 1e-3)?.[1] ?? sizePt * LATEX_NORMAL_BASELINESKIP_EM;
}

function resolveParagraphAlignment(
  textWidthPt: number | null,
  alignment: NodeTextParagraphAlignment | undefined
): NodeTextParagraphAlignment | null {
  if (textWidthPt == null) {
    return alignment ?? null;
  }
  return alignment ?? "ragged-right";
}

function normalizeTexTextInput(
  text: string,
  font: TextFontOptions = {
    fontStyle: "normal",
    fontWeight: "normal",
    fontFamily: "serif",
  },
  sourceMap?: TextSourceMap
): {
  readonly text: string;
  readonly font: TextFontOptions;
  readonly sourceMap?: TextSourceMap;
} {
  return {
    text,
    font: { ...font },
    ...(sourceMap ? { sourceMap: sourceMap } : {}),
  };
}

/**
 * A TikZ node without `text width` is collected in the hbox opened by
 * `\tikz@do@fig` (tikz.code.tex). That is restricted horizontal mode:
 * `\par` has no vertical effect, and the whitespace following its control
 * word is already consumed by TeX's scanner.
 */
function normalizeRestrictedHorizontalModeInput(
  input: ReturnType<typeof normalizeTexTextInput>
): ReturnType<typeof normalizeTexTextInput> {
  // Only a source-backed \\par node can be removed by this policy. Avoid
  // parsing every ordinary label, including render-cache hits, to prove absence.
  if (!input.text.includes("\\par")) {
    return input;
  }
  const normalized = projectSimpleTexSourceByPolicy(input.text, {
    removeControlParagraphBreaks: true,
  });
  if (normalized === input.text) {
    return input;
  }
  const sourceMap = mapTransformedTextWithFallback(
    input.sourceMap
      ? { text: input.text, sourceMap: input.sourceMap }
      : createIdentityMappedText(input.text),
    normalized,
    "TikZ restricted horizontal mode"
  ).sourceMap;
  return {
    ...input,
    text: normalized,
    sourceMap,
  };
}

function hasExplicitMultilineBreaks(text: string): boolean {
  return simpleTexSourceHasLineBreak(text);
}

function measurementKey(
  text: string,
  textWidthPt: number | null,
  font: TextFontOptions,
  fontSizePt: number,
  baselineSkipPt: number | null,
  alignment: NodeTextParagraphAlignment | null,
  graphicsResolverCacheKey: string | null,
  colorResolverCacheKey: string | null,
  documentFontsKey: string | null
): string {
  return JSON.stringify({
    text,
    textWidthPt: textWidthPt == null ? null : String(textWidthPt),
    fontSizePt,
    ...(baselineSkipPt !== null ? { baselineSkipPt } : {}),
    alignment,
    graphicsResolverCacheKey,
    colorResolverCacheKey,
    ...(documentFontsKey !== null ? { documentFonts: documentFontsKey } : {}),
    fontStyle: font.fontStyle,
    fontWeight: font.fontWeight,
    fontFamily: font.fontFamily,
  });
}
