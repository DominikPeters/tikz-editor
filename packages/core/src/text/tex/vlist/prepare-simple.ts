import type { ResolvedTexFont } from "../fonts/types.js";
import type {
  TexDisplayMathLayoutProfile,
  TexListLayoutProfile,
} from "../layout-options.js";
import { groupSimpleTexVListScopes } from "./scopes.js";
import {
  materializeDisplayMathVerticalGlueInVList,
  materializeParagraphVerticalGlueInVList,
} from "./spacing.js";
import type { TexGlueItem, TexVListDocument, TexVListItem } from "./types.js";
import { texLength } from "../coordinates.js";

export interface PreparedSimpleTexVList {
  readonly materialized: TexVListDocument;
  readonly normalized: TexVListDocument;
}

export function normalizeSimpleTexVList(
  vlist: TexVListDocument,
  font: ResolvedTexFont,
  listProfile?: TexListLayoutProfile,
  displayMathProfile?: TexDisplayMathLayoutProfile
): TexVListDocument {
  return prepareSimpleTexVList(
    vlist,
    font,
    listProfile,
    displayMathProfile
  ).normalized;
}

export function prepareSimpleTexVList(
  vlist: TexVListDocument,
  font: ResolvedTexFont,
  listProfile?: TexListLayoutProfile,
  displayMathProfile?: TexDisplayMathLayoutProfile
): PreparedSimpleTexVList {
  const paragraphGlue = materializeParagraphVerticalGlueInVList(
    applyListBodyFonts(vlist, listProfile),
    font,
    listProfile
  );
  const materialized = materializeDisplayMathVerticalGlueInVList(
    paragraphGlue,
    displayMathProfile,
    font
  );
  const grouped = groupSimpleTexVListScopes(materialized, font, listProfile);
  return {
    materialized,
    normalized: listProfile?.boxedQuotes ? { ...grouped, items: boxSimpleTexVListQuotes(grouped.items, font, listProfile, 0) } : grouped,
  };
}

/**
 * Beamer's quote environments as the boxes they are (TexListLayoutProfile.boxedQuotes):
 * each quote scope becomes a vbox with a bottom baseline whose content
 * starts and ends with the list depth's \topsep (so its depth is 0), set
 * \leftmargin in from both sides, its paragraphs \parsep apart. At the first
 * depth a size command's \@listi (\small: \topsep 6pt) applies.
 */
function boxSimpleTexVListQuotes(
  items: readonly TexVListItem[],
  font: ResolvedTexFont,
  profile: TexListLayoutProfile,
  listDepth: number,
  outerLeftMargin = 0
): TexVListItem[] {
  const boxed = items.map((item): TexVListItem => {
    if (item.kind !== "vbox") return item;
    const role = item.role;
    const depth = role?.kind === "quote" || role?.kind === "list" ? listDepth + 1 : listDepth;
    const children = boxSimpleTexVListQuotes(item.items, font, profile, depth,
      role?.kind === "quote" ? 0 : outerLeftMargin + Number(item.layout?.leftMarginWidth ?? 0));
    if (role?.kind !== "quote") return { ...item, items: children };
    const level = Math.min(depth, profile.topsepPtByDepth.length) - 1;
    const fontSizePt = children.find(child => child.kind === "paragraph")?.paragraph.fontSizePt;
    const size = depth === 1 && fontSizePt !== undefined
      ? profile.sizeOverrides?.find(entry => Math.abs(entry.fontSizePt - Number(fontSizePt)) < .001) : undefined;
    const glue = (natural: number, stretch: number, shrink: number, origin?: TexGlueItem["origin"]): TexGlueItem => ({
      kind: "glue",
      ...(item.sourceSpan !== undefined ? { sourceSpan: item.sourceSpan } : {}),
      ...(origin !== undefined ? { origin } : {}),
      size: texLength(natural),
      stretch: texLength(stretch),
      shrink: texLength(shrink),
      stretchOrder: "normal",
      shrinkOrder: "normal",
    });
    const topsep = () => glue(size?.topsepPt ?? profile.topsepPtByDepth[level] ?? 0,
      size?.topsepStretchPt ?? profile.topsepStretchPtByDepth?.[level] ?? 0, size?.topsepShrinkPt ?? profile.topsepShrinkPtByDepth?.[level] ?? 0);
    // quotation: \parsep 0pt plus 1pt; verse: .75em plus .25em minus .25em
    // (in verse's font; a `\\` cancels it); quote: the depth's \parsep.
    const em = role.variant === "verse" && profile.verseEmPt
      ? profile.verseEmPt(Number(fontSizePt ?? font.atPt)) : Number(font.atPt) * font.data.fontdimen.quad;
    const parsep = role.variant === "quotation" ? [0, 1, 0] as const
      : role.variant === "verse" ? [.75 * em, .25 * em, .25 * em] as const
        : [size?.parsepPt ?? profile.parsepPtByDepth[level] ?? 0, size?.parsepStretchPt ?? profile.parsepStretchPtByDepth?.[level] ?? 0,
          size?.parsepShrinkPt ?? profile.parsepShrinkPtByDepth?.[level] ?? 0] as const;
    let seenParagraph = false;
    const body = children.flatMap((child): TexVListItem[] => {
      if (child.kind !== "paragraph") return [child];
      const before = seenParagraph && (parsep[0] !== 0 || parsep[1] !== 0 || parsep[2] !== 0)
        ? [glue(parsep[0], parsep[1], parsep[2], { kind: "quote-boundary", beforeBlockIndex: child.blockIndex })] : [];
      seenParagraph = true;
      return [...before, child];
    });
    const margin = texLength((profile.leftMarginEmByDepth[Math.min(depth, profile.leftMarginEmByDepth.length) - 1] ?? 2) *
      (profile.dimensionFontSizePt ?? Number(font.atPt)));
    // The box is \textwidth wide (\beamercolorbox), its list \leftmargin in
    // from both sides whatever lists it is in. After text it is set in that
    // paragraph's line, which a list indents; in vertical mode it is not.
    const left = role.verticalStart ? margin - outerLeftMargin : margin;
    const right = role.verticalStart ? margin : margin - outerLeftMargin;
    const background = profile.quoteBackgrounds?.[role.variant ?? "quote"];
    return {
      ...item,
      material: { command: "quote" },
      alignment: "bottom",
      // \beamercolorbox fills the whole box, \textwidth wide.
      ...(background ? { background: { color: background, x: texLength(left - margin) } } : {}),
      // \list sets \rightskip to \@rightskip, 0pt in Beamer: the quote is justified.
      // verse: \advance\leftmargin 1.5em; its lines outdent 1.5em (also after a \\).
      layout: { leftMarginWidth: texLength(left), rightMarginWidth: texLength(right),
        ...(role.variant === "verse" ? { paragraphLeftIndentWidth: texLength(1.5 * em) } : {}),
        paragraphPolicy: { resetInheritedAlignment: true, resetAlignment: "justified", resetSpaceGlueProfile: false, allowForcedBreakIndent: true } },
      items: [topsep(), ...body, topsep()],
    };
  });
  return attachQuoteBoxesToParagraphs(boxed);
}

/**
 * A quote that text runs straight into (`One\begin{quote}`) is a box in the
 * line of that text's last word: the paragraph before it sets it at the end
 * of its last line. Without such a paragraph it starts a line of its own.
 */
function attachQuoteBoxesToParagraphs(items: TexVListItem[]): TexVListItem[] {
  return items.map((item, index): TexVListItem => {
    const next = items[index + 1];
    if (item.kind === "paragraph" && next?.kind === "vbox" && next.role?.kind === "quote" && next.role.attached && next.role.sourceStart !== undefined) {
      return { ...item, trailingBox: { sourceStart: next.role.sourceStart } };
    }
    const previous = items[index - 1];
    if (item.kind === "vbox" && item.role?.kind === "quote" && item.role.attached && previous?.kind !== "paragraph") {
      const { attached: _attached, continued: _continued, ...role } = item.role;
      return { ...item, role };
    }
    const box = previous?.kind === "vbox" && previous.role?.kind === "quote" && previous.role.attached && previous.role.continued ? previous.role : undefined;
    if (item.kind === "paragraph" && box?.sourceStart !== undefined && items[index - 2]?.kind === "paragraph") {
      return { ...item, leadingBox: { sourceStart: box.sourceStart } };
    }
    return item;
  });
}

function applyListBodyFonts(vlist: TexVListDocument, profile?: TexListLayoutProfile): TexVListDocument {
  const items = [...vlist.items];
  let nextParagraph: Extract<(typeof items)[number], { kind: "paragraph" }> | undefined;
  for (let index = items.length - 1; index >= 0; index--) {
    const item = items[index];
    if (!item) continue;
    if (item.kind === "vbox") {
      items[index] = { ...item, items: applyListBodyFonts({ kind: "vlist", items: item.items }, profile).items };
      nextParagraph = undefined;
      continue;
    }
    if (item.kind !== "paragraph") continue;
    const context = item.paragraph.listContext;
    if (context && (context.kind === "itemize" || context.kind === "enumerate")) {
      const depth = (context.fontDepth ?? context.depth) - 1;
      const size = profile?.bodyFontSizePtByDepth?.[depth];
      const nextDepth = nextParagraph?.paragraph.listContext?.fontDepth ?? nextParagraph?.paragraph.listContext?.depth;
      // Beamer selects the incoming list font before \list ends the current
      // paragraph. An explicit \par has already committed its baseline grid.
      const startsNewParentItem = nextParagraph?.paragraph.ancestorListLabels?.some(label =>
        label.depth === context.depth && label.itemIndex !== context.itemIndex);
      const endingDepth = profile?.selectBodyFontBeforeList && nextDepth != null && nextDepth > depth + 1 &&
        !startsNewParentItem && !nextParagraph?.paragraph.startsAfterExplicitPar ? nextDepth - 1 : depth;
      const skip = profile?.bodyBaselineSkipPtByDepth?.[endingDepth];
      items[index] = { ...item, paragraph: { ...item.paragraph,
        ...(size != null && !item.paragraph.explicitFontSize ? { fontSizePt: texLength(size) } : {}),
        ...(skip != null && !item.paragraph.explicitBaselineSkip ? { baselineSkip: texLength(skip) } : {}),
      } };
    }
    nextParagraph = item;
  }
  return { ...vlist, items };
}
