import { isSlidePictureSnapshot } from "./slide-picture-snapshot";
import type { SessionSnapshot } from "./compute";
import {
  createEditAnalysisSession,
  type EditAnalysisSession,
  type EditAnalysisView
} from "@tikz-editor/core/edit/analysis";
import { rootKey } from "./root-key";

type CachedEntry = {
  rootKey: string;
  session: EditAnalysisSession;
  primedSnapshotRevision: number | null;
};

let cachedEntry: CachedEntry | null = null;

export function getSharedEditAnalysisView(params: {
  documentId: string;
  sourceRevision: number;
  source: string;
  activeRootId: string | null | undefined;
  snapshot: SessionSnapshot;
}): EditAnalysisView {
  const analysisSource = params.snapshot.source === params.source
    ? params.source
    : params.snapshot.source;
  const key = rootKey(params.documentId, params.snapshot.overlayLayer?.rootId ?? params.activeRootId);

  if (cachedEntry?.rootKey !== key) {
    cachedEntry = {
      rootKey: key,
      session: createEditAnalysisSession(),
      primedSnapshotRevision: null
    };
  }

  const session = cachedEntry.session;
  const snapshotParseResult = params.snapshot.parseResult;
  // A slide's picture is parsed from the document with everything else masked,
  // where it is the only figure (`figure:0`); it is the picture the slide id names.
  const slidePicture = isSlidePictureSnapshot(params.snapshot, params.activeRootId);
  if (
    snapshotParseResult != null &&
    (snapshotParseResult.activeFigureId === params.activeRootId || slidePicture) &&
    cachedEntry.primedSnapshotRevision !== params.snapshot.revision
  ) {
    // A layer's or slide picture's AST has absolute spans but was parsed from a
    // masked document. Inspector queries use the complete source; retain that
    // scoped AST under the complete source rather than parsing Beamer as an
    // ordinary figure (whose first picture is not this one).
    const parse = params.snapshot.overlayLayer || slidePicture
      ? { ...snapshotParseResult, source: params.snapshot.source } : snapshotParseResult;
    session.primeFromParse(parse, params.snapshot.source, {
      activeFigureId: params.activeRootId ?? snapshotParseResult.activeFigureId
    });
    cachedEntry.primedSnapshotRevision = params.snapshot.revision;
  }

  return session.ensure(analysisSource, {
    ...((params.activeRootId) === undefined ? {} : { activeFigureId: params.activeRootId })
  });
}

export function getSharedEditAnalysisSession(): EditAnalysisSession | null {
  return cachedEntry?.session ?? null;
}

export function resetSharedEditAnalysisManager(): void {
  cachedEntry?.session.reset();
  cachedEntry = null;
}

