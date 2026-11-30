import { useEffect, useState } from "react";

const SETTLE_SCALE_MS = 150;

/**
 * The zoom the canvas is laid out at. A pinch or ctrl-wheel gesture changes
 * the zoom on every event; laying out and painting a large document (a poster
 * holds thousands of glyphs) at each of them can take longer than the events'
 * interval, and the gesture stalls. Until the zoom rests, the stage keeps its
 * last laid-out size and scales it on the compositor, and hit regions stay
 * as they were built (nothing is clicked mid-gesture).
 */
export function useSettledScale(scale: number): number {
  const [settled, setSettled] = useState(scale);
  useEffect(() => {
    if (settled === scale) return;
    const timer = window.setTimeout(() => { setSettled(scale); }, SETTLE_SCALE_MS);
    return () => { window.clearTimeout(timer); };
  }, [scale, settled]);
  return settled;
}

