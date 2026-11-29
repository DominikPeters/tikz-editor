import { isRecord } from "../validation";
import { Activity, Suspense, memo, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Layout, Model, Actions, DockLocation, TabSetNode, type IJsonModel, type TabNode } from "flexlayout-react";
import { useEditorStore } from "../store/store";
import type { EditorAction } from "../store/types";
import { getActiveEditorPlatform } from "../platform/current";
import { loadDockLayout, saveDockLayout } from "../store/workspace-storage";
import { SourcePanel } from "./source-panel/SourcePanel";
import { CanvasPanel } from "./canvas-panel/CanvasPanel";
import { RootNavigator } from "./RootNavigator";
import { InspectorPanelSwitch } from "./inspector-panel/InspectorPanelSwitch";
import { BuildsPanel } from "./builds-panel/BuildsPanel";
import { NotesPanel } from "./notes-panel/NotesPanel";
import { ObjectsPanel } from "./objects-panel/ObjectsPanel";
import { StylesPanel } from "./StylesPanel";
import { AssistantPanel } from "./AssistantPanel";
import type { AssistantComposerImageAttachment } from "./assistant-image-attachments";
import type { SvgRenderModel } from "@tikz-editor/core/svg";
import "flexlayout-react/style/gray.css";
import "./DockLayout.css";
import { hasMultipleRoots, snapshotRoots } from "../root-inventory";
import { isDockLayoutJson } from "./dock-layout-validation";
import { DOCK_PANEL_IDS, dockSideOf, movePanelToSide, panelHomeSide, panelTitle, POSTER_HIDDEN_PANELS, useDockPanelMenus, type DockLayoutKind } from "./dock-panel-menus";
import { useSinglePagePoster } from "../presentation/poster-mode";

// ── Panel IDs ─────────────────────────────────────────────────────────────────

export const PANEL_IDS = DOCK_PANEL_IDS;

const HOME_TABSET_IDS = ["left-tabset", "source-tabset", "canvas-tabset", "right-tabset"] as const;

// ── Default layout ────────────────────────────────────────────────────────────

function isAssistantAvailable(): boolean {
  return typeof getActiveEditorPlatform().assistant?.startTurn === "function";
}

type FlexLayoutSelectionParent = {
  getSelectedNode(): { getId(): string } | null;
};

function isLayoutSelectionParent(value: unknown): value is FlexLayoutSelectionParent {
  return typeof value === "object" && value != null && "getSelectedNode" in value;
}

function buildDefaultLayout(): IJsonModel {
  const rightTabs: Array<{ type: "tab"; id: string; name: string; component: string; enableClose?: boolean }> = [
    { type: "tab", id: PANEL_IDS.inspector, name: "Inspector", component: "inspector" },
    { type: "tab", id: PANEL_IDS.objects, name: "Objects", component: "objects" },
    { type: "tab", id: PANEL_IDS.styles, name: "Styles", component: "styles" },
  ];
  if (isAssistantAvailable()) {
    rightTabs.push({ type: "tab", id: PANEL_IDS.assistant, name: "Assistant", component: "assistant" });
  }

  return {
    global: {
      tabEnableClose: true,
      tabEnableRename: false,
      tabEnablePopout: false,
      // A hairline with a 9px hit area.
      splitterSize: 1,
      splitterExtra: 4,
      tabSetEnableMaximize: false,
      tabSetEnableSingleTabStretch: true,
      tabSetMinWidth: 150,
      tabSetMinHeight: 100,
    },
    layout: {
      type: "row",
      children: [
        {
          type: "tabset",
          weight: 30,
          id: "source-tabset",
          enableDeleteWhenEmpty: false,
          children: [
            { type: "tab", id: PANEL_IDS.source, name: "Source", component: "source" },
          ],
        },
        {
          type: "tabset",
          weight: 50,
          id: "canvas-tabset",
          enableDeleteWhenEmpty: false,
          children: [
            { type: "tab", id: PANEL_IDS.canvas, name: "Canvas", component: "canvas", enableClose: false },
          ],
        },
        {
          type: "tabset",
          weight: 20,
          id: "right-tabset",
          enableDeleteWhenEmpty: false,
          children: rightTabs,
        },
      ],
    },
  };
}

function defaultLayoutForKind(kind: DockLayoutKind = "tikz"): IJsonModel {
  if (kind === "poster") return withoutPanels(defaultLayoutForKind("beamer"), POSTER_HIDDEN_PANELS);
  const base = buildDefaultLayout();
  if (kind === "tikz") return base;
  const right = base.layout.children[2];
  if (right?.type !== "tabset") throw new Error("Default layout is missing its sidebar.");
  return {
    ...base,
    layout: {
      type: "row",
      children: [
        {
          type: "tabset", id: "left-tabset", weight: 20, enableDeleteWhenEmpty: false,
          children: [{ type: "tab", id: PANEL_IDS.figureNavigator, name: "Slides", component: "figure-navigator" }],
        },
        {
          type: "row", weight: 60,
          children: [
            {
              type: "tabset", id: "canvas-tabset", weight: 65, enableDeleteWhenEmpty: false,
              children: [{ type: "tab", id: PANEL_IDS.canvas, name: "Canvas", component: "canvas", enableClose: false }],
            },
            {
              type: "tabset", id: "source-tabset", weight: 35, enableDeleteWhenEmpty: false,
              children: [{ type: "tab", id: PANEL_IDS.source, name: "Source", component: "source" }],
            },
          ],
        },
        {
          ...right,
          children: [...right.children, { type: "tab", id: PANEL_IDS.builds, name: "Overlays", component: "builds" }],
        },
      ],
    },
  };
}

/** The layout without these tabs, and without the tabsets they leave empty (other than home tabsets). */
function withoutPanels(json: IJsonModel, panelIds: readonly string[]): IJsonModel {
  function transform(node: unknown): unknown {
    if (!isRecord(node)) return null;
    if (node.type === "tab" && typeof node.id === "string" && panelIds.includes(node.id)) return null;
    if (!Array.isArray(node.children)) return node;
    const children = node.children.map(transform).filter((child) => child != null);
    const home = typeof node.id === "string" && (HOME_TABSET_IDS as readonly string[]).includes(node.id) && node.id !== "left-tabset";
    return children.length === 0 && node.children.length > 0 && !home ? null : { ...node, children };
  }
  const layout = transform(json.layout);
  const transformed: unknown = { ...json, layout };
  return isDockLayoutJson(transformed) ? transformed : json;
}

/** Strip assistant tabs if assistant is not available on this platform,
 *  and ensure the home tabsets survive being empty. */
function sanitizeLayout(json: IJsonModel): IJsonModel {
  const normalizedGlobal = {
    ...json.global,
    tabSetEnableMaximize: false,
    // Layouts saved before the hairline splitters keep their 4px gutters otherwise.
    splitterSize: 1,
    splitterExtra: 4
  };
  const jsonWithNormalizedGlobal: IJsonModel = {
    ...json,
    global: normalizedGlobal
  };

  function transform(node: unknown): unknown {
    if (!isRecord(node)) return null;
    if (!isAssistantAvailable() && node.type === "tab" && node.component === "assistant") {
      return null;
    }
    let next = node.type === "tab" && node.component === "builds" ? { ...node, name: "Overlays" } : node;
    if (node.type === "tabset" && typeof node.id === "string" && (HOME_TABSET_IDS as readonly string[]).includes(node.id)) {
      next = { ...next, enableDeleteWhenEmpty: false };
    }
    if (Array.isArray(next.children)) {
      next = {
        ...next,
        children: next.children
          .map(transform)
          .filter((child) => child != null)
      };
    }
    return next;
  }

  const transformed: unknown = { ...jsonWithNormalizedGlobal, layout: transform(jsonWithNormalizedGlobal.layout) };
  if (!isDockLayoutJson(transformed)) throw new Error("Invalid sanitized dock layout");
  return transformed;
}

// ── Preset layouts ────────────────────────────────────────────────────────────

function buildSourceOnTopLayout(): IJsonModel {
  const rightTabs: Array<{ type: "tab"; id: string; name: string; component: string; enableClose?: boolean }> = [
    { type: "tab", id: PANEL_IDS.inspector, name: "Inspector", component: "inspector" },
    { type: "tab", id: PANEL_IDS.objects, name: "Objects", component: "objects" },
    { type: "tab", id: PANEL_IDS.styles, name: "Styles", component: "styles" },
  ];
  if (isAssistantAvailable()) {
    rightTabs.push({ type: "tab", id: PANEL_IDS.assistant, name: "Assistant", component: "assistant" });
  }

  return {
    ...((buildDefaultLayout().global) === undefined ? {} : { global: buildDefaultLayout().global }),
    layout: {
      type: "row",
      children: [
        {
          type: "row",
          weight: 75,
          children: [
            {
              type: "tabset",
              weight: 40,
              id: "source-tabset",
              enableDeleteWhenEmpty: false,
              children: [
                { type: "tab", id: PANEL_IDS.source, name: "Source", component: "source" },
              ],
            },
            {
              type: "tabset",
              weight: 60,
              id: "canvas-tabset",
              enableDeleteWhenEmpty: false,
              children: [
                { type: "tab", id: PANEL_IDS.canvas, name: "Canvas", component: "canvas", enableClose: false },
                { type: "tab", id: PANEL_IDS.figureNavigator, name: "Figures", component: "figure-navigator" },
              ],
            },
          ],
        },
        {
          type: "tabset",
          weight: 25,
          id: "right-tabset",
          enableDeleteWhenEmpty: false,
          children: rightTabs,
        },
      ],
    },
  };
}

function buildCanvasOnlyLayout(): IJsonModel {
  return {
    ...((buildDefaultLayout().global) === undefined ? {} : { global: buildDefaultLayout().global }),
    layout: {
      type: "row",
      children: [
        {
          type: "tabset",
          weight: 100,
          id: "canvas-tabset",
          enableDeleteWhenEmpty: false,
          children: [
            { type: "tab", id: PANEL_IDS.canvas, name: "Canvas", component: "canvas", enableClose: false },
          ],
        },
      ],
    },
  };
}

function buildWideInspectorLayout(): IJsonModel {
  const rightTabs: Array<{ type: "tab"; id: string; name: string; component: string; enableClose?: boolean }> = [
    { type: "tab", id: PANEL_IDS.inspector, name: "Inspector", component: "inspector" },
    { type: "tab", id: PANEL_IDS.objects, name: "Objects", component: "objects" },
    { type: "tab", id: PANEL_IDS.styles, name: "Styles", component: "styles" },
  ];
  if (isAssistantAvailable()) {
    rightTabs.push({ type: "tab", id: PANEL_IDS.assistant, name: "Assistant", component: "assistant" });
  }

  return {
    ...((buildDefaultLayout().global) === undefined ? {} : { global: buildDefaultLayout().global }),
    layout: {
      type: "row",
      children: [
        {
          type: "tabset",
          weight: 50,
          id: "canvas-tabset",
          enableDeleteWhenEmpty: false,
          children: [
            { type: "tab", id: PANEL_IDS.canvas, name: "Canvas", component: "canvas", enableClose: false },
            { type: "tab", id: PANEL_IDS.source, name: "Source", component: "source" },
            { type: "tab", id: PANEL_IDS.figureNavigator, name: "Figures", component: "figure-navigator" },
          ],
        },
        {
          type: "tabset",
          weight: 50,
          id: "right-tabset",
          enableDeleteWhenEmpty: false,
          children: rightTabs,
        },
      ],
    },
  };
}

export const LAYOUT_PRESETS = {
  default: defaultLayoutForKind,
  sourceOnTop: buildSourceOnTopLayout,
  canvasOnly: buildCanvasOnlyLayout,
  wideInspector: buildWideInspectorLayout,
} as const;

export type BuiltInWorkspaceId = keyof typeof LAYOUT_PRESETS;

export type BuiltInWorkspace = {
  id: BuiltInWorkspaceId;
  name: string;
  build: (kind?: DockLayoutKind) => IJsonModel;
};

export const BUILT_IN_WORKSPACES: readonly BuiltInWorkspace[] = [
  { id: "default",        name: "Default",         build: defaultLayoutForKind },
  { id: "sourceOnTop",    name: "Source on Top",   build: buildSourceOnTopLayout },
  { id: "canvasOnly",     name: "Canvas Only",     build: buildCanvasOnlyLayout },
  { id: "wideInspector",  name: "Wide Inspector",  build: buildWideInspectorLayout },
];

// ── Sync helpers ──────────────────────────────────────────────────────────────

function syncLayoutStateToStore(model: Model, dispatch: (action: EditorAction) => void) {
  const sourceVisible = model.getNodeById(PANEL_IDS.source) != null;
  const inspectorVisible = model.getNodeById(PANEL_IDS.inspector) != null;
  const objectsVisible = model.getNodeById(PANEL_IDS.objects) != null;
  const stylesVisible = model.getNodeById(PANEL_IDS.styles) != null;
  const buildsVisible = model.getNodeById(PANEL_IDS.builds) != null;
  const notesVisible = model.getNodeById(PANEL_IDS.notes) != null;
  const figuresVisible = model.getNodeById(PANEL_IDS.figureNavigator) != null;
  const assistantVisible = model.getNodeById(PANEL_IDS.assistant) != null;

  // Determine active right sidebar tab
  let activeRightTab: "inspector" | "objects" | "styles" | "assistant" | "builds" = "inspector";
  const rightPanelIds = ["inspector", "objects", "styles", "assistant", "builds"] as const;
  for (const id of rightPanelIds) {
    const node = model.getNodeById(id);
    const parent = node?.getParent();
    if (parent) {
      if (isLayoutSelectionParent(parent)) {
        const selected = parent.getSelectedNode();
        if (selected?.getId() === id) {
          activeRightTab = id;
          break;
        }
      }
    }
  }

  dispatch({
    type: "SYNC_LAYOUT_STATE",
    sourceVisible,
    inspectorVisible,
    objectsVisible,
    stylesVisible,
    figuresVisible,
    buildsVisible,
    notesVisible,
    assistantVisible,
    activeRightTab,
  });
}

// ── Component ─────────────────────────────────────────────────────────────────

export type DockLayoutProps = {
  repeatPreviewModel: SvgRenderModel | null;
  onSubmitPrompt: (
    prompt: string,
    model: string | null,
    attachments: AssistantComposerImageAttachment[]
  ) => Promise<void>;
  onInterruptTurn: () => Promise<void>;
  onNewChat: () => void;
};

/** Ref handle exposed to allow external code to manipulate the layout model. */
export type DockLayoutHandle = {
  getModel(): Model;
  getCurrentJson(): IJsonModel;
  togglePanel(panelId: string): void;
  applyPreset(preset: keyof typeof LAYOUT_PRESETS): void;
  applyLayoutJson(json: IJsonModel): void;
  resetLayout(): void;
};

// Module-level ref so editor commands can access the handle without prop drilling.
let activeDockHandle: DockLayoutHandle | null = null;

/**
 * flexlayout keeps a tab mounted once shown. While another tab of its set is
 * selected, the panel keeps its state but stops following the store (its
 * subscriptions are effects, which a hidden Activity cleans up); it catches up
 * when shown again.
 *
 * A tab shows exactly when it is selected here (maximizing is off and there are
 * no border docks), so the event only prompts a read of the selection: its
 * payload can be stale. flexlayout's Tab marks itself visible while rendering,
 * and an unmounting Tab's cleanup can mark it hidden again afterwards, which
 * left a panel blank the first time it was opened. The event also fires during
 * that render, so the update waits for a microtask.
 */
function WhileTabVisible({ node, children }: { node: TabNode; children: ReactNode }) {
  const [visible, setVisible] = useState(() => node.isSelected());
  useEffect(() => {
    let live = true;
    node.setEventListener("visibility", () => {
      queueMicrotask(() => { if (live) setVisible(node.isSelected()); });
    });
    setVisible(node.isSelected());
    return () => {
      live = false;
      node.removeEventListener("visibility");
    };
  }, [node]);
  return <Activity mode={visible ? "visible" : "hidden"}>{children}</Activity>;
}

const MemoSourcePanel = memo(SourcePanel);
const MemoCanvasPanel = memo(CanvasPanel);
const MemoRootNavigator = memo(RootNavigator);
const MemoBuildsPanel = memo(BuildsPanel);
const MemoNotesPanel = memo(NotesPanel);

const MemoObjectsPanel = memo(ObjectsPanel);
const MemoStylesPanel = memo(StylesPanel);
const MemoAssistantPanel = memo(AssistantPanel);

export function getDockLayoutHandle(): DockLayoutHandle | null {
  return activeDockHandle;
}

function createLayoutModel(json: unknown, kind: DockLayoutKind = "tikz"): { model: Model; recovered: boolean } {
  try {
    if (!isDockLayoutJson(json)) throw new Error("Invalid dock layout structure.");
    const sanitized = sanitizeLayout(json);
    return { model: Model.fromJson(kind === "poster" ? withoutPanels(sanitized, POSTER_HIDDEN_PANELS) : sanitized), recovered: false };
  } catch (error) {
    console.info("[tikz-editor] Failed to apply dock layout; using the default layout.", error);
    return { model: Model.fromJson(defaultLayoutForKind(kind)), recovered: true };
  }
}

function createInitialModel(kind: DockLayoutKind): Model {
  const persisted = loadDockLayout(kind);
  const { model, recovered } = persisted
    ? createLayoutModel(persisted, kind)
    : { model: Model.fromJson(defaultLayoutForKind(kind)), recovered: true };
  // Replace rejected payloads too, so a writable store does not retry them on every mount.
  if (recovered) saveDockLayout(model.toJson(), kind);
  return model;
}

// Memoized: the app re-renders on each edit, and re-rendering the dock makes
// flexlayout measure every panel (a forced layout) though none has moved.
export const DockLayout = memo(function DockLayout(props: DockLayoutProps) {
  const documentKind = useEditorStore(s => s.documentKind);
  const poster = useSinglePagePoster();
  // A nested TikZ picture keeps its parent deck's panel arrangement.
  return <DocumentDockLayout {...props} kind={documentKind === "beamer" && poster ? "poster" : documentKind} />;
});

function DocumentDockLayout({ repeatPreviewModel, onSubmitPrompt, onInterruptTurn, onNewChat, kind }: DockLayoutProps & { kind: DockLayoutKind }) {
  const dispatch = useEditorStore((s) => s.dispatch);
  const [layout, setLayout] = useState(() => ({ kind, model: createInitialModel(kind) }));
  // Keep FlexLayout mounted: its document visibility listener survives an
  // unmount and would retain each prior layout after a document-kind switch.
  // Replace the model before committing the new kind, so layout effects and
  // persistence always see the matching document-kind arrangement.
  if (layout.kind !== kind) setLayout({ kind, model: createInitialModel(kind) });
  const model = layout.model;
  const setModel = useCallback((next: Model) => { setLayout({ kind, model: next }); }, [kind]);
  const modelRef = useRef(model);
  modelRef.current = model;

  // Factory — renders panel content for each tab
  const factory = useCallback(
    (node: TabNode) => {
      const component = node.getComponent();
      switch (component) {
        case "source":
          return (
            <Suspense fallback={<div style={{ display: "grid", placeItems: "center", height: "100%" }}>Loading source editor…</div>}>
              <MemoSourcePanel />
            </Suspense>
          );
        case "canvas":
          return (
            <Suspense fallback={<div style={{ display: "grid", placeItems: "center", height: "100%" }}>Loading canvas…</div>}>
              <MemoCanvasPanel repeatPreviewModel={repeatPreviewModel} />
            </Suspense>
          );
        case "figure-navigator": {
          const parent = node.getParent();
          return (
            <WhileTabVisible node={node}>
              <Suspense fallback={null}>
                <MemoRootNavigator vertical={kind !== "tikz" && parent instanceof TabSetNode && dockSideOf(modelRef.current, parent) === "left"} />
              </Suspense>
            </WhileTabVisible>
          );
        }
        case "inspector":
          return <WhileTabVisible node={node}><InspectorPanelSwitch /></WhileTabVisible>;
        case "builds":
          return <WhileTabVisible node={node}><MemoBuildsPanel /></WhileTabVisible>;
        case "notes":
          return <WhileTabVisible node={node}><MemoNotesPanel /></WhileTabVisible>;
        case "objects":
          return <WhileTabVisible node={node}><MemoObjectsPanel /></WhileTabVisible>;
        case "styles":
          return <WhileTabVisible node={node}><MemoStylesPanel /></WhileTabVisible>;
        case "assistant":
          return <MemoAssistantPanel onSubmitPrompt={onSubmitPrompt} onInterruptTurn={onInterruptTurn} onNewChat={onNewChat} />;
        case undefined:
          return <div>Unknown panel</div>;
        default:
          return <div>Unknown panel: {component}</div>;
      }
    },
    [repeatPreviewModel, onSubmitPrompt, onInterruptTurn, onNewChat, kind]
  );

  // On model change: persist + sync to Zustand
  const onModelChange = useCallback(
    (_model: Model) => {
      saveDockLayout(_model.toJson(), kind);
      syncLayoutStateToStore(_model, dispatch);
    },
    [dispatch, kind]
  );

  // Expose handle. We use a ref to always point to the latest model via closure,
  // so that handle identity stays stable but always operates on current model.
  const setModelRef = useRef(setModel);
  setModelRef.current = setModel;

  const dispatchRef = useRef(dispatch);
  dispatchRef.current = dispatch;

  const handle = useMemo<DockLayoutHandle>(() => ({
    getModel: () => modelRef.current,
    getCurrentJson: () => modelRef.current.toJson(),
    togglePanel(panelId: string) {
      const m = modelRef.current;
      const existing = m.getNodeById(panelId);
      if (existing) {
        m.doAction(Actions.deleteTab(panelId));
      } else {
        const tabJson = { type: "tab", id: panelId, name: panelTitle(panelId, kind), component: panelId };
        m.doAction(Actions.addNode(tabJson, m.getFirstTabSet().getId(), DockLocation.CENTER, -1));
        const side = panelHomeSide(panelId, kind);
        const belowCanvasWeight = { [PANEL_IDS.figureNavigator]: 15, [PANEL_IDS.source]: 35 }[panelId] ?? 20;
        if (side) movePanelToSide(m, panelId, side, belowCanvasWeight);
      }
      saveDockLayout(m.toJson(), kind);
      syncLayoutStateToStore(m, dispatchRef.current);
    },
    applyPreset(preset: keyof typeof LAYOUT_PRESETS) {
      const builder = LAYOUT_PRESETS[preset];
      this.applyLayoutJson(builder(kind));
    },
    applyLayoutJson(json: IJsonModel) {
      const { model: newModel } = createLayoutModel(json, kind);
      saveDockLayout(newModel.toJson(), kind);
      syncLayoutStateToStore(newModel, dispatchRef.current);
      setModelRef.current(newModel);
    },
    resetLayout() {
      this.applyLayoutJson(defaultLayoutForKind(kind));
    },
  }), [kind]);

  useEffect(() => {
    activeDockHandle = handle;
    syncLayoutStateToStore(model, dispatch);
    return () => {
      if (activeDockHandle === handle) activeDockHandle = null;
    };
  }, [handle, model, dispatch]);

  const deckMode = kind !== "tikz";

  // Auto-show/hide RootNavigator based on figure count
  const figureCount = useEditorStore((s) => snapshotRoots(s.snapshot).length);
  // From none, as at startup: a layout mounted for a multi-figure document opens the list too.
  const prevFigureCountRef = useRef(0);
  useEffect(() => { prevFigureCountRef.current = 0; }, [kind]);
  useEffect(() => {
    const prev = prevFigureCountRef.current;
    prevFigureCountRef.current = figureCount;
    const m = modelRef.current;
    const figTabExists = m.getNodeById(PANEL_IDS.figureNavigator) != null;

    if (!figTabExists && !deckMode && hasMultipleRoots(figureCount) && !hasMultipleRoots(prev)) {
      // Multi-figure document — auto-open below canvas with small height
      const canvasTabset = m.getNodeById("canvas-tabset");
      const firstTabSetId = m.getFirstTabSet().getId();
      const target = canvasTabset ? "canvas-tabset" : firstTabSetId;
      const added = Boolean(m.doAction(
        Actions.addNode(
          { type: "tab", id: PANEL_IDS.figureNavigator, name: "Figures", component: "figure-navigator" },
          target,
          DockLocation.BOTTOM,
          -1
        )
      ));
      // Shrink the new tabset so it doesn't take half the space
      if (added) {
        const figTabset = m.getNodeById(PANEL_IDS.figureNavigator)?.getParent();
        if (figTabset) {
          m.doAction(Actions.updateNodeAttributes(figTabset.getId(), { weight: 15 }));
          // Also bump the canvas tabset weight to keep it dominant
          if (canvasTabset) {
            m.doAction(Actions.updateNodeAttributes("canvas-tabset", { weight: 85 }));
          }
        }
      }
      saveDockLayout(m.toJson(), kind);
      syncLayoutStateToStore(m, dispatchRef.current);
    } else if (!deckMode && !hasMultipleRoots(figureCount) && figTabExists) {
      // Single-figure — auto-close, including startup with a persisted/open figures tab
      m.doAction(Actions.deleteTab(PANEL_IDS.figureNavigator));
      saveDockLayout(m.toJson(), kind);
      syncLayoutStateToStore(m, dispatchRef.current);
    }
    const tab = m.getNodeById(PANEL_IDS.figureNavigator);
    if (tab) m.doAction(Actions.renameTab(PANEL_IDS.figureNavigator, deckMode ? "Slides" : "Figures"));
  }, [figureCount, deckMode, model, kind]);

  const layoutRef = useRef<Layout>(null);
  useEffect(() => {
    // A replacement model starts with zero-sized tabs. FlexLayout measures them
    // after its first render; request the second render explicitly because a
    // background WebView may defer the ResizeObserver that normally does it.
    layoutRef.current?.redraw();
  }, [model]);
  const menuHost = useMemo(() => ({
    getModel: () => modelRef.current,
    redraw: () => { layoutRef.current?.redraw(); },
    togglePanel: (panelId: string) => { handle.togglePanel(panelId); },
    persist: () => {
      saveDockLayout(modelRef.current.toJson(), kind);
      syncLayoutStateToStore(modelRef.current, dispatchRef.current);
    },
  }), [handle, kind]);
  const { onContextMenu, onRenderTab, onRenderTabSet, menu } = useDockPanelMenus(menuHost, kind);

  return (
    <>
      <Layout
        ref={layoutRef}
        model={model}
        factory={factory}
        onModelChange={onModelChange}
        onContextMenu={onContextMenu}
        onRenderTab={onRenderTab}
        onRenderTabSet={onRenderTabSet}
        realtimeResize
      />
      {menu}
    </>
  );
}
