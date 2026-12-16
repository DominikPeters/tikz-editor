import { useEffect, useState } from "react";
import { formatDocumentRootId } from "@tikz-editor/core/document/root-id";
import { createStandaloneLatexExportArtifact, prepareStandalonePicture, type CreateStandaloneLatexExportArtifactOptions } from "@tikz-editor/core/export/index";
import { warmPdfViewer } from "../pdf-asset-rasterizer";
import type { LatexPdfCompileResult, PlatformFileApi, PlatformLatex } from "../platform/types";
import type { DocumentFileRef } from "../store/types";
import { Modal } from "./Modal";
import { PdfPageView } from "./PdfPageView";
import { sourceDirectoryFromFileRef, useCompiledPdf } from "./useCompiledPdf";
import { compiledPictureUrl, compileWithTikzJax, openPictureTab, svgContainsScript } from "./compiled-picture";
import css from "./TikzJaxModal.module.css";

const TIKZJAX_TIMEOUT_MS = 60000;

type Preview =
  | { phase: "compiling" }
  | { phase: "error"; message: string }
  | { phase: "pdf"; compiled: LatexPdfCompileResult }
  | { phase: "svg"; url: string; loaded: boolean; hasScript: boolean };

function previewStatus(preview: Preview, native: boolean, pdfReady: boolean, renderError: string | null) {
  switch (preview.phase) {
    case "compiling":
      return native ? "Compiling with pdfLaTeX…" : "Compiling with TikZJax…";
    case "error":
      if (!native) return "Could not display the compiled picture.";
      return /Failed to spawn/u.test(preview.message)
        ? "pdfLaTeX not found. Install MacTeX or TeX Live to compile pictures."
        : "Native LaTeX compile failed.";
    case "svg":
      return preview.loaded ? null : "Loading image…";
    case "pdf":
      if (renderError) return "Can’t display the PDF. " + renderError;
      if (!pdfReady) return "Loading PDF…";
      return preview.compiled.hadErrors ? "pdfLaTeX reported errors. See the log." : null;
  }
}

type TikzJaxModalProps = {
  source: string;
  activeRootId: string | null;
  documentFileRef?: DocumentFileRef | null;
  buildKey: string;
  overlayStep?: number;
  documentLengths?: CreateStandaloneLatexExportArtifactOptions["documentLengths"];
  onClose: () => void;
  latex?: PlatformLatex;
  exportFile?: PlatformFileApi["exportFile"];
  showOpenInNewTab?: boolean;
  allowFallback?: boolean;
};

export function TikzJaxModal({
  source,
  activeRootId,
  documentFileRef = null,
  buildKey,
  overlayStep = 1,
  documentLengths,
  onClose,
  latex,
  exportFile,
  showOpenInNewTab = true,
  allowFallback = true
}: TikzJaxModalProps) {
  const [fallback, setFallback] = useState(false);
  const [preview, setPreview] = useState<Preview>({ phase: "compiling" });
  const [showLog, setShowLog] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const native = fallback ? undefined : latex;
  const compiled = preview.phase === "pdf" ? preview.compiled : null;
  const { pdf, renderError, onRenderError } = useCompiledPdf(compiled?.pdf);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    let timeout: number | undefined;
    setPreview({ phase: "compiling" });
    setShowLog(false);
    setSaveError(null);
    const compile = async (): Promise<Preview> => {
      const selection = {
        source,
        activeFigureId: activeRootId ?? formatDocumentRootId({ kind: "tikz-figure", index: 0 }),
        overlayStep,
        ...(documentLengths ? { documentLengths } : {})
      };
      if (native) {
        const document = createStandaloneLatexExportArtifact({ ...selection, documentClassOptions: ["border=2pt"] });
        warmPdfViewer();
        const result = await native.compileToPdf(document.text, {
          engine: "pdflatex",
          picture: true,
          sourceDirectory: sourceDirectoryFromFileRef(documentFileRef),
          buildKey
        });
        return { phase: "pdf", compiled: result };
      }
      timeout = window.setTimeout(() => {
        controller.abort();
        setPreview({ phase: "error", message: "TikZJax compilation timed out." });
      }, TIKZJAX_TIMEOUT_MS);
      const svg = await compileWithTikzJax(prepareStandalonePicture(selection), signal);
      return { phase: "svg", url: await compiledPictureUrl(svg), loaded: false, hasScript: svgContainsScript(svg) };
    };
    void compile().then((result) => {
      if (!signal.aborted) setPreview(result);
    }, (error: unknown) => {
      if (!signal.aborted) setPreview({ phase: "error", message: error instanceof Error ? error.message : String(error) });
    }).finally(() => { window.clearTimeout(timeout); });
    return () => {
      controller.abort();
      window.clearTimeout(timeout);
    };
  }, [activeRootId, buildKey, documentFileRef, documentLengths, native, overlayStep, source]);

  const statusText = previewStatus(preview, !!native, !!pdf, renderError);
  const imageUrl = preview.phase === "svg" && preview.loaded ? preview.url : null;
  const downloadSvg = () => {
    if (!imageUrl) return;
    const a = document.createElement("a");
    a.href = imageUrl;
    a.download = "tikz.svg";
    a.click();
  };
  const savePdf = async () => {
    if (!compiled || !exportFile) return;
    setSaveError(null);
    try {
      await exportFile([new Uint8Array(compiled.pdf)], { fileName: "tikz.pdf", mimeType: "application/pdf" });
    } catch (error) {
      setSaveError(`Could not save PDF: ${String(error)}`);
    }
  };

  return (
    <Modal variant="panel" onClose={onClose} labelledBy="tikzjax-title" draggable resizable closeOnBackdrop
      initialWidth={760} initialHeight={560} className={css.dialog ?? ""}>
      <Modal.Header title="Compiled Picture" titleId="tikzjax-title" draggable showCloseButton
        onClose={onClose} closeAriaLabel="Close compiled picture" />
      {statusText ? <div className={css.statusBar} data-select="text" role="status">{statusText}</div> : null}
      {saveError ? <div className={css.statusBar} role="alert">{saveError}</div> : null}
      {native && allowFallback && (preview.phase === "error" || renderError) ? (
        <div className={css.fallbackRow}>
          <Modal.SecondaryButton onClick={() => { setFallback(true); }}>
            Continue with TikZJax Fallback
          </Modal.SecondaryButton>
        </div>
      ) : null}
      <Modal.Body padding="none">
        <div className={css.output}>
          {preview.phase === "error" ? <pre className={css.outputLog}>{preview.message}</pre>
            : showLog && compiled ? <pre className={css.outputLog}>{compiled.log}</pre>
            : compiled && pdf && !renderError ? (
              <PdfPageView pdf={pdf} page={1} label="Compiled picture" className={css.pdfView ?? ""} onError={onRenderError} />
            ) : preview.phase === "svg" ? (
              <img className={css.picture} alt="Compiled picture" src={preview.url} draggable={false}
                onLoad={() => { setPreview({ ...preview, loaded: true }); }}
                onError={() => { setPreview({ phase: "error", message: "The compiler output could not be decoded as an SVG image." }); }}
              />
            ) : null}
        </div>
      </Modal.Body>
      {preview.phase === "svg" && preview.loaded && preview.hasScript ? (
        <div className={css.statusBar}>
          This SVG can run scripts when opened. Only open it if you trust the source.
        </div>
      ) : null}
      <Modal.Footer align="between">
        <div className={css.footerLeft}>
          {compiled?.log ? (
            <Modal.GhostButton onClick={() => { setShowLog((prev) => !prev); }}>
              {showLog ? "Show Image" : "Show Log"}
            </Modal.GhostButton>
          ) : null}
        </div>
        <div className={css.footerRight}>
          {native ? exportFile && (
            <Modal.PrimaryButton disabled={!compiled} onClick={() => { void savePdf(); }}>Save PDF…</Modal.PrimaryButton>
          ) : (
            <>
              {showOpenInNewTab ? (
                <Modal.SecondaryButton disabled={!imageUrl} onClick={() => { if (imageUrl) openPictureTab(imageUrl); }}>
                  Open in New Tab
                </Modal.SecondaryButton>
              ) : null}
              <Modal.PrimaryButton disabled={!imageUrl} onClick={downloadSvg}>Download SVG</Modal.PrimaryButton>
            </>
          )}
        </div>
      </Modal.Footer>
    </Modal>
  );
}
