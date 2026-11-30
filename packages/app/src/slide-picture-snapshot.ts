import { parseDocumentRootId } from "@tikz-editor/core/document/root-id";
import type { SessionSnapshot } from "./compute";

/** A snapshot of a picture opened from a slide, under the slide picture's id. */
export function isSlidePictureSnapshot(snapshot: SessionSnapshot, activeRootId: string | null | undefined): boolean {
  return snapshot.pictureFrameSteps != null && snapshot.overlayLayer == null &&
    parseDocumentRootId(activeRootId ?? "")?.kind === "beamer-frame-tikz";
}
