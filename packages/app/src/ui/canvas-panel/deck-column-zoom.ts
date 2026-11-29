import { buildBeamerObjectIndex, type BeamerRect } from "@tikz-editor/core/beamer/index";
import { deckObjectIndexKey, deckPageDerived } from "../../deck-page-derived-cache";
import type { EditorState } from "../../store/types";

/**
 * View › Zoom to Column: the column the selected slide object is, or is in,
 * as the frame layout places it. Null without such a selection.
 */
export function deckColumnZoomRect(state: Pick<EditorState, "snapshot" | "source" | "deckObjectSelection" | "activeDocumentId">): BeamerRect | null {
  const frame = state.snapshot.deck?.activeFrame;
  const selection = state.deckObjectSelection;
  if (!frame || !selection || state.snapshot.source !== state.source || selection.documentId !== state.activeDocumentId || selection.frameId !== frame.frameId) return null;
  const index = deckPageDerived(frame, state.source, deckObjectIndexKey, () => buildBeamerObjectIndex({
    items: frame.layout.items, paragraphs: frame.layout.paragraphs, source: state.source,
  }));
  let node = index.byId.get(selection.objectId);
  while (node && node.kind !== "column") node = node.parentId == null ? undefined : index.byId.get(node.parentId);
  return node && node.bounds.width > 0 ? node.bounds : null;
}
