import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { harfbuzzWasm } from "../harfbuzz-wasm-plugin";
import { texFontChunks } from "../tex-font-chunks";
import { texFontFiles } from "./tex-font-files-plugin";
import path from "path";

const profilingBuild = process.env.TIKZ_PROFILE_BUILD === "1";

export default defineConfig(({ command }) => ({
  base: command === "build" ? "/editor/web/" : "/",
  // TeX font files for font packages (times, helvet, …), served at texmf/
  // by the web build only: the desktop reads its TeX installation's.
  plugins: [react(), harfbuzzWasm(), texFontFiles(path.resolve(__dirname, "texmf"))],
  publicDir: path.resolve(__dirname, "../../packages/app/public"),
  define: {
    "import.meta.env.TIKZ_EDITOR_VERSION": JSON.stringify(process.env.npm_package_version ?? "0.1.0")
  },
  worker: {
    format: "es",
    // Workers draw runtime-font outlines with harfbuzzjs, which needs the same rewrite as the app.
    plugins: () => [harfbuzzWasm()],
    rollupOptions: {
      // As Vite sets for the app: chunks both bundles share (font data)
      // then come out identical, so the browser downloads each once.
      output: { generatedCode: "es2015", manualChunks: texFontChunks }
    }
  },
  build: {
    rollupOptions: {
      // Only keynote-clipboard's file reader (its CLI) imports this; left as written, the
      // browser never runs it, and no stub module joins the app's chunk.
      external: ["node:fs/promises"],
      output: {
        // Font metrics in a chunk the worker's build shares (apps/tex-font-chunks.ts).
        manualChunks: texFontChunks
      }
    }
  },
  optimizeDeps: {
    exclude: ["mathlive"]
  },
  resolve: {
    alias: {
      "@tikz-editor/core": path.resolve(__dirname, "../../packages/core/src"),
      "@tikz-editor/lang-tikz": path.resolve(__dirname, "../../packages/lang-tikz/src/index.ts"),
      "@tikz-editor/lezer-tex": path.resolve(__dirname, "../../packages/lezer-tex/src/index.ts"),
      "@tikz-editor/lezer-tikz": path.resolve(__dirname, "../../packages/lezer-tikz/src/index.ts"),
    },
  },
  esbuild: profilingBuild
    ? { minifyIdentifiers: false, keepNames: true }
    : undefined,
  // Content-Security-Policy should be configured at the production web server level:
  //   Content-Security-Policy: script-src 'self'
  // This blocks any inline event handlers that could be embedded in TikZ-generated SVG.
  // It is not set here because Vite's dev server injects inline scripts for React Refresh.
}));
