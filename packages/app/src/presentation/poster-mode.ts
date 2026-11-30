import { scanBeamerDocument } from "@tikz-editor/core/beamer/scan";
import { scanBeamerPoster } from "@tikz-editor/core/beamer/poster";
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

// Before a document's first render has a deck, its mode is read from the
// source, so the window opens in the poster layout rather than switching to it.
let sourceGuess: { source: string; mode: PosterPageMode } | null = null;
function modeFromSource(source: string): PosterPageMode {
  if (sourceGuess?.source === source) return sourceGuess.mode;
  let mode: PosterPageMode = null;
  if (/beamerposter/u.test(source)) {
    const document = scanBeamerDocument(source);
    mode = scanBeamerPoster(document) ? document.frames.length > 1 ? "pages" : "poster" : null;
  }
  sourceGuess = { source, mode };
  return mode;
}

export function posterPageMode(state: Pick<EditorState, "documentKind" | "activeDocumentId" | "snapshot"> & { source?: string }): PosterPageMode {
  if (state.documentKind !== "beamer") return null;
  const deck = state.snapshot.deck;
  if (!deck) return lastModeByDocument.get(state.activeDocumentId) ?? modeFromSource(state.source ?? state.snapshot.source);
  const mode: PosterPageMode = deck.poster ? deck.frames.length > 1 ? "pages" : "poster" : null;
  lastModeByDocument.set(state.activeDocumentId, mode);
  return mode;
}

/** True for a single-frame beamerposter document. */
export function useSinglePagePoster(): boolean {
  return useEditorStore(state => posterPageMode(state) === "poster");
}
