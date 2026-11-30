/** @vitest-environment jsdom */
import React, { act, useRef } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { useLiveCanvasTransform, type LiveCanvasTransform } from "../../packages/app/src/ui/canvas-panel/useLiveCanvasTransform";
import type { CanvasTransform } from "../../packages/app/src/store/types";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => { vi.useRealTimers(); });

// Wheel and pinch steps outrun frames: they are drawn onto the stage once per
// frame and stored once, when input rests.
function setup() {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "requestAnimationFrame", "cancelAnimationFrame"] });
  const stage = document.createElement("div");
  stage.dataset.canvasLayoutScale = "1";
  const commits: CanvasTransform[] = [];
  const initial: CanvasTransform = { translateX: 0, translateY: 0, scale: 1 };
  let api!: LiveCanvasTransform;
  let ref!: React.MutableRefObject<CanvasTransform>;
  function Probe({ stored }: { stored: CanvasTransform }) {
    const stageRef = useRef<HTMLDivElement | null>(stage);
    ref = useRef(stored);
    api = useLiveCanvasTransform({ stageRef, canvasTransformRef: ref, stored, commit: t => { commits.push(t); } });
    return null;
  }
  const root = createRoot(document.createElement("div"));
  act(() => { root.render(React.createElement(Probe, { stored: initial })); });
  const store = (stored: CanvasTransform) => { act(() => { root.render(React.createElement(Probe, { stored })); }); };
  return { stage, commits, api: () => api, ref: () => ref, root, store };
}

it("draws gesture steps per frame and stores the last one once input rests", () => {
  const { stage, commits, api, ref, root } = setup();
  act(() => {
    api().set({ translateX: 5, translateY: 0, scale: 1.5 });
    api().set({ translateX: 9, translateY: 2, scale: 2 });
  });
  expect(ref().current.scale).toBe(2);
  expect(stage.style.transform).toBe("");
  act(() => { vi.advanceTimersByTime(16); });
  expect(stage.style.transform).toBe("translate(9px, 2px) scale(2)");
  expect(commits).toEqual([]);
  act(() => { vi.advanceTimersByTime(150); });
  expect(commits).toEqual([{ translateX: 9, translateY: 2, scale: 2 }]);
  act(() => { root.unmount(); });
});

it("shows the stored view again when another change replaces the gesture", () => {
  const { stage, commits, api, ref, root } = setup();
  act(() => { api().set({ translateX: 9, translateY: 2, scale: 2 }); vi.advanceTimersByTime(16); });
  act(() => { api().cancel(); vi.advanceTimersByTime(200); });
  expect(commits).toEqual([]);
  expect(ref().current).toEqual({ translateX: 0, translateY: 0, scale: 1 });
  expect(stage.style.transform).toBe("translate(0px, 0px)");
  act(() => { root.unmount(); });
});

it("lets a stored transform set during the gesture win", () => {
  const { stage, commits, api, ref, root, store } = setup();
  act(() => { api().set({ translateX: 9, translateY: 2, scale: 2 }); vi.advanceTimersByTime(16); });
  const fit = { translateX: 80, translateY: 120, scale: 0.8 };
  store(fit);
  act(() => { vi.advanceTimersByTime(200); });
  expect(commits).toEqual([]);
  expect(ref().current).toEqual(fit);
  expect(stage.style.transform).toBe("translate(80px, 120px) scale(0.8)");
  act(() => { root.unmount(); });
});
