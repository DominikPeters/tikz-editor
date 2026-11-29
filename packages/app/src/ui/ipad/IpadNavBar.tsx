import { useCallback, useState } from "react";
import {
  RiArrowDownSLine,
  RiArrowGoBackLine,
  RiArrowGoForwardLine,
  RiCodeLine,
  RiFunctionLine,
  RiLayoutLeftLine,
  RiLayoutRightLine,
  RiMoreLine,
  RiPlayLargeLine,
  RiShareForwardLine
} from "@remixicon/react";
import { useShallow } from "zustand/react/shallow";
import { APP_MENU_COMMAND_IDS, type AppMenuCommandId } from "../../app-menu";
import { useEditorStore } from "../../store/store";
import type { EditorCommandRuntime } from "../editor-command-runtime";
import { requestSourceAccessoryCommand, type SourceEditorHistoryState } from "../source-sync";
import { IpadMenu, IpadMenuItem, IpadMenuSeparator, IpadPopover } from "./IpadPopover";
import css from "./IpadNavBar.module.css";
import { useSinglePagePoster } from "../../presentation/poster-mode";

type NavPopoverId = "title" | "share" | "more";

export type IpadNavBarProps = {
  commandRuntime: EditorCommandRuntime;
  onRequestCloseDocument: (documentId: string) => void;
  documentsOpen: boolean;
  onShowDocuments: () => void;
  showSourcePanel: boolean;
  onToggleSource: () => void;
  sourceToggleEnabled: boolean;
  inspectorOpen: boolean;
  onToggleInspector: () => void;
  inspectorToggleEnabled: boolean;
  /** "Slides" for a deck, "Figures" for several pictures; null hides the navigator toggle. */
  navigatorLabel: "Slides" | "Figures" | null;
  showFiguresPanel: boolean;
  onToggleFigures: () => void;
  /** Set while the source editor is the surface being edited: Undo and Redo then act on its typing history. */
  sourceHistory: SourceEditorHistoryState | null;
  updateChip?: { version: string; onClick: () => void } | null;
};

export function IpadNavBar({
  commandRuntime,
  onRequestCloseDocument,
  documentsOpen,
  onShowDocuments,
  showSourcePanel,
  onToggleSource,
  sourceToggleEnabled,
  inspectorOpen,
  onToggleInspector,
  inspectorToggleEnabled,
  navigatorLabel,
  showFiguresPanel,
  onToggleFigures,
  sourceHistory,
  updateChip = null
}: IpadNavBarProps) {
  const [openPopover, setOpenPopover] = useState<NavPopoverId | null>(null);
  const { documents, activeDocumentId, deck } = useEditorStore(useShallow((s) => ({
    documents: s.documents,
    activeDocumentId: s.activeDocumentId,
    deck: s.documentKind === "beamer"
  })));
  const activeDocument = documents[activeDocumentId] ?? null;
  const poster = useSinglePagePoster();
  const presentable = deck && !poster;

  const closePopover = useCallback(() => { setOpenPopover(null); }, []);
  const togglePopover = useCallback((id: NavPopoverId) => {
    setOpenPopover((current) => (current === id ? null : id));
  }, []);

  const runCommand = useCallback((commandId: AppMenuCommandId) => {
    setOpenPopover(null);
    commandRuntime.runCommand(commandId, "platform");
  }, [commandRuntime]);

  const commandEnabled = useCallback((commandId: AppMenuCommandId): boolean => {
    return commandRuntime.bindings[commandId].enabled === true;
  }, [commandRuntime]);

  const commandChecked = useCallback((commandId: AppMenuCommandId): boolean => {
    return commandRuntime.bindings[commandId].checked === true;
  }, [commandRuntime]);

  return (
    <header className={css.navBar} data-select="chrome" data-testid="ipad-nav-bar">
      <div className={[css.cluster, css.clusterLeading].join(" ")}>
        <button
          type="button"
          className={[css.iconButton, documentsOpen ? css.iconButtonActive : ""].filter(Boolean).join(" ")}
          aria-label="Documents"
          title="Documents"
          aria-haspopup="dialog"
          aria-expanded={documentsOpen}
          onClick={() => {
            closePopover();
            onShowDocuments();
          }}
          data-testid="ipad-documents-button"
        >
          <RiFunctionLine size={22} aria-hidden />
        </button>
        <button
          type="button"
          className={[css.iconButton, showSourcePanel ? css.iconButtonActive : ""].filter(Boolean).join(" ")}
          aria-label="Source"
          title="Source"
          aria-pressed={showSourcePanel}
          disabled={!sourceToggleEnabled}
          onClick={onToggleSource}
          data-testid="ipad-source-toggle"
        >
          <RiCodeLine size={21} aria-hidden />
        </button>
        {navigatorLabel ? (
          <button
            type="button"
            className={[css.iconButton, showFiguresPanel ? css.iconButtonActive : ""].filter(Boolean).join(" ")}
            aria-label={navigatorLabel}
            title={navigatorLabel}
            aria-pressed={showFiguresPanel}
            onClick={() => {
              closePopover();
              onToggleFigures();
            }}
            data-testid="ipad-navigator-toggle"
          >
            <RiLayoutLeftLine size={21} aria-hidden />
          </button>
        ) : null}
      </div>

      <div className={css.titleCluster}>
        <IpadPopover
          open={openPopover === "title"}
          onClose={closePopover}
          align="center"
          ariaLabel="Document menu"
          testId="ipad-title-popover"
          trigger={
            <button
              type="button"
              className={css.titleButton}
              aria-haspopup="dialog"
              aria-expanded={openPopover === "title"}
              onClick={() => { togglePopover("title"); }}
              data-testid="ipad-title-button"
            >
              <span className={css.titleText}>{activeDocument?.title ?? "Untitled"}</span>
              {activeDocument?.dirty ? <span className={css.dirtyDot} aria-label="Unsaved changes" /> : null}
              <RiArrowDownSLine size={16} className={css.titleChevron} aria-hidden />
            </button>
          }
        >
          <IpadMenu ariaLabel="Document menu">
            <IpadMenuItem
              label="Save"
              disabled={!commandEnabled(APP_MENU_COMMAND_IDS.SAVE_DOCUMENT)}
              onSelect={() => { runCommand(APP_MENU_COMMAND_IDS.SAVE_DOCUMENT); }}
            />
            <IpadMenuItem
              label="Save As…"
              disabled={!commandEnabled(APP_MENU_COMMAND_IDS.SAVE_DOCUMENT_AS)}
              onSelect={() => { runCommand(APP_MENU_COMMAND_IDS.SAVE_DOCUMENT_AS); }}
            />
            {commandEnabled(APP_MENU_COMMAND_IDS.SHOW_COMPILED_PICTURE) ? <>
              <IpadMenuSeparator />
              <IpadMenuItem
                label="Show Compiled Picture"
                onSelect={() => { runCommand(APP_MENU_COMMAND_IDS.SHOW_COMPILED_PICTURE); }}
              />
            </> : null}
            <IpadMenuSeparator />
            <IpadMenuItem
              label="Close Document"
              onSelect={() => {
                closePopover();
                onRequestCloseDocument(activeDocumentId);
              }}
            />
          </IpadMenu>
        </IpadPopover>
      </div>

      <div className={[css.cluster, css.clusterTrailing].join(" ")}>
        <button
          type="button"
          className={css.iconButton}
          aria-label="Undo"
          title="Undo"
          disabled={sourceHistory ? !sourceHistory.canUndo : !commandEnabled(APP_MENU_COMMAND_IDS.UNDO)}
          // Keep focus (and the software keyboard) in the source editor.
          onMouseDown={(event) => { event.preventDefault(); }}
          onClick={() => {
            if (sourceHistory) {
              requestSourceAccessoryCommand({ command: "undo" });
            } else {
              runCommand(APP_MENU_COMMAND_IDS.UNDO);
            }
          }}
          data-testid="ipad-undo-button"
        >
          <RiArrowGoBackLine size={21} aria-hidden />
        </button>
        <button
          type="button"
          className={css.iconButton}
          aria-label="Redo"
          title="Redo"
          disabled={sourceHistory ? !sourceHistory.canRedo : !commandEnabled(APP_MENU_COMMAND_IDS.REDO)}
          onMouseDown={(event) => { event.preventDefault(); }}
          onClick={() => {
            if (sourceHistory) {
              requestSourceAccessoryCommand({ command: "redo" });
            } else {
              runCommand(APP_MENU_COMMAND_IDS.REDO);
            }
          }}
          data-testid="ipad-redo-button"
        >
          <RiArrowGoForwardLine size={21} aria-hidden />
        </button>
        {presentable ? (
          <button
            type="button"
            className={css.iconButton}
            aria-label="Play"
            title="Play"
            disabled={!commandEnabled(APP_MENU_COMMAND_IDS.PRESENT_CURRENT)}
            onClick={() => { runCommand(APP_MENU_COMMAND_IDS.PRESENT_CURRENT); }}
            data-testid="ipad-play-button"
          >
            <RiPlayLargeLine size={21} aria-hidden />
          </button>
        ) : null}
        <button
          type="button"
          className={[css.iconButton, inspectorOpen ? css.iconButtonActive : ""].filter(Boolean).join(" ")}
          aria-label="Inspector"
          title="Inspector"
          aria-pressed={inspectorOpen}
          disabled={!inspectorToggleEnabled}
          onClick={onToggleInspector}
          data-testid="ipad-inspector-toggle"
        >
          <RiLayoutRightLine size={21} aria-hidden />
        </button>
        <IpadPopover
          open={openPopover === "share"}
          onClose={closePopover}
          align="end"
          ariaLabel="Share and export"
          testId="ipad-share-popover"
          trigger={
            <button
              type="button"
              className={[css.iconButton, openPopover === "share" ? css.iconButtonActive : ""].filter(Boolean).join(" ")}
              aria-label="Share"
              title="Share"
              aria-haspopup="dialog"
              aria-expanded={openPopover === "share"}
              onClick={() => { togglePopover("share"); }}
              data-testid="ipad-share-button"
            >
              <RiShareForwardLine size={21} aria-hidden />
            </button>
          }
        >
          <IpadMenu ariaLabel="Share and export">
            <IpadMenuItem
              label="Copy SVG"
              disabled={!commandEnabled(APP_MENU_COMMAND_IDS.EXPORT_SVG_COPY)}
              onSelect={() => { runCommand(APP_MENU_COMMAND_IDS.EXPORT_SVG_COPY); }}
            />
            <IpadMenuSeparator />
            <IpadMenuItem
              label="Share SVG…"
              disabled={!commandEnabled(APP_MENU_COMMAND_IDS.EXPORT_SVG_DOWNLOAD)}
              onSelect={() => { runCommand(APP_MENU_COMMAND_IDS.EXPORT_SVG_DOWNLOAD); }}
            />
            <IpadMenuItem
              label="Share PDF…"
              disabled={!commandEnabled(APP_MENU_COMMAND_IDS.EXPORT_PDF_DOWNLOAD)}
              onSelect={() => { runCommand(APP_MENU_COMMAND_IDS.EXPORT_PDF_DOWNLOAD); }}
            />
            <IpadMenuItem
              label="Share PNG…"
              disabled={!commandEnabled(APP_MENU_COMMAND_IDS.EXPORT_PNG_DOWNLOAD)}
              onSelect={() => { runCommand(APP_MENU_COMMAND_IDS.EXPORT_PNG_DOWNLOAD); }}
            />
            <IpadMenuItem
              label="Share LaTeX…"
              disabled={!commandEnabled(APP_MENU_COMMAND_IDS.EXPORT_STANDALONE_LATEX_DOWNLOAD)}
              onSelect={() => { runCommand(APP_MENU_COMMAND_IDS.EXPORT_STANDALONE_LATEX_DOWNLOAD); }}
            />
          </IpadMenu>
        </IpadPopover>
        <IpadPopover
          open={openPopover === "more"}
          onClose={closePopover}
          align="end"
          ariaLabel="More"
          testId="ipad-more-popover"
          trigger={
            <button
              type="button"
              className={[css.iconButton, openPopover === "more" ? css.iconButtonActive : ""].filter(Boolean).join(" ")}
              aria-label="More"
              title="More"
              aria-haspopup="dialog"
              aria-expanded={openPopover === "more"}
              onClick={() => { togglePopover("more"); }}
              data-testid="ipad-more-button"
            >
              <RiMoreLine size={21} aria-hidden />
            </button>
          }
        >
          <IpadMenu ariaLabel="More">
            {presentable ? (
              <>
                <IpadMenuItem
                  label="Play from Beginning"
                  disabled={!commandEnabled(APP_MENU_COMMAND_IDS.PRESENT_BEGINNING)}
                  onSelect={() => { runCommand(APP_MENU_COMMAND_IDS.PRESENT_BEGINNING); }}
                />
                <IpadMenuItem
                  label="Rehearse"
                  disabled={!commandEnabled(APP_MENU_COMMAND_IDS.PRESENT_REHEARSE)}
                  onSelect={() => { runCommand(APP_MENU_COMMAND_IDS.PRESENT_REHEARSE); }}
                />
                <IpadMenuSeparator />
              </>
            ) : null}
            <IpadMenuItem
              label="Show Grid"
              checked={commandChecked(APP_MENU_COMMAND_IDS.TOGGLE_GRID)}
              disabled={!commandEnabled(APP_MENU_COMMAND_IDS.TOGGLE_GRID)}
              onSelect={() => { runCommand(APP_MENU_COMMAND_IDS.TOGGLE_GRID); }}
            />
            <IpadMenuItem
              label="Show Rulers"
              checked={commandChecked(APP_MENU_COMMAND_IDS.TOGGLE_RULERS)}
              disabled={!commandEnabled(APP_MENU_COMMAND_IDS.TOGGLE_RULERS)}
              onSelect={() => { runCommand(APP_MENU_COMMAND_IDS.TOGGLE_RULERS); }}
            />
            <IpadMenuSeparator />
            <IpadMenuItem
              label="Import Ipe…"
              disabled={!commandEnabled(APP_MENU_COMMAND_IDS.IMPORT_IPE)}
              onSelect={() => { runCommand(APP_MENU_COMMAND_IDS.IMPORT_IPE); }}
            />
            <IpadMenuItem
              label="Import PowerPoint…"
              disabled={!commandEnabled(APP_MENU_COMMAND_IDS.IMPORT_POWERPOINT)}
              onSelect={() => { runCommand(APP_MENU_COMMAND_IDS.IMPORT_POWERPOINT); }}
            />
            <IpadMenuItem
              label="Import SVG…"
              disabled={!commandEnabled(APP_MENU_COMMAND_IDS.IMPORT_SVG)}
              onSelect={() => { runCommand(APP_MENU_COMMAND_IDS.IMPORT_SVG); }}
            />
            <IpadMenuSeparator />
            <IpadMenuItem
              label="Settings…"
              disabled={!commandEnabled(APP_MENU_COMMAND_IDS.OPEN_SETTINGS)}
              onSelect={() => { runCommand(APP_MENU_COMMAND_IDS.OPEN_SETTINGS); }}
            />
          </IpadMenu>
        </IpadPopover>
        {updateChip ? (
          <button type="button" className={css.updateButton} onClick={updateChip.onClick}>
            {updateChip.version}
          </button>
        ) : null}
      </div>
    </header>
  );
}
