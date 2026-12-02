import { useEffect, useMemo, useState, type ReactNode } from "react";
import { RiDownloadCloudLine } from "@remixicon/react";
import { useProjectNamedColorSwatches } from "../colors/project-named-colors";
import { useEditorStore } from "../store/store";
import { getActiveEditorPlatform } from "../platform/current";
import { NODE_SHAPE_OPTIONS } from "@tikz-editor/core/edit/inspector";
import { ColorPicker, cssColorForToken } from "./ColorPicker";
import { getToolCapabilityStatus } from "./capabilities";
import { RenderedTooltip } from "./RenderedTooltip";
import {
  resolveToolbarToolMode,
  TOOL_BUTTONS,
  TOOL_COLOR_OPTIONS,
  CaretDownIcon,
  ChartIcon,
  type ToolPopupKind
} from "./tool-config";
import { SCIENTIFIC_MATRIX_PRESETS, type ScientificMatrixPreset } from "@tikz-editor/core/edit/scientific-matrix";
import { CHART_KINDS } from "@tikz-editor/core/edit/pgfplots/chart-kinds";
import { CHART_KIND_COMMAND_IDS } from "../app-menu/chart-menu";
import type { AppMenuCommandId } from "../app-menu";
import { GENERATED_CHART_KIND_PREVIEWS } from "./examples/generated-chart-kind-previews";
import { GENERATED_NODE_SHAPE_PREVIEWS } from "./generated-node-shape-previews";
import { ToolbarToolPopup, ToolbarPopupSection, ToolbarPopupVisualChoiceGrid } from "./ToolbarToolPopup";
import popupCss from "./ToolbarToolPopup.module.css";
import type { ToolMode } from "../store/types";
import { isMacLikePlatform } from "./key-labels";
import css from "./Toolbar.module.css";
import { parseDocumentRootId } from "@tikz-editor/core/document/root-id";
import { NewSlideButton } from "../presentation/NewSlideButton";
import { PresentationToolbar } from "../presentation/PresentationToolbar";

const SHAPE_POPUP_CHOICES = NODE_SHAPE_OPTIONS.map((option) => ({
  id: option.value,
  label: option.label,
  previewSvg: GENERATED_NODE_SHAPE_PREVIEWS[option.value] ?? null
}));

/** The chart gallery: one entry per chart kind, with its template as the editor renders it. */
const CHART_POPUP_CHOICES = CHART_KINDS.map((kind) => ({
  id: kind.id,
  label: kind.label,
  previewSvg: GENERATED_CHART_KIND_PREVIEWS[kind.id]?.svg ?? null
}));

type ToolbarProps = {
  onPresentationOptions: () => void;
  /** Runs an app command (the chart gallery runs the Insert > Chart commands). */
  onRunCommand?: (commandId: AppMenuCommandId) => void;
  /** The in-app menu bar, when it shares the toolbar row (Windows). */
  menuBar?: ReactNode;
  updateChip?: {
    version: string;
    onClick: () => void;
  } | null;
};

export function Toolbar({ updateChip = null, onPresentationOptions, onRunCommand, menuBar = null }: ToolbarProps) {
  const documentId = useEditorStore(s => s.activeDocumentId);
  const drawingSurface = useEditorStore(s => s.documentKind !== "beamer" || parseDocumentRootId(s.activeRootId ?? "") != null);
  const toolMode = useEditorStore((s) => s.toolMode);
  const bucketFillColor = useEditorStore((s) => s.bucketFillColor);
  const selectedAddShape = useEditorStore((s) => s.selectedAddShape);
  const selectedAddMatrixRows = useEditorStore((s) => s.selectedAddMatrixRows);
  const selectedAddMatrixColumns = useEditorStore((s) => s.selectedAddMatrixColumns);
  const dispatch = useEditorStore((s) => s.dispatch);
  const projectNamedColorSwatches = useProjectNamedColorSwatches();
  const namedColorLookup = useMemo(
    () => new Map(projectNamedColorSwatches.map((swatch) => [swatch.token, swatch.cssColor] as const)),
    [projectNamedColorSwatches]
  );
  const [openPopupMode, setOpenPopupMode] = useState<ToolMode | null>(null);
  const [chartPopupOpen, setChartPopupOpen] = useState(false);
  const [bucketPopupClosePending, setBucketPopupClosePending] = useState(false);
  const [matrixStyle, setMatrixStyle] = useState<ScientificMatrixPreset | "plain">("plain");
  const [matrixHoverSize, setMatrixHoverSize] = useState<{ rows: number; columns: number } | null>(null);
  const matrixPreviewRows = matrixStyle === "row-vector" ? 1 : matrixHoverSize?.rows ?? selectedAddMatrixRows;
  const matrixPreviewColumns = matrixHoverSize?.columns ?? selectedAddMatrixColumns;
  const isDesktop = getActiveEditorPlatform().id.startsWith("desktop");
  const isMacDesktop = isDesktop && isMacLikePlatform();
  const showAppTitle = !isDesktop;
  // Drawing tools operate directly on slides and on standalone pictures.
  useEffect(() => {
    if (!drawingSurface && toolMode !== "select" && toolMode !== "magnify") dispatch({ type: "SET_TOOL_MODE", mode: "select" });
  }, [drawingSurface, toolMode, dispatch]);
  useEffect(() => { setOpenPopupMode(null); }, [documentId]);

  // Close popup when tool mode changes (unless it's a popup that can be used independently)
  useEffect(() => {
    if (openPopupMode && openPopupMode !== "addShape" && openPopupMode !== "addBucket" && openPopupMode !== "addMatrix" && openPopupMode !== toolMode) {
      setOpenPopupMode(null);
    }
  }, [openPopupMode, toolMode]);

  useEffect(() => {
    if (openPopupMode !== "addBucket" && bucketPopupClosePending) {
      setBucketPopupClosePending(false);
    }
  }, [bucketPopupClosePending, openPopupMode]);

  useEffect(() => {
    if (openPopupMode !== "addBucket" || !bucketPopupClosePending) {
      return;
    }

    function onPointerUp(): void {
      setBucketPopupClosePending(false);
      setOpenPopupMode(null);
    }

    window.addEventListener("pointerup", onPointerUp);
    return () => { window.removeEventListener("pointerup", onPointerUp); };
  }, [bucketPopupClosePending, openPopupMode]);

  const closeBucketPopup = () => {
    setBucketPopupClosePending(false);
    setOpenPopupMode(null);
  };

  const renderPopup = (popupKind: ToolPopupKind) => {
    if (popupKind === "bucket-color") {
      return (
        <ToolbarPopupSection title="Bucket Color">
          <ColorPicker
            ariaLabel="Bucket fill color"
            value={bucketFillColor}
            syntaxValue={bucketFillColor}
            options={TOOL_COLOR_OPTIONS}
            namedColorSwatches={projectNamedColorSwatches}
            onChange={(nextValue) => {
              dispatch({ type: "SET_BUCKET_FILL_COLOR", value: nextValue });
              // Auto-activate bucket tool after selecting a color
              dispatch({ type: "SET_TOOL_MODE", mode: "addBucket" });
              setBucketPopupClosePending(true);
            }}
          />
        </ToolbarPopupSection>
      );
    }
    if (popupKind === "shape-picker") {
      return (
        <ToolbarPopupSection title="Shape">
          <ToolbarPopupVisualChoiceGrid
            choices={SHAPE_POPUP_CHOICES}
            selectedId={selectedAddShape}
            onSelect={(id) => {
              const shape = NODE_SHAPE_OPTIONS.find(option => option.value === id);
              if (!shape) return;
              dispatch({ type: "SET_ADD_SHAPE_PRESET", value: shape.value });
              // Activate the shape tool and close popup
              dispatch({ type: "SET_TOOL_MODE", mode: "addShape" });
              setOpenPopupMode(null);
            }}
            testIdPrefix="toolbar-shape-choice"
          />
        </ToolbarPopupSection>
      );
    }
    {
      const maxColumns = 10;
      const maxRows = matrixStyle === "row-vector" ? 1 : 8;
      const isSelected = (row: number, column: number): boolean =>
        row <= matrixPreviewRows && column <= matrixPreviewColumns;
      return (
        <ToolbarPopupSection title={`Insert Matrix (${matrixPreviewColumns} x ${matrixPreviewRows})`}>
          <label>
            Style{" "}
            <select
              aria-label="Matrix style"
              value={matrixStyle}
              onChange={(event) => {
                setMatrixStyle(SCIENTIFIC_MATRIX_PRESETS.find((preset) => preset.id === event.target.value)?.id ?? "plain");
              }}
            >
              <option value="plain">Plain</option>
              {SCIENTIFIC_MATRIX_PRESETS.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
            </select>
          </label>
          <div
            className={popupCss.matrixPicker}
            data-testid="toolbar-matrix-picker-grid"
            onMouseLeave={() => { setMatrixHoverSize(null); }}
          >
            {Array.from({ length: maxRows }, (_, rowIndex) => rowIndex + 1).map((row) => (
              <div key={row} className={popupCss.matrixPickerRow}>
                {Array.from({ length: maxColumns }, (_, columnIndex) => columnIndex + 1).map((column) => (
                  <button
                    key={`${row}-${column}`}
                    type="button"
                    className={[
                      popupCss.matrixPickerCell,
                      isSelected(row, column) ? popupCss.matrixPickerCellSelected : ""
                    ].filter(Boolean).join(" ")}
                    onMouseEnter={() => { setMatrixHoverSize({ rows: row, columns: column }); }}
                    onFocus={() => { setMatrixHoverSize({ rows: row, columns: column }); }}
                    onClick={() => {
                      dispatch({
                        type: "SET_ADD_MATRIX_PRESET", rows: matrixStyle === "row-vector" ? 1 : row, columns: column,
                        ...(matrixStyle === "plain" ? {} : { preset: matrixStyle })
                      });
                      dispatch({ type: "SET_TOOL_MODE", mode: "addMatrix" });
                      setMatrixHoverSize(null);
                      setOpenPopupMode(null);
                    }}
                    data-testid={`toolbar-matrix-picker-cell-${row}-${column}`}
                    aria-label={`${row} rows by ${column} columns`}
                    aria-selected={isSelected(row, column)}
                  />
                ))}
              </div>
            ))}
          </div>
        </ToolbarPopupSection>
      );
    }
  };

  const renderBucketButton = () => {
    const mode = "addBucket" as const;
    const toolDef = TOOL_BUTTONS.find((b) => b.mode === mode);
    if (!toolDef) throw new Error(`Missing tool definition for ${mode}`);
    const capability = getToolCapabilityStatus(mode);
    const unsupported = capability.status === "unsupported";
    const buttonTitle = unsupported
      ? `${toolDef.title}\n${capability.reason}`
      : toolDef.title;
    const Icon = toolDef.icon;
    const isActive = toolMode === mode;

    const bucketFillColorCss = cssColorForToken(bucketFillColor, namedColorLookup) ?? "transparent";

    return (
      <ToolbarToolPopup
        key={mode}
        open={openPopupMode === mode}
        onClose={closeBucketPopup}
        popup={renderPopup("bucket-color")}
        popupTestId="toolbar-tool-popup-addBucket"
        popupClassName={popupCss.bucketColorPopup ?? ""}
      >
        <div className={css.splitButton}>
          <RenderedTooltip content={buttonTitle}>
            <button
              type="button"
              className={[css.btn, css.splitButtonMain, isActive ? css.btnActive : ""].filter(Boolean).join(" ")}
              aria-label={toolDef.label}
              disabled={unsupported}
              onClick={() => {
                dispatch({ type: "SET_TOOL_MODE", mode: isActive ? "select" : mode });
                closeBucketPopup();
              }}
            >
              <Icon size={18} />
              <div
                className={css.bucketColorIndicator}
                style={{ backgroundColor: bucketFillColorCss }}
              />
            </button>
          </RenderedTooltip>
          <RenderedTooltip content="Choose bucket color">
            <button
              type="button"
              className={[css.btn, css.splitButtonCaret, isActive ? css.btnActive : ""].filter(Boolean).join(" ")}
              aria-label="Choose bucket color"
              aria-haspopup="dialog"
              aria-expanded={openPopupMode === mode}
              disabled={unsupported}
              data-testid="toolbar-bucket-color-caret"
              onClick={(e) => {
                e.stopPropagation();
                setOpenPopupMode((current) => (current === mode ? null : mode));
              }}
            >
              <CaretDownIcon size={8} />
            </button>
          </RenderedTooltip>
        </div>
      </ToolbarToolPopup>
    );
  };

  const renderShapeButton = () => {
    const mode = "addShape" as const;
    const toolDef = TOOL_BUTTONS.find((b) => b.mode === mode);
    if (!toolDef) throw new Error(`Missing tool definition for ${mode}`);
    const capability = getToolCapabilityStatus(mode);
    const unsupported = capability.status === "unsupported";
    const buttonTitle = unsupported
      ? `${toolDef.title}\n${capability.reason}`
      : toolDef.title;
    const Icon = toolDef.icon;
    const isActive = toolMode === mode;

    return (
      <ToolbarToolPopup
        key={mode}
        open={openPopupMode === mode}
        onClose={() => { setOpenPopupMode(null); }}
        popup={renderPopup("shape-picker")}
        popupTestId="toolbar-tool-popup-addShape"
      >
        <RenderedTooltip content={buttonTitle}>
          <button
            type="button"
            className={[css.btn, isActive ? css.btnActive : ""].filter(Boolean).join(" ")}
            aria-label={toolDef.label}
            aria-haspopup="dialog"
            aria-expanded={openPopupMode === mode}
            disabled={unsupported}
            onClick={() => {
              // Just open the popup, don't activate the tool
              setOpenPopupMode((current) => (current === mode ? null : mode));
            }}
          >
            <Icon size={18} />
          </button>
        </RenderedTooltip>
      </ToolbarToolPopup>
    );
  };

  const renderMatrixButton = () => {
    const mode = "addMatrix" as const;
    const toolDef = TOOL_BUTTONS.find((b) => b.mode === mode);
    if (!toolDef) throw new Error(`Missing tool definition for ${mode}`);
    const capability = getToolCapabilityStatus(mode);
    const unsupported = capability.status === "unsupported";
    const buttonTitle = unsupported
      ? `${toolDef.title}\n${capability.reason}`
      : toolDef.title;
    const Icon = toolDef.icon;
    const isActive = toolMode === mode;

    return (
      <ToolbarToolPopup
        key={mode}
        open={openPopupMode === mode}
        onClose={() => {
          setOpenPopupMode(null);
          setMatrixHoverSize(null);
        }}
        popup={renderPopup("matrix-picker")}
        popupTestId="toolbar-tool-popup-addMatrix"
      >
        <RenderedTooltip content={buttonTitle}>
          <button
            type="button"
            className={[css.btn, isActive ? css.btnActive : ""].filter(Boolean).join(" ")}
            aria-label={toolDef.label}
            aria-haspopup="dialog"
            aria-expanded={openPopupMode === mode}
            disabled={unsupported}
            onClick={() => {
              setMatrixHoverSize(null);
              setOpenPopupMode((current) => (current === mode ? null : mode));
            }}
          >
            <Icon size={18} />
          </button>
        </RenderedTooltip>
      </ToolbarToolPopup>
    );
  };

  // Insert Chart: not a tool mode; the gallery runs the same commands as Insert > Chart.
  const renderChartButton = () => (
    <ToolbarToolPopup
      key="insert-chart"
      open={chartPopupOpen}
      onClose={() => { setChartPopupOpen(false); }}
      popup={(
        <ToolbarPopupSection title="Insert Chart">
          <ToolbarPopupVisualChoiceGrid
            choices={CHART_POPUP_CHOICES}
            selectedId=""
            ariaLabel="Chart types"
            className={popupCss.chartChoiceGrid ?? ""}
            onSelect={(id) => {
              const kind = CHART_KINDS.find((candidate) => candidate.id === id);
              if (kind) onRunCommand?.(CHART_KIND_COMMAND_IDS[kind.id]);
              setChartPopupOpen(false);
            }}
            testIdPrefix="toolbar-chart-choice"
          />
        </ToolbarPopupSection>
      )}
      popupTestId="toolbar-tool-popup-insertChart"
    >
      <RenderedTooltip content="Chart">
        <button
          type="button"
          className={css.btn}
          aria-label="Chart"
          aria-haspopup="dialog"
          aria-expanded={chartPopupOpen}
          disabled={!onRunCommand}
          data-testid="toolbar-insert-chart"
          onClick={() => {
            setOpenPopupMode(null);
            setChartPopupOpen((current) => !current);
          }}
        >
          <ChartIcon size={18} />
        </button>
      </RenderedTooltip>
    </ToolbarToolPopup>
  );

  const renderStandardButton = (toolDef: (typeof TOOL_BUTTONS)[number]) => {
    const { mode, label, title, icon: Icon } = toolDef;
    const capability = getToolCapabilityStatus(mode);
    const unsupported = capability.status === "unsupported";
    const buttonTitle = unsupported
      ? `${title}\n${capability.reason}`
      : title;
    const nextMode = resolveToolbarToolMode(toolMode, mode);
    const isActive = toolMode === mode;

    return (
      <RenderedTooltip key={mode} content={buttonTitle}>
        <button
          type="button"
          className={[css.btn, isActive ? css.btnActive : ""].filter(Boolean).join(" ")}
          aria-label={label}
          disabled={unsupported}
          onClick={() => {
            dispatch({ type: "SET_TOOL_MODE", mode: nextMode });
            setOpenPopupMode(null);
          }}
        >
          <Icon size={18} />
        </button>
      </RenderedTooltip>
    );
  };

  return (
    <div className={`${css.toolbar}${isMacDesktop ? ` ${css.toolbarDesktop}` : ""}`} data-tauri-drag-region data-select="chrome">
      {menuBar ? (
        <>
          {menuBar}
          <div className={css.separator} />
        </>
      ) : null}
      {showAppTitle ? (
        <>
          <span className={css.title}>
            TikZ Editor <span className={css.titleQualifier}>Web</span>
          </span>
          <div className={css.separator} />
        </>
      ) : null}

      <div className={css.group}>
        <NewSlideButton />
        {TOOL_BUTTONS.flatMap((toolDef) => {
          const separator = toolDef.separatorBefore ? <div key={`sep-${toolDef.mode}`} className={css.separator} /> : null;
          // Special handling for bucket and shape buttons
          let button;
          if (toolDef.mode === "addBucket") {
            button = renderBucketButton();
          } else if (toolDef.mode === "addMatrix") {
            return [...(separator ? [separator] : []), renderMatrixButton(), renderChartButton()];
          } else if (toolDef.mode === "addShape") {
            button = renderShapeButton();
          } else {
            button = renderStandardButton(toolDef);
          }
          return separator ? [separator, button] : [button];
        })}
      </div>
      <div className={css.spacer} />
      <PresentationToolbar onOptions={onPresentationOptions} />
      {updateChip ? (
        <RenderedTooltip content={`View update ${updateChip.version}`}>
          <button
            type="button"
            className={css.updateChip}
            onClick={updateChip.onClick}
            data-testid="toolbar-update-chip"
            aria-label={`Update available: ${updateChip.version}`}
          >
            <RiDownloadCloudLine size={15} aria-hidden="true" />
            <span>Update available</span>
          </button>
        </RenderedTooltip>
      ) : null}
    </div>
  );
}
