import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import type { Plugin } from "vite";

const TYPES: Record<string, string> = {
  ".json": "application/json",
  ".md": "text/markdown; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};

function filesUnder(directory: string, prefix = ""): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory()
      ? filesUnder(path.join(directory, entry.name), `${prefix}${entry.name}/`)
      : [`${prefix}${entry.name}`]);
}

/**
 * Serves `directory` (apps/web/texmf: the TeX font files the web platform
 * reads, scripts/collect-web-tex-fonts.mjs) at `texmf/` under the app's
 * base: from the dev server, and copied into the build as it is. Kept out
 * of the public directory, which the desktop build shares.
 */
export function texFontFiles(directory: string, urlPath = "texmf"): Plugin {
  return {
    name: "tikz-editor-tex-font-files",
    configureServer(server) {
      const prefix = `${server.config.base.replace(/\/?$/u, "/")}${urlPath}/`;
      server.middlewares.use((request, response, next) => {
        const pathname = decodeURIComponent((request.url ?? "").split("?")[0] ?? "");
        if (!pathname.startsWith(prefix)) return next();
        const file = path.resolve(directory, pathname.slice(prefix.length));
        let bytes: Buffer | null = null;
        try {
          if (file.startsWith(`${path.resolve(directory)}${path.sep}`) && statSync(file).isFile()) bytes = readFileSync(file);
        } catch {
          bytes = null;
        }
        // Not the app's page, as other unknown paths are: the build has no such file either.
        if (!bytes) {
          response.statusCode = 404;
          response.end();
          return;
        }
        response.setHeader("Content-Type", TYPES[path.extname(file)] ?? "application/octet-stream");
        response.setHeader("Content-Length", bytes.length);
        response.end(bytes);
      });
    },
    generateBundle() {
      for (const name of filesUnder(directory)) {
        this.emitFile({ type: "asset", fileName: `${urlPath}/${name}`, source: readFileSync(path.join(directory, name)) });
      }
    },
  };
}
