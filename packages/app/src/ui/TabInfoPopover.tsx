import { useEffect, useRef, type CSSProperties, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { DocumentSession } from "../store/types";
import { documentKindForSource } from "../store/workspace-state";
import { getActiveEditorPlatform } from "../platform/current";
import { useSettingsStore } from "../settings/useSettingsStore";
import { useEditorStore } from "../store/store";
import { posterPageMode } from "../presentation/poster-mode";
import menuCss from "./AppMenuBar.module.css";
import css from "./TabStrip.module.css";

function kindLabel(doc: DocumentSession, poster: ReturnType<typeof posterPageMode>): string {
  if (documentKindForSource(doc.source) !== "beamer") return "TikZ drawing";
  if (poster === "poster") return "Beamer poster";
  if (poster === "pages") return "Beamer poster, several pages";
  return "Beamer presentation";
}

function location(doc: DocumentSession): string {
  const ref = doc.fileRef;
  if (!ref || ref.kind === "virtual") return "Not saved to a file";
  if (ref.path) return ref.path;
  return ref.provider === "browser-fsa" ? "Browser file access" : "Opened in the browser";
}

/** The file behind a tab: what it is, where it lives, and whether it is saved. */
export function TabInfoPopover({ doc, anchorRef, onClose }: {
  doc: DocumentSession;
  anchorRef: RefObject<HTMLElement | null>;
  onClose: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const uiFontSizePx = useSettingsStore(state => state.settings.general.uiFontSizePx);
  const poster = useEditorStore(state => state.activeDocumentId === doc.id ? posterPageMode(state) : null);
  const platform = getActiveEditorPlatform();
  const path = doc.fileRef?.kind === "file" ? doc.fileRef.path ?? null : null;
  const copy = platform.clipboard?.writeText ?? ((text: string) => navigator.clipboard.writeText(text));
  const reveal = platform.window?.revealPath ?? null;
  useEffect(() => {
    const close = (event: PointerEvent) => {
      const target = event.target instanceof Node ? event.target : null;
      if (!ref.current?.contains(target) && !anchorRef.current?.contains(target)) onClose();
    };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", escape);
    return () => { window.removeEventListener("pointerdown", close); window.removeEventListener("keydown", escape); };
  }, [anchorRef, onClose]);
  const rect = anchorRef.current?.getBoundingClientRect();
  const style = {
    position: "fixed",
    top: (rect?.bottom ?? 0) + 4,
    left: Math.max(8, Math.min((rect?.right ?? 0) - 300, window.innerWidth - 308)),
    "--app-ui-scale": uiFontSizePx / 11
  } as CSSProperties;
  const status = doc.externalChangeStatus !== "none" ? "Changed on disk" : doc.dirty ? "Edited" : path ? "Saved" : "Not saved";
  const item = [menuCss.item, menuCss.itemNoCheck].join(" ");
  return createPortal(
    <div ref={ref} className={[menuCss.popup, css.info].join(" ")} style={style} role="dialog" aria-label={`About ${doc.title}`} data-testid="tab-info" data-select="chrome">
      <div className={css.infoTitle}>{doc.title}</div>
      <dl className={css.infoRows}>
        <dt>Kind</dt><dd>{kindLabel(doc, poster)}</dd>
        <dt>Location</dt><dd className={css.infoPath} data-select="text" data-testid="tab-info-location">{location(doc)}</dd>
        <dt>Status</dt><dd>{status}</dd>
      </dl>
      {path ? <>
        <div className={menuCss.separator} role="separator" />
        <button type="button" className={item} onClick={() => { void copy(path); onClose(); }}>Copy Path</button>
        {reveal ? <button type="button" className={item} onClick={() => { void reveal(path); onClose(); }}>Show in Finder</button> : null}
      </> : null}
    </div>,
    document.body
  );
}
