export async function callBridge(tool, args) {
  const token = process.env.TIKZ_BRIDGE_TOKEN ?? "";
  if (!/^[a-f0-9]{64}$/.test(token)) throw new Error("Set TIKZ_BRIDGE_TOKEN to the dev server’s 64-character hex token.");
  const url = process.env.TIKZ_BRIDGE_URL ?? "http://127.0.0.1:5173";
  const match = /^http:\/\/127\.0\.0\.1:([1-9]\d{0,4})\/?$/.exec(url);
  if (!match || Number(match[1]) > 65535) throw new Error("TIKZ_BRIDGE_URL must be http://127.0.0.1:<port>.");
  let response;
  try {
    response = await fetch(new URL("/__tikz_bridge/call", url), {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ tool, args }),
      signal: AbortSignal.timeout(8000),
      redirect: "error"
    });
  } catch {
    throw new Error("Cannot reach the local bridge. Check the dev server and port; read again before retrying any write.");
  }
  if (response.status === 404) throw new Error("Local bridge is disabled or the port is wrong.");
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error ?? `Local bridge returned HTTP ${response.status}.`);
  return payload;
}
