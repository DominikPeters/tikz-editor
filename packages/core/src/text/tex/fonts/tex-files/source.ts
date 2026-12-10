import type { TexFontFileSource } from "./resolve.js";

/**
 * Where fonts beyond the vendored ones come from: a platform that can read a
 * TeX installation's files (the desktop app, through kpsewhich) or fetch
 * precompiled ones registers a source here; without one, those fonts are
 * unavailable and documents keep their stand-in faces.
 */
let current: TexFontFileSource | null = null;
const listeners = new Set<() => void>();

export function setTexFontFileSource(source: TexFontFileSource | null): void {
  if (current === source) return;
  current = source;
  for (const listener of listeners) listener();
}

export function texFontFileSource(): TexFontFileSource | null {
  return current;
}

/** Called whenever the source changes (fonts read from the old one are stale). */
export function onTexFontFileSourceChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}
