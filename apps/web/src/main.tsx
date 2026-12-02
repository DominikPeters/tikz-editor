import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { setActiveEditorPlatform } from "@tikz-editor/app/platform/current";
import { createBrowserPlatformAdapter } from "./platform/browser-platform";

async function bootstrap() {
  setActiveEditorPlatform(createBrowserPlatformAdapter());
  const { App } = await import("@tikz-editor/app");

  const root = document.getElementById("root");
if (!root) throw new Error("Missing app root element");
createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>
  );
  if (import.meta.env.DEV && import.meta.env.TIKZ_BRIDGE_ENABLED && location.hash === "#tikz-bridge") {
    const { pairLocalBridge } = await import("./local-bridge");
    void pairLocalBridge();
  }
}

void bootstrap();
