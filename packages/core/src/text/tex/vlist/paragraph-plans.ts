import { texVBoxLayoutForScopeRole } from "./scope-roles.js";
import { texFontSizePt } from "../fonts/units.js";
import { texListItemLayoutForParagraph } from "./list-labels.js";
import type { KnuthPlassLayoutMode } from "../../knuth-plass/index.js";
import type { ResolvedTexFont, TexMetricProvider } from "../fonts/types.js";
import { defaultTexTextFontProfile } from "../fonts/text-profile.js";
import { simpleTexInlineNodesToLayoutItems } from "../layout-inline-items.js";
import type {
  TexLayoutInlineItem,
  TexLayoutLabel,
} from "../layout-inline-items.js";
import type { TexLayoutIrOptions } from "../layout-options.js";
import type { TexDimensionContext } from "../dimensions.js";
import {
  texHBoxX,
  texLength,
  texVListX,
  type TexLength,
} from "../coordinates.js";
import {
  TexParagraphLayoutState,
} from "../layout-state.js";
import type {
  TexParagraphBreakScopePolicy,
  TexParagraphRightskipStretchMode,
} from "../paragraph-break.js";
import {
  simpleTexFontStateAfterNodes,
  simpleTexFontStateForDeclaration,
  splitSimpleTexParagraphSegments,
  type SimpleTexParagraphSegment,
  type SimpleTexFontState,
  type SimpleTexInlineNode,
  type TexAlignmentProfile,
  type TexParagraphAlignment,
  type TexSpaceGlueProfile,
} from "../ir.js";
import { attachTexHBoxesBeforeVListParagraphs } from "./attachments.js";
import type {
  TexHBoxBeforeParagraphAttachment,
  TexVListPathRemap,
} from "./attachments.js";
import {
  texListItemParagraphAttachments,
} from "./list-attachments.js";
import {
  texParagraphScopeContext,
} from "./paragraph-scope.js";
import { texVListPathKey } from "./paths.js";
import {
  texVListParagraphEntries,
} from "./traversal.js";
import type {
  TexParagraphItem,
  TexVListDocument,
  TexVBoxItem,
} from "./types.js";

export interface TexLayoutParagraphPreparation {
  readonly vlist: TexVListDocument;
  readonly layoutMode: KnuthPlassLayoutMode;
  readonly paragraphPlans: readonly TexLayoutParagraphPlan[];
}

export interface TexLayoutParagraphPlan {
  readonly inheritedFontState?: Partial<SimpleTexFontState>;
  readonly fontSizePt?: TexLength;
  readonly blockIndex: number;
  readonly vlistPath: readonly number[];
  readonly segmentIndex: number;
  readonly segment: SimpleTexParagraphSegment;
  readonly alignment: TexParagraphAlignment;
  readonly alignmentProfile?: TexAlignmentProfile;
  readonly inheritedAlignment: TexParagraphAlignment;
  readonly inheritedAlignmentProfile?: TexAlignmentProfile;
  readonly spaceGlueProfile: TexSpaceGlueProfile;
  readonly inlinePrefixItems: readonly TexLayoutInlineItem[];
  readonly preserveTrailingInterwordSpace?: boolean;
  readonly breakContext: TexLayoutParagraphBreakContext;
  readonly dimensionContext?: TexDimensionContext;
  readonly overfullSingleLineFallback?: boolean;
  readonly lineLabel?: TexLayoutParagraphLineLabel;
  /** A box at the end of the last line (TexParagraphItem.trailingBox), \textwidth wide. */
  readonly trailingBox?: { readonly sourceStart: number; readonly width: TexLength };
  /** A box's width the first line starts with (TexParagraphItem.leadingBox). */
  readonly leadingBox?: { readonly sourceStart: number; readonly width: TexLength };
}

export interface TexLayoutParagraphBreakContext {
  readonly blockIndex: number;
  readonly segmentIndex: number;
  readonly width?: TexLength;
  readonly firstLineIndentWidth?: TexLength;
  readonly forcedBreakIndentWidth?: TexLength;
  readonly scopePolicy: TexParagraphBreakScopePolicy;
}

export interface TexLayoutParagraphLineLabel {
  readonly blockIndex: number;
  readonly segmentIndex: number;
  readonly label: TexLayoutLabel;
}

export interface TexLayoutParagraphPreparationParams {
  readonly vlist: TexVListDocument;
  readonly defaultAlignment: TexParagraphAlignment;
  readonly font: ResolvedTexFont;
  readonly metricProvider: TexMetricProvider;
  readonly options: TexLayoutIrOptions;
}

export function prepareTexLayoutParagraphsFromVList(
  params: TexLayoutParagraphPreparationParams
): TexLayoutParagraphPreparation {
  const paragraphPlans: TexLayoutParagraphPlan[] = [];
  const paragraphEntries = texVListParagraphEntries(params.vlist.items);
  const paragraphItems = paragraphEntries.map((entry) => entry.item);
  const marginLabelHBoxAttachments: TexHBoxBeforeParagraphAttachment[] = [];
  const paragraphState = new TexParagraphLayoutState(
    params.defaultAlignment,
    params.options
  );
  const finalParagraphBlockIndex = finalVListParagraphBlockIndex(paragraphItems);
  // Material boxes execute paragraph declarations in their own TeX group.
  // Their centering/raggedness must not leak to surrounding frame prose.
  const materialParagraphStates = new Map<TexVBoxItem, TexParagraphLayoutState>();
  let layoutMode: KnuthPlassLayoutMode = "wrap";

  for (const entry of paragraphEntries) {
    const paragraph = entry.item.paragraph;
    const textFontProfile = params.options.textFontProfile ?? defaultTexTextFontProfile;
    const inheritedFontState = (paragraph.inheritedFontDeclarations ?? []).reduce(simpleTexFontStateForDeclaration,
      { ...textFontProfile.defaultFontState, ...paragraph.inheritedFontState });
    const paragraphFont = paragraph.inheritedFontState || paragraph.inheritedFontDeclarations
      ? textFontProfile.resolveTextFont(inheritedFontState, paragraph.fontSizePt ?? texFontSizePt(params.font), params.metricProvider)
      : paragraph.fontSizePt != null ? { ...params.font, atPt: paragraph.fontSizePt } : params.font;
    const scopeContext = texParagraphScopeContext(entry.ancestors);
    const suppressAncestorBreakMargins =
      paragraph.ignoreAncestorBreakMargins === true ||
      paragraph.useScopedLineWidth === true;
    const scopedLineWidth = texParagraphScopedLineWidth(
      scopeContext,
      params.options.width,
      paragraph.useScopedLineWidth === true
    );
    const scopedBreakWidth = paragraph.useScopedLineWidth === true
      ? scopedLineWidth
      : scopeContext.layout.scopedWidth;
    const breakScopeContext = suppressAncestorBreakMargins
      ? texParagraphScopeContextWithoutBreakMargins(scopeContext)
      : scopedBreakWidth !== undefined && scopeContext.layout.scopedWidth !== undefined
        ? texParagraphScopeContextWithBreakMargins(
            scopeContext,
            scopeContext.layout.scopedLeftMarginWidth ?? texLength(0),
            scopeContext.layout.scopedRightMarginWidth ?? texLength(0)
          )
      : scopeContext;
    const blockIndex = paragraph.blockIndex;
    const materialAncestors = entry.ancestors.filter(ancestor => ancestor.material !== undefined);
    const materialAncestor = materialAncestors.at(-1);
    let currentParagraphState = paragraphState;
    if (materialAncestor) {
      const outerMaterialAncestor = materialAncestors.at(-2);
      const outerMaterialState = outerMaterialAncestor ? materialParagraphStates.get(outerMaterialAncestor) : undefined;
      currentParagraphState = materialParagraphStates.get(materialAncestor) ?? (outerMaterialState ?? paragraphState).forkMaterialContext();
      materialParagraphStates.set(materialAncestor, currentParagraphState);
    }
    const paragraphStateResult = currentParagraphState.resolveParagraph({
      paragraph,
      scopePolicy: scopeContext.policy,
      // A source-owned parbox/minipage is an independent TeX paragraph
      // context. TikZ's outer final-paragraph alignment reset does not apply
      // to its final line.
      finalParagraphInNode: !scopeContext.materialContextActive && blockIndex === finalParagraphBlockIndex,
    });
    const segments = splitSimpleTexParagraphSegments(
      paragraph,
      params.options,
      paragraphStateResult.alignment,
      blockIndex
    );
    if (segments.length === 0) {
      // A discarded blank/forced-break segment still owns a paragraph in the
      // vlist. Preserve its identity so the breaker can measure an empty box.
      segments.push({ text: "", nodes: [], noIndent: paragraph.noIndent,
        sourceStart: paragraph.sourceSpan.start, sourceEnd: paragraph.sourceSpan.end });
    }
    const spaceGlueProfile = paragraph.spaceGlueProfile ?? paragraphStateResult.spaceGlueProfile;
    if (segments.some((segment) => segment.forcedBreakAfter)) {
      layoutMode = "wrapped-explicit";
    }

    // A forced line break (\\) does not end the paragraph: the next line
    // starts in the font and size the previous one's declarations left.
    const paragraphFontState: SimpleTexFontState = { ...textFontProfile.defaultFontState, ...paragraph.inheritedFontState };
    let segmentFontState = paragraphFontState;
    for (const [segmentIndex, segment] of segments.entries()) {
      const carriedFontState = segmentFontState !== paragraphFontState ? segmentFontState : undefined;
      // The font the segment's leading declarations select, in which a
      // list's \listparindent (quotation, verse) is evaluated.
      const leadingDeclarations = segment.nodes.slice(0, Math.max(0, segment.nodes.findIndex(node =>
        node.kind !== "space" && node.kind !== "comment" && node.kind !== "font-declaration" && node.kind !== "style-declaration")));
      const indentFont = leadingDeclarations.some(node => node.kind === "font-declaration" || node.kind === "style-declaration")
        ? textFontProfile.resolveTextFont(simpleTexFontStateAfterNodes(leadingDeclarations, segmentFontState),
          paragraph.fontSizePt ?? texFontSizePt(params.font), params.metricProvider)
        : paragraphFont;
      segmentFontState = simpleTexFontStateAfterNodes(segment.nodes, segmentFontState);
      const materialOffset = (node: SimpleTexInlineNode): number | undefined => node.kind === "group"
        ? node.children.map(materialOffset).find(offset => offset !== undefined)
        : ["space", "comment", "style-declaration", "font-declaration"].includes(node.kind) ? undefined : node.sourceStart;
      const firstMaterialOffset = segment.nodes.map(materialOffset).find(offset => offset !== undefined);
      const siblings = entry.ancestors.at(-1)?.items ?? params.vlist.items;
      const nextMaterial = firstMaterialOffset === undefined && !segment.forcedBreakAfter
        ? siblings.slice((entry.path.at(-1) ?? -1) + 1).find(item => item.kind !== "glue" && item.kind !== "penalty") : undefined;
      // Declarations alone do not start horizontal mode. A following display
      // consumes the pending label inside its own overlay context.
      const displayConsumer = firstMaterialOffset === undefined && !segment.forcedBreakAfter &&
        (nextMaterial?.kind === "display-math" || nextMaterial?.kind === "display-alignment")
        ? nextMaterial.sourceSpan.start : undefined;
      const consumerOffset = params.options.listProfile?.groupItemBodies
        ? firstMaterialOffset ?? displayConsumer ?? segment.sourceEnd : undefined;
      const listAttachments = texListItemParagraphAttachments({
        ...(consumerOffset !== undefined ? { consumerOffset } : {}),
        blockIndex,
        segmentIndex,
        ...(!suppressAncestorBreakMargins && paragraph.listContext !== undefined ? { listContext: paragraph.listContext } : {}),
        ...(!suppressAncestorBreakMargins && scopeContext.listItemLayout !== undefined ? { listItemLayout: scopeContext.listItemLayout } : {}),
        font: scopeContext.listItemLayout?.label?.content.kind === "marker" ? params.font :
          paragraph.listContext?.labelFontSizePt !== undefined ? textFontProfile.resolveTextFont(
            inheritedFontState,
            paragraph.listContext.labelFontSizePt, params.metricProvider
          ) : paragraphFont,
        metricProvider: params.metricProvider,
        spaceGlueProfile,
        inlineNodesToItems: simpleTexInlineNodesToLayoutItems,
        ...(params.options.graphicsResolver !== undefined ? { graphicsResolver: params.options.graphicsResolver } : {}),
        ...(params.options.mathBoxProvider !== undefined ? { mathBoxProvider: params.options.mathBoxProvider } : {}),
        ...(params.options.textFontProfile !== undefined ? { textFontProfile: params.options.textFontProfile } : {}),
        paragraphOriginX: texVListX(scopeContext.layout.leftMarginWidth),
        followLineAlignment: paragraphStateResult.alignment === "center" || paragraphStateResult.alignment === "ragged-left",
      });
      const ancestorLabelMetrics: { height: TexLength; depth: TexLength }[] = [];
      if (segmentIndex === 0 && !suppressAncestorBreakMargins) for (const ancestor of paragraph.ancestorListLabels ?? []) {
        const context = { ...ancestor, ...(ancestor.labelFontSizePt !== undefined ? { fontSizePt: ancestor.labelFontSizePt } : {}) };
        const parentScope = texVBoxLayoutForScopeRole({ kind: "list", listKind: context.kind,
          depth: context.depth, labelDepth: context.labelDepth, ownLeftMarginEm: context.ownLeftMarginEm,
          totalLeftMarginEm: context.totalLeftMarginEm }, params.font, params.options.listProfile?.dimensionFontSizePt, params.options.listProfile?.labelSepEm,
          params.options.listProfile?.outerMarginsPt);
        const labelLayout = texListItemLayoutForParagraph([{ layout: parentScope }],
          { ...paragraph, listContext: context, ...(context.fontSizePt !== undefined ? { fontSizePt: context.fontSizePt } : {}) }, params.options.listProfile);
        if (!labelLayout) continue;
        const attachment = texListItemParagraphAttachments({ blockIndex, segmentIndex, listContext: context,
          ...(consumerOffset !== undefined ? { consumerOffset } : {}),
          listItemLayout: labelLayout, font: labelLayout.label?.content.kind === "marker" ? params.font :
            textFontProfile.resolveTextFont(textFontProfile.defaultFontState, context.fontSizePt ?? texFontSizePt(params.font), params.metricProvider),
          metricProvider: params.metricProvider,
          spaceGlueProfile, inlineNodesToItems: simpleTexInlineNodesToLayoutItems,
          ...(params.options.textFontProfile ? { textFontProfile: params.options.textFontProfile } : {}),
          paragraphOriginX: texVListX(scopeContext.layout.leftMarginWidth),
          followLineAlignment: paragraphStateResult.alignment === "center" || paragraphStateResult.alignment === "ragged-left" });
        if (attachment.marginLabelHBox) {
          marginLabelHBoxAttachments.push({ vlistPath: entry.path, hbox: attachment.marginLabelHBox });
          ancestorLabelMetrics.push(attachment.marginLabelHBox.box.metrics);
        }
      }
      if (listAttachments.marginLabelHBox) {
        marginLabelHBoxAttachments.push({
          vlistPath: entry.path,
          hbox: listAttachments.marginLabelHBox,
        });
      }
      // \listparindent is in em of the paragraph's own font.
      const quotationPrefix = texQuotationFirstLinePrefix({
        segment,
        font: indentFont,
      });
      const leadingInterwordSpace =
        segment.leadingInterwordSpace === true
          ? {
              kind: "space" as const,
              text: " " as const,
              sourceStart: segment.sourceStart,
              sourceEnd: segment.sourceStart,
              font: params.font,
              spaceFactor: 1000,
              spaceGlueProfile,
              // The resumed horizontal-mode space is real glue, but cannot
              // become a line break before the first text token.
              nonBreaking: true,
              preserveAtLineStart: true,
            }
          : undefined;
      const trailingNode = segment.nodes.at(-1);
      const firstAdjustment = paragraph.verticalAdjustments?.[0];
      const preserveTrailingInterwordSpace =
        segmentIndex === segments.length - 1 &&
        trailingNode?.kind === "space" &&
        firstAdjustment?.sourceSpan !== undefined &&
        trailingNode.sourceEnd <= firstAdjustment.sourceSpan.start;
      const firstLineIndentWidth = listAttachments.firstLineIndentWidth ?? quotationPrefix.firstLineIndentWidth;
      paragraphPlans.push({
        ...(paragraph.fontSizePt !== undefined ? { fontSizePt: paragraph.fontSizePt } : {}),
        ...(carriedFontState ? { inheritedFontState: carriedFontState } : paragraph.inheritedFontState ? { inheritedFontState: paragraph.inheritedFontState } : {}),
        blockIndex,
        vlistPath: entry.path,
        segmentIndex,
        segment,
        alignment: paragraphStateResult.alignment,
        ...(paragraphStateResult.alignmentProfile !== undefined ? { alignmentProfile: paragraphStateResult.alignmentProfile } : {}),
        inheritedAlignment: paragraphStateResult.inheritedAlignment,
        ...(paragraphStateResult.inheritedAlignmentProfile !== undefined ? { inheritedAlignmentProfile: paragraphStateResult.inheritedAlignmentProfile } : {}),
        spaceGlueProfile,
        inlinePrefixItems: [
          ...listAttachments.inlineLabelItems,
          ...texMarginListItemLinePrefix({
            segment,
            hasMarginLabel: listAttachments.marginLabel !== undefined || ancestorLabelMetrics.length > 0 || (segmentIndex === 0 && paragraph.hasTrivlistLabel === true),
            metrics: {
              height: texLength(Math.max(listAttachments.marginLabelHBox?.box.metrics.height ?? 0, ...ancestorLabelMetrics.map(metrics => Number(metrics.height)))),
              depth: texLength(Math.max(listAttachments.marginLabelHBox?.box.metrics.depth ?? 0, ...ancestorLabelMetrics.map(metrics => Number(metrics.depth)))),
            },
          }),
          ...quotationPrefix.inlinePrefixItems,
          ...(leadingInterwordSpace ? [leadingInterwordSpace] : []),
        ],
        ...(preserveTrailingInterwordSpace
          ? { preserveTrailingInterwordSpace: true }
          : {}),
        ...(paragraph.overfullSingleLineFallback === true
          ? { overfullSingleLineFallback: true }
          : {}),
        ...(entry.item.trailingBox && segmentIndex === segments.length - 1 && params.options.width !== undefined && Number.isFinite(params.options.width)
          ? { trailingBox: { sourceStart: entry.item.trailingBox.sourceStart, width: params.options.width } }
          : {}),
        ...(entry.item.leadingBox && segmentIndex === 0 && params.options.width !== undefined && Number.isFinite(params.options.width)
          ? { leadingBox: { sourceStart: entry.item.leadingBox.sourceStart, width: params.options.width } }
          : {}),
        breakContext: {
          blockIndex,
          segmentIndex,
          ...(scopedBreakWidth !== undefined ? { width: scopedBreakWidth } : {}),
          ...(firstLineIndentWidth !== undefined ? { firstLineIndentWidth } : {}),
          ...(quotationPrefix.forcedBreakIndentWidth !== undefined
            ? { forcedBreakIndentWidth: quotationPrefix.forcedBreakIndentWidth }
            : {}),
          scopePolicy: texParagraphBreakScopePolicy(
            breakScopeContext,
            paragraphStateResult.finalHyphenDemerits
          ),
        },
        ...(paragraph.dimensionContext
          ? { dimensionContext: paragraph.dimensionContext }
          : {}),
        ...(listAttachments.marginLabel
          ? {
              lineLabel: {
                blockIndex,
                segmentIndex,
                label: listAttachments.marginLabel,
              },
            }
          : {}),
      });
    }
  }

  const attachmentResult = attachTexHBoxesBeforeVListParagraphs(
    params.vlist,
    marginLabelHBoxAttachments
  );

  return {
    vlist: attachmentResult.vlist,
    layoutMode,
    paragraphPlans: remapParagraphPlanPaths(
      paragraphPlans,
      attachmentResult.paragraphPathRemaps
    ),
  };
}

function texMarginListItemLinePrefix(params: {
  readonly segment: SimpleTexParagraphSegment;
  readonly hasMarginLabel: boolean;
  readonly metrics?: { readonly height: TexLength; readonly depth: TexLength } | undefined;
}): readonly TexLayoutInlineItem[] {
  if (
    !params.hasMarginLabel
  ) {
    return [];
  }
  // LaTeX unboxes the margin label in horizontal mode: zero width, but
  // its height/depth still contribute to the first line.
  const sourceStart = params.segment.sourceStart;
  return [{
    kind: "math",
    role: "list-label",
    text: "",
    content: "",
    delimiter: "dollar",
    sourceStart,
    sourceEnd: sourceStart,
    contentStart: sourceStart,
    contentEnd: sourceStart,
    box: {
      source: "",
      content: "",
      sourceStart,
      sourceEnd: sourceStart,
      contentStart: sourceStart,
      contentEnd: sourceStart,
      width: texLength(0),
      height: params.metrics?.height ?? texLength(0),
      depth: params.metrics?.depth ?? texLength(0),
      caretStops: [texHBoxX(0)],
    },
  }, {
    // LaTeX's everypar unboxes the zero-width label and then inserts a
    // zero penalty. A first oversized picture can break after the label.
    kind: "penalty",
    sourceStart,
    sourceEnd: sourceStart,
    penalty: 0,
  }];
}

function texParagraphScopedLineWidth(
  scopeContext: ReturnType<typeof texParagraphScopeContext>,
  rootWidth: TexLength | undefined,
  useScopedLineWidth: boolean
): TexLength | undefined {
  if (useScopedLineWidth) {
    return rootWidth === undefined
      ? undefined
      : texLength(Math.max(
          0,
          rootWidth -
            scopeContext.layout.leftMarginWidth -
            scopeContext.layout.rightMarginWidth
        ));
  }
  return scopeContext.layout.scopedLineWidth;
}

function texQuotationFirstLinePrefix(params: {
  readonly segment: SimpleTexParagraphSegment;
  readonly font: ResolvedTexFont;
}): {
  readonly inlinePrefixItems: readonly TexLayoutInlineItem[];
  readonly firstLineIndentWidth?: TexLength;
  readonly forcedBreakIndentWidth?: TexLength;
} {
  const indentWidth = params.segment.firstLineIndentEm === undefined
    ? undefined
    // em is the font's quad (0.99361 of the size in the EC fonts).
    : texLength(params.segment.firstLineIndentEm * params.font.atPt * params.font.data.fontdimen.quad);
  if (indentWidth === undefined) {
    return { inlinePrefixItems: [] };
  }
  if (params.segment.quotationItemFirstParagraph === true) {
    const sourceStart = params.segment.sourceStart;
    return {
      inlinePrefixItems: [
        {
          kind: "math",
          role: "list-label",
          text: "",
          content: "",
          delimiter: "dollar",
          sourceStart,
          sourceEnd: sourceStart,
          contentStart: sourceStart,
          contentEnd: sourceStart,
          box: {
            source: "",
            content: "",
            sourceStart,
            sourceEnd: sourceStart,
            contentStart: sourceStart,
            contentEnd: sourceStart,
            width: indentWidth,
            height: texLength(0),
            depth: texLength(0),
            caretStops: [texHBoxX(0), texHBoxX(indentWidth)],
          },
        },
        {
          kind: "penalty",
          role: "list-label",
          sourceStart,
          sourceEnd: sourceStart,
          penalty: 0,
        },
      ],
      forcedBreakIndentWidth: indentWidth,
    };
  }
  return {
    inlinePrefixItems: [],
    firstLineIndentWidth: indentWidth,
  };
}

function texParagraphScopeContextWithoutBreakMargins(
  scopeContext: ReturnType<typeof texParagraphScopeContext>
): ReturnType<typeof texParagraphScopeContext> {
  const { listItemLayout: _listItemLayout, ...unscopedContext } = scopeContext;
  return {
    ...unscopedContext,
    layout: {
      leftMarginWidth: texLength(0),
      rightMarginWidth: texLength(0),
    },
    quoteContextActive: false,
    listContextActive: false,
  };
}

function texParagraphScopeContextWithBreakMargins(
  scopeContext: ReturnType<typeof texParagraphScopeContext>,
  leftMarginWidth: TexLength,
  rightMarginWidth: TexLength
): ReturnType<typeof texParagraphScopeContext> {
  return {
    ...scopeContext,
    layout: {
      leftMarginWidth,
      rightMarginWidth,
    },
  };
}

function remapParagraphPlanPaths(
  plans: readonly TexLayoutParagraphPlan[],
  paragraphPathRemaps: readonly TexVListPathRemap[]
): readonly TexLayoutParagraphPlan[] {
  const pathRemapByOriginalPath = new Map<string, readonly number[]>();
  for (const remap of paragraphPathRemaps) {
    const key = texVListPathKey(remap.from);
    if (pathRemapByOriginalPath.has(key)) {
      throw new Error(
        `TeX paragraph preparation found duplicate paragraph path ${key}.`
      );
    }
    pathRemapByOriginalPath.set(key, remap.to);
  }
  return plans.map((plan) => {
    const key = texVListPathKey(plan.vlistPath);
    const vlistPath = pathRemapByOriginalPath.get(key);
    if (!vlistPath) {
      throw new Error(
        `TeX paragraph preparation lost paragraph path ${key}.`
      );
    }
    return {
      ...plan,
      vlistPath,
    };
  });
}

function texParagraphBreakScopePolicy(
  scopeContext: ReturnType<typeof texParagraphScopeContext>,
  finalHyphenDemerits?: number
): TexParagraphBreakScopePolicy {
  const inList = scopeContext.listContextActive;
  const inQuote = scopeContext.quoteContextActive;
  const rightskipStretchMode: TexParagraphRightskipStretchMode = inQuote
    ? "ragged-right-infinite-otherwise-zero"
    : inList
      ? scopeContext.materialContextActive
        ? "default"
        : "ragged-right-infinite-center-zero"
      : "default";

  return {
    leftMarginWidth: scopeContext.layout.leftMarginWidth,
    rightMarginWidth: scopeContext.layout.rightMarginWidth,
    ...(finalHyphenDemerits !== undefined ? { finalHyphenDemerits: finalHyphenDemerits } : {}),
    allowParagraphIndent: scopeContext.policy.allowParagraphIndent !== false && !inList,
    allowForcedBreakIndent: scopeContext.policy.allowForcedBreakIndent !== false && !inList,
    forceParfillStretch: inQuote || inList,
    suppressRaggedLeftCenterLeftskipStretch: inQuote || inList,
    rightskipStretchMode,
  };
}

function finalVListParagraphBlockIndex(
  items: readonly TexParagraphItem[]
): number | undefined {
  return items.at(-1)?.paragraph.blockIndex;
}
