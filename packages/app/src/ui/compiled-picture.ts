import { isRecord } from "../validation";

// The TikZJax page loader inserts the compiler's output into the live DOM.
// Talk to the pinned threads.js worker directly. Only its code is executable,
// never the returned drawing. Recheck the protocol and fonts on upgrades.
const DIST = "https://cdn.jsdelivr.net/npm/@drgrice1/tikzjax@1.0.0-beta24/dist";
const WORKER_INTEGRITY = "sha384-FWi4OZoRGUsTdTneAjamd/8fCFVB0eg+o4nhdNGaGZKk70I4IK89BjnLqSwpzsHp";

function dataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("Unable to encode the picture resource."));
    };
    reader.readAsDataURL(blob);
  });
}

// A data URL also avoids handing out a same-origin SVG document URL through
// the browser's image context menu. Never navigate directly to the SVG.
export function compiledPictureUrl(svg: string): Promise<string> {
  return dataUrl(new Blob([svg], { type: "image/svg+xml" }));
}

// This check only controls the download notice. Keep the parsed XML detached
// and always display the original SVG in image context, regardless of the result.
export function svgContainsScript(svg: string): boolean {
  const xml = new DOMParser().parseFromString(svg, "image/svg+xml");
  for (const element of Array.from(xml.getElementsByTagName("*"))) {
    if (element.namespaceURI !== "http://www.w3.org/2000/svg" && element.namespaceURI !== "http://www.w3.org/1999/xhtml") continue;
    if (element.localName === "script") return true;
    for (const attr of Array.from(element.attributes)) {
      if (attr.name.startsWith("on") && attr.name in element && attr.value.trim()) return true;
      if (element.localName === "a" && attr.localName === "href" && /^javascript:/iu.test(attr.value.replace(/[\t\n\r]/gu, "").trimStart())) return true;
    }
  }
  return false;
}

export function openPictureTab(imageUrl: string): void {
  const tab = window.open("about:blank", "_blank");
  if (!tab) return;
  tab.opener = null;
  tab.document.title = "Compiled Picture";
  const image = tab.document.createElement("img");
  image.alt = "Compiled picture";
  image.src = imageUrl;
  image.style.cssText = "width:90vw;height:90vh;object-fit:contain";
  tab.document.body.style.cssText = "margin:0;display:grid;min-height:100vh;place-items:center;background:white";
  tab.document.body.append(image);
}

// The worker uses private-use character codes. An SVG image can't inherit
// fonts.css from the page. Only fetch names in this release's font manifest.
const FONTS = new Set(`
cmb10 cmbsy10 cmbsy6 cmbsy7 cmbsy8 cmbsy9 cmbx10 cmbx12 cmbx5 cmbx6 cmbx7 cmbx8 cmbx9 cmbxsl10 cmbxti10
cmcsc10 cmcsc8 cmcsc9 cmdunh10 cmex10 cmex7 cmex8 cmex9 cmff10 cmfi10 cmfib8 cminch cmitt10 cmmi10 cmmi12
cmmi5 cmmi6 cmmi7 cmmi8 cmmi9 cmmib10 cmmib6 cmmib7 cmmib8 cmmib9 cmr10 cmr12 cmr17 cmr5 cmr6 cmr7 cmr8 cmr9
cmsl10 cmsl12 cmsl8 cmsl9 cmsltt10 cmss10 cmss12 cmss17 cmss8 cmss9 cmssbx10 cmssdc10 cmssi10 cmssi12
cmssi17 cmssi8 cmssi9 cmssq8 cmssqi8 cmsy10 cmsy5 cmsy6 cmsy7 cmsy8 cmsy9 cmtcsc10 cmtex10 cmtex8 cmtex9
cmti10 cmti12 cmti7 cmti8 cmti9 cmtt10 cmtt12 cmtt8 cmtt9 cmu10 cmvtt10 euex10 euex7 euex8 euex9 eufb10
eufb5 eufb6 eufb7 eufb8 eufb9 eufm10 eufm5 eufm6 eufm7 eufm8 eufm9 eurb10 eurb5 eurb6 eurb7 eurb8 eurb9
eurm10 eurm5 eurm6 eurm7 eurm8 eurm9 eusb10 eusb5 eusb6 eusb7 eusb8 eusb9 eusm10 eusm5 eusm6 eusm7 eusm8
eusm9 msam10 msam5 msam6 msam7 msam8 msam9 msbm10 msbm5 msbm6 msbm7 msbm8 msbm9
`.trim().split(/\s+/u));

async function embedFonts(svg: string, signal: AbortSignal): Promise<string> {
  const names = new Set<string>();
  for (const [, name] of svg.matchAll(/\bfont-family="([a-z0-9]+)"/gu)) {
    if (name && FONTS.has(name)) names.add(name);
  }
  if (!names.size) return svg;
  const rules = await Promise.all([...names].map(async (name) => {
    const response = await fetch(`${DIST}/fonts/${name}.woff2`, { signal, credentials: "omit" });
    if (!response.ok) throw new Error(`Unable to load TikZJax font ${name}.`);
    const url = await dataUrl(new Blob([await response.arrayBuffer()], { type: "font/woff2" }));
    return `@font-face{font-family:${name};src:url(${url}) format('woff2')}`;
  }));
  return svg.replace(/<svg\b[^>]*>/u, root => `${root}<style>${rules.join("")}</style>`);
}

type TikzJaxPicture = { body: string; preamble: readonly string[] };

function runCompiler(worker: Worker, picture: TikzJaxPicture, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    const fail = () => { reject(new Error("TikZJax could not compile this picture.")); };
    signal.addEventListener("abort", () => { reject(new DOMException("Compilation cancelled.", "AbortError")); }, { once: true });
    worker.onerror = fail;
    worker.onmessageerror = fail;
    worker.onmessage = ({ data }: MessageEvent<unknown>) => {
      if (!isRecord(data)) return;
      switch (data.type) {
        case "init":
          worker.postMessage({ type: "run", uid: 1, method: "load", args: [DIST] });
          break;
        case "result":
          if (data.uid === 1) {
            // TikZJax adds the document environment immediately after addToPreamble.
            const options = picture.preamble.length ? { addToPreamble: picture.preamble.join("\n") + "\n" } : {};
            worker.postMessage({ type: "run", uid: 2, method: "texify", args: [picture.body, options] });
          } else if (data.uid === 2 && typeof data.payload === "string") {
            resolve(data.payload);
          } else {
            fail();
          }
          break;
        case "error":
        case "uncaughtError":
          fail();
      }
    };
  });
}

export async function compileWithTikzJax(picture: TikzJaxPicture, signal: AbortSignal): Promise<string> {
  const response = await fetch(`${DIST}/run-tex.js`, {
    signal, integrity: WORKER_INTEGRITY, credentials: "omit"
  });
  if (!response.ok) throw new Error("Unable to load the TikZJax compiler.");
  const code = await response.blob();
  signal.throwIfAborted();
  const url = URL.createObjectURL(code);
  let worker: Worker | undefined;
  let svg: string;
  try {
    worker = new Worker(url);
    svg = await runCompiler(worker, picture, signal);
  } finally {
    worker?.terminate();
    URL.revokeObjectURL(url);
  }
  return embedFonts(svg, signal);
}
