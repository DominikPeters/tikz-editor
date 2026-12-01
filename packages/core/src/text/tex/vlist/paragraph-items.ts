import type { TexListLayoutProfile } from "../layout-options.js";
import type { TexTabularLayoutProfile } from "../tabular/types.js";
import type { ResolvedTexFont, TexMetricProvider } from "../fonts/types.js";
import { defaultTexTextFontProfile, type TexTextFontProfile } from "../fonts/text-profile.js";
import type { DocumentGraphicsResolver } from "../../../graphics/types.js";
import {
  simpleTexSegmentToLayoutItems,
  type TexMathBoxProvider,
  type TexLayoutInlineItem,
} from "../layout-inline-items.js";
import type { TexLayoutParagraphPlan } from "./paragraph-plans.js";
import { texHBoxX, texLength, type TexLength } from "../coordinates.js";
import type { TexDimensionContext } from "../dimensions.js";

export function texLayoutItemsForParagraphPlan(
  plan: TexLayoutParagraphPlan,
  params: {
    readonly atPt: TexLength;
    readonly metricProvider: TexMetricProvider;
    readonly mathBoxProvider?: TexMathBoxProvider;
    readonly graphicsResolver?: DocumentGraphicsResolver;
    readonly textFontProfile?: TexTextFontProfile;
    readonly dimensionContext?: TexDimensionContext;
    readonly tabularProfile?: TexTabularLayoutProfile;
    readonly listProfile?: TexListLayoutProfile;
  }
): readonly TexLayoutInlineItem[] {
  const contentItems = simpleTexSegmentToLayoutItems(
    plan.segment,
    plan.fontSizePt ?? params.atPt,
    params.metricProvider,
    plan.spaceGlueProfile,
    params.mathBoxProvider,
    plan.inheritedFontState ? { ...(params.textFontProfile ?? defaultTexTextFontProfile).defaultFontState, ...plan.inheritedFontState } : params.textFontProfile?.defaultFontState,
    params.textFontProfile,
    params.graphicsResolver,
    params.dimensionContext,
    params.tabularProfile,
    params.listProfile
  );
  if (plan.preserveTrailingInterwordSpace) {
    const trailingSourceSpace = plan.segment.nodes.at(-1);
    let trailingFont: ResolvedTexFont | undefined;
    const trailingContentItem = contentItems.at(-1);
    const trailingSpaceFactor =
      trailingContentItem?.kind === "text"
        ? trailingContentItem.spaceFactorAfter
        : 1000;
    for (let index = contentItems.length - 1; index >= 0; index -= 1) {
      const item = contentItems[index];
      if (!item) {
        continue;
      }
      if (trailingFont === undefined && "font" in item) {
        trailingFont = item.font;
      }
      if (trailingFont !== undefined) {
        break;
      }
    }
    if (trailingSourceSpace?.kind === "space") {
      contentItems.push({
        kind: "space",
        text: " ",
        sourceStart: trailingSourceSpace.sourceStart,
        sourceEnd: trailingSourceSpace.sourceEnd,
        font: trailingFont ??
          params.textFontProfile?.resolveTextFont(
            params.textFontProfile.defaultFontState,
            params.atPt,
            params.metricProvider
          ) ??
          params.metricProvider.resolveFont({ atPt: params.atPt }),
        spaceFactor: trailingSpaceFactor,
        spaceGlueProfile: plan.spaceGlueProfile,
        preserveAtLineEnd: true,
      });
    }
  }
  if (plan.trailingBox) contentItems.push(emptyBoxItem(plan.trailingBox.sourceStart, plan.trailingBox.width));
  // Text straight after the box starts after it, on its overfull line: the
  // line is moved to the box's (report.ts).
  if (plan.leadingBox) {
    // No glue before its first word: TeX does not hyphenate it.
    const firstSpace = contentItems.findIndex(item => item.kind === "space" || item.kind === "forced-break");
    for (const [index, item] of contentItems.entries()) {
      if (firstSpace >= 0 && index >= firstSpace) break;
      if (item.kind === "text") contentItems[index] = { ...item, noAutomaticHyphenation: true };
    }
    contentItems.unshift(emptyBoxItem(plan.leadingBox.sourceStart, plan.leadingBox.width));
  }
  return [...plan.inlinePrefixItems, ...contentItems];
}

/**
 * An empty box of a box's width, unbreakable from the text next to it (and,
 * unlike glue, kept at the paragraph's end); its line takes the box's height
 * once the box is laid out (report.ts).
 */
function emptyBoxItem(sourceStart: number, width: TexLength): TexLayoutInlineItem {
  return {
    kind: "math",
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
      width,
      height: texLength(0),
      depth: texLength(0),
      caretStops: [texHBoxX(0)],
    },
  };
}
