import { cm, cmToPt, worldPoint } from "@tikz-editor/core";
import { PT_PER_CM } from "@tikz-editor/core/edit/format";
import { sourceSlice } from "@tikz-editor/core/edit/fragment";
import { useEditorStore } from "../../../packages/app/src/store/store";
import { buildBoundsText, buildDiagnosticsText, buildElementList, buildNodeAnchors } from "../../../packages/app/src/ui/assistant-tool-handlers";
import { renderPngExport } from "../../../packages/app/src/ui/export-commands";
import { BRIDGE_PATH, isBridgeCall, isObject, MAX_SOURCE_LENGTH, type BridgeJob, type BridgeResult, type SourceState } from "./bridge-protocol";

function parseJob(packet: unknown): BridgeJob {
  if (isObject(packet) && typeof packet.id === "string" && typeof packet.deadline === "number") {
    const call = { tool: packet.tool, args: packet.args };
    if (isBridgeCall(call)) return { ...call, id: packet.id, deadline: packet.deadline };
  }
  throw new Error("Invalid local bridge request.");
}

export async function pairLocalBridge() {
  if (location.hostname !== "127.0.0.1" || location.hash !== "#tikz-bridge") return;
  history.replaceState(history.state, "", location.pathname + location.search);
  const token = window.prompt("Pair this editor with trusted local CLI/MCP clients? Enter the dev server’s bridge token. The clients can read and edit the active document.");
  if (!token) return;
  if (!/^[a-f0-9]{64}$/.test(token)) {
    window.alert("Expected a 64-character lowercase hex bridge token.");
    return;
  }

  const connection = new AbortController();
  const stop = () => { connection.abort(); };
  const post = (endpoint: string, body: unknown) => fetch(`${BRIDGE_PATH}/${endpoint}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify(body),
    signal: connection.signal,
    redirect: "error"
  });
  const badge = document.createElement("button");
  badge.type = "button";
  badge.textContent = "Disconnect local bridge";
  badge.style.cssText = "position:fixed;right:12px;bottom:12px;z-index:10000;background:#18334e;color:white;padding:6px 10px;border:1px solid white;border-radius:4px;cursor:pointer";
  badge.addEventListener("click", stop);
  window.addEventListener("pagehide", stop, { once: true });
  import.meta.hot?.dispose(stop);
  let unsubscribe: (() => void) | undefined;
  try {
    const response = await post("pair", {});
    if (!response.ok || !response.body) throw new Error(`Local bridge pairing failed (HTTP ${response.status}).`);
    const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
    let buffer = "";
    let pairId: string | undefined;
    let version = 0;
    unsubscribe = useEditorStore.subscribe((next, prev) => {
      if (next.source !== prev.source || next.sourceRevision !== prev.sourceRevision ||
          next.activeDocumentId !== prev.activeDocumentId || next.workspaceVersion !== prev.workspaceVersion ||
          next.activeRootId !== prev.activeRootId) version++;
    });
    const snapshot = (): SourceState => {
      const { source, activeDocumentId } = useEditorStore.getState();
      return { source, documentId: activeDocumentId, revision: `${pairId}:${version}` };
    };
    while (!connection.signal.aborted) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += value;
      let newline: number;
      while ((newline = buffer.indexOf("\n")) !== -1) {
        connection.signal.throwIfAborted();
        const line = buffer.slice(0, newline);
        buffer = buffer.slice(newline + 1);
        const packet: unknown = JSON.parse(line);
        if (!pairId) {
          if (!isObject(packet) || typeof packet.pairId !== "string") throw new Error("Invalid local bridge pairing response.");
          pairId = packet.pairId;
          document.body.append(badge);
          continue;
        }
        const job = parseJob(packet);
        const result = await run(job, snapshot);
        const reply = await post("result", { pairId, id: job.id, result });
        if (!reply.ok && reply.status !== 409) throw new Error(`Local bridge reply failed (HTTP ${reply.status}).`);
      }
    }
  } catch (error) {
    if (!connection.signal.aborted) window.alert(error instanceof Error ? error.message : "Local bridge disconnected.");
  } finally {
    stop();
    unsubscribe?.();
    badge.remove();
    window.removeEventListener("pagehide", stop);
  }
}

async function run(job: BridgeJob, snapshot: () => SourceState): Promise<BridgeResult> {
  const reject = (error: string): BridgeResult => ({ ok: false, error });
  const current = snapshot();
  if (Date.now() >= job.deadline) return reject("Request expired. Read again before retrying.");
  if (job.tool === "get_source") {
    return current.source.length <= MAX_SOURCE_LENGTH ? { ok: true, value: current } : reject("Active source exceeds the local bridge limit.");
  }
  if (job.tool === "get_diagnostics" || job.tool === "get_element_list" || job.tool === "get_node_anchors" ||
      job.tool === "get_bounds" || job.tool === "get_latest_preview_png") {
    const state = useEditorStore.getState();
    const view = state.snapshot;
    if (view.source !== state.source) return reject("The canvas is still catching up. Try again after rendering.");
    if (current.source.length > MAX_SOURCE_LENGTH) return reject("Active source exceeds the local bridge limit.");
    if (job.tool === "get_latest_preview_png") {
      if (!view.svg) return reject("No rendered preview is available.");
      try {
        if (Math.max(view.svg.viewBox.width, view.svg.viewBox.height) > 1050) return reject("Canvas is too large for the local bridge preview.");
        const { blob } = await renderPngExport(view.svg, { dpi: 96, transparentBackground: false });
        if (blob.size > 1024 * 1024) return reject("PNG exceeds the local bridge limit.");
        const bytes = new Uint8Array(await blob.arrayBuffer());
        const chunks: string[] = [];
        for (let i = 0; i < bytes.length; i += 8192) chunks.push(String.fromCharCode(...bytes.subarray(i, i + 8192)));
        if (snapshot().revision !== current.revision) return reject("The canvas changed while exporting. Try again.");
        return { ok: true, value: { png: btoa(chunks.join("")) } };
      } catch { return reject("Could not export the current canvas preview."); }
    }
    if (job.tool === "get_node_anchors") {
      const nodeName = job.args.node_name;
      const anchors = (view.semanticResult?.nodeAnchorTargets ?? []).filter(target => target.nodeName === nodeName)
        .map(target => ({ anchor: target.anchor, x: target.world.x / PT_PER_CM, y: target.world.y / PT_PER_CM }));
      return { ok: true, value: { text: buildNodeAnchors(view, nodeName), nodeName, unit: "cm", anchors } };
    }
    const text = job.tool === "get_diagnostics" ? buildDiagnosticsText(current.source, view) ?? "No diagnostics — source parses cleanly."
      : job.tool === "get_element_list" ? buildElementList(current.source, view)
      : buildBoundsText(view);
    return { ok: true, value: { text: text.length > MAX_SOURCE_LENGTH ? text.slice(0, MAX_SOURCE_LENGTH) + "\n[Result truncated.]" : text } };
  }
  if (job.args.revision !== current.revision) return reject("The active editor revision changed. Read the source again.");
  const state = useEditorStore.getState();
  const documentId = state.activeDocumentId;
  if (state.documents[documentId]?.assistantLockReason || state.activeCanvasDragKind != null ||
      state.activeSourceScrubSourceId != null || state.activeCanvasTextEditSourceId != null || state.activeInspectorEditDocumentId != null) {
    return reject("The active editor is busy. Finish the current edit first.");
  }
  if (current.source.length > MAX_SOURCE_LENGTH) return reject("Active source exceeds the local bridge limit.");
  try {
    if (job.tool === "replace_source") {
      const { source } = job.args;
      if (source === state.source) return { ok: true, value: current };
      const newSpan = { from: 0, to: source.length };
      state.dispatch({
        type: "APPLY_SOURCE_PATCHES", documentId, baseRevision: state.sourceRevision, changedSourceIds: [],
        patches: [{ oldSpan: { from: 0, to: state.source.length }, newSpan, replacement: sourceSlice(source, newSpan) }]
      });
    } else {
      // Use the same addElement action as the canvas matrix tool. Wait for an
      // exact snapshot rather than inserting against stale figure geometry.
      if (state.snapshot.source !== state.source) return reject("The canvas is still catching up. Read and retry once it renders.");
      if (job.tool === "insert_relative") {
        const { element, relativeTo } = job.args;
        const targets = state.snapshot.semanticResult?.nodeAnchorTargets ?? [];
        const parents = targets.filter(target => target.nodeName === relativeTo.nodeName && target.anchor === (relativeTo.anchor ?? "center"));
        const parent = parents[0];
        if (parents.length !== 1 || !parent) return reject("The named parent anchor is missing or ambiguous on the active canvas.");
        const childName = element.kind === "image" ? undefined : element.name;
        if (childName !== undefined && targets.some(target => target.nodeName === childName)) {
          return reject("The child name is already in use on the active canvas.");
        }
        state.dispatch({ type: "APPLY_EDIT_ACTION", documentId,
          action: { kind: "addElement", at: parent.world, template: { ...element, relativeTo } }
        });
      } else {
        const { rows, columns, name, preset } = job.args;
        if (name && state.snapshot.semanticResult?.nodeAnchorTargets.some(target => target.nodeName === name)) {
          return reject("The matrix name is already in use on the active canvas.");
        }
        state.dispatch({
          type: "APPLY_EDIT_ACTION", documentId,
          action: {
            kind: "addElement", at: worldPoint(cmToPt(cm(job.args.x)), cmToPt(cm(job.args.y))),
            template: { kind: "matrix", matrixKind: "nodes", rows, columns,
              ...(name === undefined ? {} : { name }), ...(preset === undefined ? {} : { preset }) }
          }
        });
      }
    }
    const after = snapshot();
    if (after.revision === current.revision) return reject("The editor did not apply the edit. Check the active canvas and retry from a fresh read.");
    return { ok: true, value: after };
  } catch {
    return reject("The editor could not complete the edit. Read again before retrying.");
  }
}
