import type { Span } from "@tikz-editor/core/ast/types";
import { documentDiffPatch } from "@tikz-editor/core/edit/patch";

/**
 * Named policies over a document's root inventory (tikz figures today,
 * beamer frames in deck mode). Call sites must use these instead of raw
 * `figures.length` comparisons so the policies stay explicit, uniform, and
 * generalize with the inventory.
 */

/**
 * The root id core parsing should target when the app has no explicit
 * selection: a single-root document parses its only root (undefined lets
 * the parser default to the first), while a multi-root document parses
 * nothing rather than guessing (null).
 */
export function parseWindowRootId(
  activeRootId: string | null | undefined,
  rootCount: number
): string | null | undefined {
  if (activeRootId != null) {
    return activeRootId;
  }
  return rootCount > 1 ? null : undefined;
}

/**
 * Multi-root documents show root-navigation chrome: the navigator panel,
 * inactive-span dimming in the source panel, and the status-bar root
 * context.
 */
export function hasMultipleRoots(rootCount: number): boolean {
  return rootCount > 1;
}

/**
 * The document's root inventory as seen by one snapshot: deck frames for
 * Beamer documents, tikz figures otherwise.
 */
export function snapshotRoots(snapshot: {
  figures: readonly { id: string }[];
  deck?: { frames: readonly { id: string }[] } | null;
}): readonly { id: string }[] {
  return snapshot.deck ? snapshot.deck.frames : snapshot.figures;
}

/**
 * Reconcile the persisted active-root selection with a fresh inventory:
 * drop ids that no longer exist, and auto-select the first root when the
 * selection was never initialized, when roots first appear, when a
 * document grows into multi-root without a selection, or when a single root
 * is left unselected (one picture or frame has no navigator to pick it
 * from, so the canvas would wait on nothing).
 */
export function reconcileActiveRootSelection(params: {
  activeRootId: string | null;
  hasInitializedRootSelection: boolean;
  previousRootCount: number;
  roots: readonly { id: string }[];
}): { activeRootId: string | null; hasInitializedRootSelection: boolean } {
  const validIds = new Set(params.roots.map((root) => root.id));
  let activeRootId = params.activeRootId;
  let hasInitializedRootSelection = params.hasInitializedRootSelection;
  if (activeRootId && !validIds.has(activeRootId)) {
    activeRootId = null;
    hasInitializedRootSelection = true;
  }
  const rootCount = params.roots.length;
  const shouldAutoSelectFirst =
    (!hasInitializedRootSelection && !activeRootId && rootCount > 0) ||
    (!activeRootId && params.previousRootCount === 0 && rootCount > 0) ||
    (!activeRootId &&
      rootCount >= 2 &&
      rootCount > params.previousRootCount) ||
    (!activeRootId && rootCount === 1);
  const firstRoot = params.roots[0];
  if (shouldAutoSelectFirst && firstRoot) {
    activeRootId = firstRoot.id;
    hasInitializedRootSelection = true;
  }
  return { activeRootId, hasInitializedRootSelection };
}

/** Prove that a positional root still names the same pair of source delimiters. */
export function rootDelimitersSurvive(
  previous: string,
  current: string,
  oldRoot: { beginSpan: Span; endSpan: Span },
  newRoot: { beginSpan: Span; endSpan: Span }
): boolean {
  const { oldSpan, newSpan } = documentDiffPatch(previous, current);
  const shift = newSpan.to - oldSpan.to;
  const survives = (before: Span, after: Span): boolean => {
    if (before.to <= oldSpan.from) return before.from === after.from && before.to === after.to;
    if (before.from >= oldSpan.to) return before.from + shift === after.from && before.to + shift === after.to;
    return false;
  };
  return survives(oldRoot.beginSpan, newRoot.beginSpan) && survives(oldRoot.endSpan, newRoot.endSpan);
}
