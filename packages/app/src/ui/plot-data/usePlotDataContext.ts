import { useMemo } from "react";
import { maskTikzPictureSource } from "@tikz-editor/core/document/masking";
import { parseDocumentRootId } from "@tikz-editor/core/document/root-id";
import { parseTikzForEdit } from "@tikz-editor/core/edit/parse-options";
import { buildEditParseOptions } from "../../edit-parse-options";
import { nestedEditBaseSource, resolveNestedEditSpan, type EditExecutionContext } from "../../edit-execution";
import { useEditorStore } from "../../store/store";

/** The same picture and masked source that executeDocumentEdit will edit. */
export function plotDataContext(context: EditExecutionContext) {
  const { source, snapshot, activeRootId } = context;
  const span = resolveNestedEditSpan(context);
  const root = parseDocumentRootId(activeRootId ?? "");
  const parseSource = span ? maskTikzPictureSource(nestedEditBaseSource(source, snapshot), span) : source;
  const parseRootId = span ? snapshot.parseResult?.activeFigureId ?? null
    : root?.kind === "beamer-frame-tikz" || root?.kind === "beamer-frame" ? null : activeRootId;
  const parseOptions = buildEditParseOptions({ ...context, source: parseSource, activeRootId: parseRootId, analysis: "none" });
  const parsed = snapshot.source === source && snapshot.parseResult?.source === parseSource &&
    (parseOptions.activeFigureId === undefined || snapshot.parseResult.activeFigureId === parseOptions.activeFigureId)
    ? snapshot.parseResult : parseTikzForEdit(parseSource, parseOptions);
  // The grid, plot picker and edit preflight share one parse, including while
  // the next render is pending. Re-parsing a large table in each costs seconds.
  const preparedParse = { source: parseSource, result: parsed,
    ...(parseOptions.activeFigureId === undefined ? {} : { activeFigureId: parseOptions.activeFigureId }) };
  return { source: parseSource, parseOptions: { ...parseOptions, preparedParse }, editContext: context };
}

export function usePlotDataContext() {
  const source = useEditorStore((s) => s.source);
  const snapshot = useEditorStore((s) => s.snapshot);
  const documentId = useEditorStore((s) => s.activeDocumentId);
  const sourceRevision = useEditorStore((s) => s.sourceRevision);
  const activeRootId = useEditorStore((s) => s.activeRootId);
  const drawingLayerRootId = useEditorStore((s) => s.documents[s.activeDocumentId]?.drawingLayerRootId);
  return useMemo(() => plotDataContext({ documentId, source, snapshot, sourceRevision, activeRootId,
    ...(drawingLayerRootId === undefined ? {} : { drawingLayerRootId }) }),
  [activeRootId, documentId, drawingLayerRootId, snapshot, source, sourceRevision]);
}
