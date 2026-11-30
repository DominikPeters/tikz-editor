import { useCallback, useEffect, useLayoutEffect, useRef, type MutableRefObject, type RefObject } from "react";
import type { CanvasTransform } from "../../store/types";

/** Input pauses this long before a gesture's zoom and pan reach the store. */
const REST_MS = 120;

export type LiveCanvasTransform = {
  /** A wheel, trackpad or pinch step: shown at the next frame, stored once input rests. */
  set: (transform: CanvasTransform) => void;
  /** Stores a pending gesture transform now (before an action that reads the store). */
  flush: () => void;
  /** Drops a pending gesture transform (another view change replaces it). */
  cancel: () => void;
};

/**
 * Wheel and pinch events arrive faster than frames, and a store update
 * re-renders the canvas: dispatching each one queues renders behind the
 * fingers. Instead a gesture's transform lives in `canvasTransformRef` (so the
 * next event builds on it), is written straight onto the stage once per frame,
 * and reaches the store, with everything drawn from it (rulers, overlays, hit
 * regions, the stage's laid-out size), when input rests.
 */
export function useLiveCanvasTransform(options: {
  stageRef: RefObject<HTMLDivElement | null>;
  canvasTransformRef: MutableRefObject<CanvasTransform>;
  /** The stored transform, shown again when a gesture is dropped. */
  stored: CanvasTransform;
  commit: (transform: CanvasTransform) => void;
}): LiveCanvasTransform {
  const { stageRef, canvasTransformRef } = options;
  const commitRef = useRef(options.commit);
  const storedRef = useRef(options.stored);
  useLayoutEffect(() => { commitRef.current = options.commit; storedRef.current = options.stored; });
  const live = useRef<CanvasTransform | null>(null);
  // The stored transform when the gesture began: if the store changes under
  // the gesture (a fit, a test, another view), the store wins.
  const base = useRef<CanvasTransform | null>(null);
  const frame = useRef(0);
  const timer = useRef(0);

  const paint = useCallback(() => {
    frame.current = 0;
    const transform = live.current;
    const stage = stageRef.current;
    if (!transform || !stage) return;
    applyStageTransform(stage, transform);
  }, [stageRef]);

  const clear = useCallback(() => {
    if (frame.current) cancelAnimationFrame(frame.current);
    if (timer.current) window.clearTimeout(timer.current);
    frame.current = 0;
    timer.current = 0;
    live.current = null;
  }, []);

  const flush = useCallback(() => {
    const transform = live.current;
    clear();
    if (transform) commitRef.current(transform);
  }, [clear]);

  const set = useCallback((transform: CanvasTransform) => {
    if (!live.current) base.current = storedRef.current;
    live.current = transform;
    canvasTransformRef.current = transform;
    frame.current ||= requestAnimationFrame(paint);
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(flush, REST_MS);
  }, [canvasTransformRef, flush, paint]);

  // A render during the gesture (a compute result, a hover) writes the stored
  // transform into the stage and the ref: put the live one back before paint,
  // unless the store itself changed. Otherwise keep the compositor hint only
  // while the stage is scaled.
  useLayoutEffect(() => {
    const stage = stageRef.current;
    if (live.current && options.stored !== base.current) {
      clear();
      canvasTransformRef.current = options.stored;
      if (stage) applyStageTransform(stage, options.stored);
    }
    const transform = live.current;
    if (!transform) {
      if (stage) stage.style.willChange = Number(stage.dataset.canvasScale) === Number(stage.dataset.canvasLayoutScale) ? "" : "transform";
      return;
    }
    canvasTransformRef.current = transform;
    if (stage) applyStageTransform(stage, transform);
  });

  const cancel = useCallback(() => {
    if (!live.current) return;
    clear();
    canvasTransformRef.current = storedRef.current;
    if (stageRef.current) applyStageTransform(stageRef.current, storedRef.current);
  }, [canvasTransformRef, clear, stageRef]);

  useEffect(() => clear, [clear]);

  return { set, flush, cancel };
}

/**
 * The stage keeps the size it was laid out at (`data-canvas-layout-scale`);
 * a transform at another scale is drawn by scaling it on the compositor.
 */
function applyStageTransform(stage: HTMLDivElement, transform: CanvasTransform): void {
  const layoutScale = Number(stage.dataset.canvasLayoutScale) || transform.scale;
  const scale = transform.scale / layoutScale;
  stage.style.transform = `translate(${transform.translateX}px, ${transform.translateY}px)${scale === 1 ? "" : ` scale(${scale})`}`;
  stage.style.willChange = scale === 1 ? "" : "transform";
  stage.dataset.canvasTranslateX = String(transform.translateX);
  stage.dataset.canvasTranslateY = String(transform.translateY);
  stage.dataset.canvasScale = String(transform.scale);
}
