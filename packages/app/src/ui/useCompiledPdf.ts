import { useCallback, useEffect, useState } from "react";
import { openPdfDocument, type PdfDocument } from "../pdf-asset-rasterizer";
import type { DocumentFileRef } from "../store/types";

export function sourceDirectoryFromFileRef(fileRef: DocumentFileRef | null): string | null {
  const path = fileRef?.provider === "desktop-fs" && typeof fileRef.path === "string" ? fileRef.path.trim() : "";
  const separator = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  if (separator < 0) return null;
  // Keep the separator for a file at the root of a drive.
  const isRoot = separator === 0 || (separator === 2 && path[1] === ":");
  return path.slice(0, isRoot ? separator + 1 : separator);
}

/** Keep a parsed document across log toggles and release even a late result on close. */
export function useCompiledPdf(bytes: Uint8Array | undefined) {
  const [pdf, setPdf] = useState<PdfDocument | null>(null);
  const [renderError, setRenderError] = useState<string | null>(null);
  const onRenderError = useCallback((message: string) => { setRenderError(message); }, []);

  useEffect(() => {
    setRenderError(null);
    if (!bytes) return;
    let cancelled = false;
    let opened: PdfDocument | null = null;
    openPdfDocument(bytes).then((document) => {
      if (cancelled) {
        void document.loadingTask.destroy();
        return;
      }
      opened = document;
      setPdf(document);
    }, (error: unknown) => {
      if (!cancelled) setRenderError(error instanceof Error ? error.message : String(error));
    });
    return () => {
      cancelled = true;
      setPdf(null);
      if (opened) void opened.loadingTask.destroy();
    };
  }, [bytes]);

  return { pdf, renderError, onRenderError };
}
