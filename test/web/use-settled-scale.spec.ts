/** @vitest-environment jsdom */
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { useSettledScale } from "../../packages/app/src/ui/canvas-panel/useSettledScale";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
afterEach(() => { vi.useRealTimers(); });

// A pinch changes the zoom at every event; the canvas is laid out (and hit
// regions built) again only once the zoom rests.
it("follows the zoom only once it rests", () => {
  vi.useFakeTimers();
  const seen: number[] = [];
  function Probe({ scale }: { scale: number }) { seen.push(useSettledScale(scale)); return null; }
  const root = createRoot(document.createElement("div"));
  act(() => { root.render(React.createElement(Probe, { scale: 1 })); });
  for (const scale of [1.1, 1.2, 1.3]) {
    act(() => { root.render(React.createElement(Probe, { scale })); });
    act(() => { vi.advanceTimersByTime(100); });
  }
  expect(seen.at(-1)).toBe(1);
  act(() => { vi.advanceTimersByTime(150); });
  expect(seen.at(-1)).toBe(1.3);
  act(() => { root.unmount(); });
});
