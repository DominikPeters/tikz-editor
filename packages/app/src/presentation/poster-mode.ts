import type { EditorState } from "../store/types";
import { useEditorStore } from "../store/store";

/**
 * How a beamerposter document is edited (design/beamerposter.md, Poster
 * editing): one frame is a poster, without the slide strip and the slide-only
 * chrome; several frames are a multi-page poster, edited as a deck.
 */
export type PosterPageMode = "poster" | "pages" | null;

// A nested picture's snapshot has no deck; it keeps its poster's chrome.
const lastModeByDocument = new Map<string, PosterPageMode>();

export function posterPageMode(state: Pick<EditorState, "documentKind" | "activeDocumentId" | "snapshot">): PosterPageMode {
  if (state.documentKind !== "beamer") return null;
  const deck = state.snapshot.deck;
  if (!deck) return lastModeByDocument.get(state.activeDocumentId) ?? null;
  const mode: PosterPageMode = deck.poster ? deck.frames.length > 1 ? "pages" : "poster" : null;
  lastModeByDocument.set(state.activeDocumentId, mode);
  return mode;
}

/** True for a single-frame beamerposter document. */
export function useSinglePagePoster(): boolean {
  return useEditorStore(state => posterPageMode(state) === "poster");
}
