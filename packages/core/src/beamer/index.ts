export { resolveBeamerPageGeometry } from "./geometry.js";
export { mayReadPgfplotsTableFiles, pgfplotsTableFileNames } from "../pgfplots/table-files.js";
export { beamerObjectOverlayTarget, beamerStatementOverlayTarget, type BeamerObjectOverlayTarget } from "./object-overlays.js";
export {
  buildBeamerBuildModel,
  canEditBeamerBuildTiming,
  beamerBuildTimingPatch,
  beamerBuildRange,
  beamerBuildBoundaryPatch,
  type BeamerBuildTimingAction,
  type BeamerBuildBoundary,
  beamerBuildStateAt,
  beamerBuildSpecPatch,
  firstVisibleBeamerBuildStep,
  isExplicitBeamerBuildSpec,
  reconcileBeamerBuildRow,
  type BeamerBuildModel,
  type BeamerBuildRow,
  type BeamerBuildState,
} from "./builds.js";
export { parseBeamerFrameBody } from "./content.js";
export {
  beamerCaretAtomBeside,
  beamerCaretRowEdgeOffset,
  beamerCaretRowForOffset,
  buildBeamerCaretStopDomain,
  nearestBeamerCaretOffset,
  nextBeamerCaretOffset,
  verticalBeamerCaretOffset,
  type BeamerCaretDomain,
  type BeamerCaretDomainParagraph,
  type BeamerCaretRow,
  type BeamerCaretStop,
} from "./caret-stops.js";
export {
  resolveCanvasRenderedMotion,
  type CanvasBufferSelection,
  type CanvasMotion,
  type CanvasMotionResult,
  type CanvasVerticalGoal,
} from "./canvas-keys.js";
export {
  applyBeamerStructuralEdits,
  beamerObjectDeletionPatch,
  beamerObjectDuplicationPatch,
  type BeamerObjectEditPatch,
  type BeamerStructuralEdit,
} from "./structural-edit.js";
export {
  applyDeckEditAction,
  applyDeckDocumentEditAction,
  isDeckEditAction,
  replaceIncludegraphicsFile,
  setIncludegraphicsOption,
  type DeckEditAction,
} from "./deck-edit-actions.js";
export { isDeckDocumentEditAction, type DeckDocumentEditAction } from "./document-theme-edits.js";
export {
  buildDeckDocumentInspector,
  buildDeckSlideContext,
  type DeckDocumentInspectorModel,
  type DeckSlideContext,
  type DeckThemeCard,
} from "./deck-document-inspector.js";
export {
  documentWithPresentationTheme,
  planPresentationThemeSwitch,
  type BeamerPresentationThemeSwitch,
} from "./theme-switch.js";
export {
  BEAMER_PRESENTATION_THEMES,
  beamerPresentationTheme,
  type BeamerThemeCatalogEntry,
  type BeamerThemeGroup,
} from "./theme/catalog.js";
export {
  buildDeckFrameInspector,
  buildDeckObjectInspector,
  includegraphicsSections,
  splitDeckDimension,
  type DeckInspectorColor,
  type DeckInspectorCommand,
  type DeckInspectorField,
  type DeckInspectorModel,
  type DeckInspectorNumberField,
  type DeckInspectorSection,
  type DeckInspectorWrite,
} from "./deck-inspector.js";
export {
  beamerObjectAtOffset,
  buildBeamerObjectIndex,
  type BeamerObjectIndex,
  type BeamerObjectKind,
  type BeamerObjectListItemContext,
  type BeamerObjectNode,
} from "./object-index.js";
export { collectBeamerEditScopes, collectBeamerRecovery, resolveBeamerEditScopeAt } from "./edit-scopes.js";
export { beamerTikzStep, type BeamerTikzStep } from "./tikz-overlay-step.js";
export { beamerPictureStepsChanged, type BeamerPictureRevision } from "./picture-step-guard.js";
export {
  beamerOverlaySpecContains,
  projectBeamerOverlayText,
  resolveBeamerOverlaySpanVisibility,
  scanBeamerFrameOverlays,
} from "./overlay.js";
export {
  beamerTikzFontCommand,
  prepareBeamerDocument,
  renderBeamerFrame,
  beamerPictureTextColor,
  renderBeamerFramePages,
  type PreparedBeamerDocument,
} from "./render.js";
export {
  BEAMER_DRAWING_LAYER,
  BEAMER_TIKZ_LAYER,
  BEAMER_TIKZ_LAYER_DEFINITION,
  BEAMER_TIKZ_LAYER_OPTIONS,
  beamerTikzLayerState,
  type BeamerTikzLayerState,
  beamerDrawingLayerInsertions,
  beamerDrawingLayerRemovalSpan,
  beamerOverlayPicturesIn,
  type BeamerOverlayPicture,
} from "./overlay-pictures.js";
export { beamerTikzLayerPreambleInsertion } from "./tikz-layer-preamble.js";
export { scanBeamerDocument, scanBeamerDocumentClass } from "./scan.js";
export { LATEXMK_RC_FILE_NAMES, beamerDocumentLoadsLocalPackages, beamerFontFileRequests, beamerInputFileRequests, beamerPackageFileRequests, beamerThemeFileName, beamerProjectFiles, collectBeamerProjectFiles, createBeamerProjectFiles, latexmkTexInputs, texSearchFolders, withBeamerProjectFiles, type BeamerProjectFiles, type TexSearchFolder } from "./project-files.js";
export { beamerInputFileCandidates, findBeamerInputUses, type BeamerVirtualSegment } from "./input-files.js";
export { buildRuntimeTexFont, loadRuntimeHarfBuzz, setRuntimeHarfBuzzLoader, type RuntimeHarfBuzz, type RuntimeTexFontData, type RuntimeTexFontTransfer } from "../text/tex/fonts/runtime-opentype.js";
export { registerRuntimeTexFont, registerRuntimeTexFontTransfer, runtimeTexFontId } from "../text/tex/fonts/runtime-registry.js";
export { scanBeamerNoteCommands, beamerSpeakerNotes, type BeamerNoteCommand } from "./notes.js";
export { beamerFrameNotes, checkBeamerNoteBody, editBeamerFrameNote, type BeamerFrameNote, type BeamerNoteBodyProblem, type BeamerNoteEdit } from "./note-editing.js";
export { beamerCompiledPages, beamerTexEngine, createBeamerCompileDocument, type BeamerCompiledPages, type BeamerTexEngine } from "./compile.js";
export {
  activeBeamerTheoremDeclarations,
  resolveBeamerTheoremCounterSeed,
  resolveBeamerTheoremOccurrences,
} from "./theorems.js";
export {
  createBeamerFrameNavigationSnapshot,
  createBeamerNavigationModel,
  createBeamerTexMathFontProfile,
  beamerTikzTextFonts,
  createBeamerTexTextFontProfile,
  planBeamerBlockTemplate,
  planBeamerFrameChrome,
  planBeamerTitlePageTemplate,
  resolveBeamerEnumerateMarker,
  resolveBeamerItemizeMarkers,
  resolveBeamerTheme,
  resolveBeamerThemeColor,
} from "./theme/index.js";
export type * from "./types.js";
export type { BeamerLinkDestination, BeamerLinkRegion } from "./references.js";
export type * from "./content-types.js";
export type * from "./overlay.js";
export type * from "./theorems.js";
export type * from "./theme/index.js";

export { beamerColumnDividers, beamerColumnResizePatches, beamerImageResizeTarget, beamerImageResizePatches,
  type BeamerColumnDivider, type BeamerImageResizeTarget } from "./deck-resize.js";

export { beamerImageCropTarget, beamerImageCropPatches, beamerImageCropDrag, beamerImageCropUnit, imageCropTarget, type BeamerImageCrop, type BeamerImageCropTarget, type BeamerImageCropHandle, type ImageCropPlacement } from "./deck-crop.js";
export { isLiteralGraphicsPath, type BeamerGraphicsPlacement } from "./deck-insert-graphics.js";
export { beamerSpacingTargets, beamerSpacingResizePatches, type BeamerSpacingTarget } from "./deck-spacing.js";
export { BEAMER_SLIDE_TEMPLATES, beamerSlideTemplates, beamerSlideTemplateFrame, type BeamerSlideTemplate, type BeamerSlideTemplateId, type BeamerSlideTemplateFrame } from "./slide-templates.js";
export { copyBeamerSlides, editBeamerSlides, beamerSlideIsEditable, beamerSlideSourceSpan, type BeamerSlideEdit, type BeamerSlideDestination, type BeamerSlideEditResult } from "./slide-manager.js";

export { analyzeBeamerSlideMove, type BeamerSlideMoveAnalysis, type BeamerSlideMoveIssue, type BeamerSlideMoveExcerpt } from "./slide-move-analysis.js";
