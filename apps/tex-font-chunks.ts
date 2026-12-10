/**
 * The generated font metric table, as a chunk of its own in both the app's
 * build and the thumbnail worker's. Its module imports nothing, so the two
 * builds emit the same file, as they do for the lazily loaded outline and
 * T1/T2A modules, and the installer and the browser cache hold one copy.
 * The chunk also stays cached across app releases: fonts change rarely.
 */
export function texFontChunks(id: string): string | undefined {
  return id.includes("/packages/core/src/text/tex/fonts/data/computer-modern-ot1.generated.") ? "tex-fonts" : undefined;
}
