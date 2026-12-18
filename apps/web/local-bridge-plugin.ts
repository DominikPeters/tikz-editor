import { randomUUID, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";
import { BRIDGE_PATH, isBridgeCall, isObject, MAX_BODY_BYTES } from "./src/bridge-protocol";

const REQUEST_TIMEOUT_MS = 5000;
const loopback = "127.0.0.1";

function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}

class InvalidBody extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}

// Drain oversized bodies without buffering them, and bound the time spent reading.
function readBody(req: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let bytes = 0;
    const cleanup = () => {
      clearTimeout(timer);
      req.off("data", onData).off("end", onEnd).off("error", onError).off("aborted", onError);
    };
    const fail = (status: number, message: string) => {
      cleanup();
      req.resume();
      reject(new InvalidBody(status, message));
    };
    const onData = (chunk: Buffer) => {
      bytes += chunk.length;
      if (bytes > MAX_BODY_BYTES) fail(413, "Request too large.");
      else chunks.push(chunk);
    };
    const onEnd = () => {
      cleanup();
      try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8"))); }
      catch { reject(new InvalidBody(400, "Invalid JSON.")); }
    };
    const onError = () => fail(400, "Incomplete request.");
    const timer = setTimeout(() => fail(408, "Request body timed out."), REQUEST_TIMEOUT_MS);
    req.on("data", onData).once("end", onEnd).once("error", onError).once("aborted", onError);
  });
}

export function localBridgePlugin(token: string): Plugin {
  if (!/^[a-f0-9]{64}$/.test(token)) throw new Error("TIKZ_BRIDGE_TOKEN must be 64 lowercase hex characters.");
  const expected = Buffer.from(`Bearer ${token}`);
  return {
    name: "tikz-local-bridge",
    apply: "serve",
    config: () => ({
      server: { host: loopback, strictPort: true },
      define: { "import.meta.env.TIKZ_BRIDGE_ENABLED": "true" }
    }),
    configResolved(config) {
      if (config.server.host !== loopback || config.server.https || config.server.middlewareMode) {
        throw new Error("The TikZ bridge requires the HTTP dev server bound to 127.0.0.1.");
      }
    },
    configureServer(server) {
      let paired: { id: string; stream: ServerResponse } | undefined;
      let pending: { id: string; finish: (status: number, body: unknown) => void } | undefined;
      const closePair = () => {
        const stream = paired?.stream;
        paired = undefined;
        pending?.finish(503, { error: "No paired editor. Read again before retrying any write." });
        stream?.end();
      };
      server.httpServer?.once("close", closePair);
      server.middlewares.use((req, res, next) => {
        if (!req.url?.startsWith(`${BRIDGE_PATH}/`)) return next();
        const error = (status: number, message: string) => send(res, status, { error: message });
        const handle = async () => {
          const host = `${loopback}:${req.socket.localPort}`;
          const browser = req.url !== `${BRIDGE_PATH}/call`;
          if (req.socket.remoteAddress !== loopback || req.headers.host !== host ||
              (browser ? req.headers.origin !== `http://${host}` : req.headers.origin !== undefined)) {
            return error(403, "Bridge requires the exact loopback host and a trusted request origin.");
          }
          const supplied = Buffer.from(req.headers.authorization ?? "");
          if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
            return error(401, "Missing or incorrect bridge token.");
          }
          if (req.method !== "POST" || req.headers["content-type"] !== "application/json") {
            return error(415, "Use POST with application/json.");
          }
          const body = await readBody(req);
          if (res.destroyed) return;
          if (req.url === `${BRIDGE_PATH}/pair`) {
            if (paired) return error(409, "An editor is already paired. Disconnect it first.");
            if (!isObject(body) || Object.keys(body).length !== 0) return error(400, "Invalid pairing request.");
            const id = randomUUID();
            paired = { id, stream: res };
            res.once("close", () => { if (paired?.stream === res) closePair(); });
            res.writeHead(200, {
              "Content-Type": "application/x-ndjson",
              "Cache-Control": "no-store",
              "X-Content-Type-Options": "nosniff"
            });
            res.write(`${JSON.stringify({ pairId: id })}\n`);
            return;
          }
          if (req.url === `${BRIDGE_PATH}/result`) {
            if (!isObject(body) || !paired || body.pairId !== paired.id ||
                !pending || body.id !== pending.id || !isObject(body.result)) {
              return error(409, "The editor or request is no longer active.");
            }
            const result = body.result;
            if (result.ok === true && isObject(result.value)) pending.finish(200, result.value);
            else if (result.ok === false && typeof result.error === "string") pending.finish(409, { error: result.error });
            else return error(400, "Invalid editor result.");
            res.writeHead(204).end();
            return;
          }
          if (req.url !== `${BRIDGE_PATH}/call`) return error(404, "Unknown bridge endpoint.");
          if (!isBridgeCall(body)) return error(400, "Invalid bridge tool or arguments.");
          if (!paired) return error(503, "No paired editor. Open /#tikz-bridge and pair the editor.");
          if (pending) return error(409, "The paired editor is busy. Try reading again.");
          const id = randomUUID();
          const timer = setTimeout(() => pending?.finish(504, { error: "Editor timed out. Read again before retrying any write." }), REQUEST_TIMEOUT_MS);
          pending = {
            id,
            finish(status, result) {
              clearTimeout(timer);
              pending = undefined;
              if (!res.destroyed) send(res, status, result);
            }
          };
          // A disconnected caller may already have caused an edit. Keep the slot
          // until the reply/deadline rather than racing a retry against that edit.
          paired.stream.write(`${JSON.stringify({ ...body, id, deadline: Date.now() + REQUEST_TIMEOUT_MS })}\n`);
        };
        void handle().catch((cause: unknown) => {
          if (!res.destroyed && !res.headersSent) {
            if (cause instanceof InvalidBody) error(cause.status, cause.message);
            else error(500, "Local bridge request failed.");
          }
        });
      });
    }
  };
}
