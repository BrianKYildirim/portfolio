import { KvLoadError, loadKv, sri } from "./kv-pyodide.js";

export function createWorkerHandler({ load, post, report = () => {} }) {
  let kv = null;
  return async (data) => {
    const { id, op } = data;
    if (op === "load") {
      try {
        kv = await load(data.manifest, data.manifestUrl, (p) =>
          post({ id, progress: p }),
        );
        post({ id, done: true, ...kv.session.boot() });
      } catch (err) {
        kv = null;
        report(err);
        post({ id, fail: err instanceof KvLoadError ? err.kind : "load" });
      }
      return;
    }
    try {
      if (!kv) throw new Error(`${op}: the runtime is not loaded`);
      const { session } = kv;
      if (op === "send")
        post({ id, done: true, ...session.send(new Uint8Array(data.bytes)) });
      else if (op === "restart") post({ id, done: true, ...session.restart() });
      else if (op === "reset") post({ id, done: true, ...session.reset() });
      else if (op === "new_session")
        post({ id, done: true, ...session.newSession() });
      else throw new Error(`unknown op: ${op}`);
    } catch (err) {
      if (op === "send" && err instanceof RangeError)
        return post({ id, fail: "input" }); // refused before Python ran
      report(err);
      post({ id, fail: "fatal" });
    }
  };
}

async function fetchChecked(url, entry, name) {
  if (!entry) throw new KvLoadError("integrity", name); // not in the manifest, so there is nothing to check it against
  const r = await fetch(url, { integrity: sri(entry.sha256) }); // a hash mismatch rejects the fetch
  if (!r.ok) throw new KvLoadError("load", name);
  return new Uint8Array(await r.arrayBuffer());
}

function browserLoad(manifest, manifestUrl, onProgress) {
  const base = manifest.pyodide.cdn_base;
  return loadKv({
    manifest,
    onProgress,
    pyodideUrl: `${base}pyodide.mjs`,
    indexURL: base,
    readCdn: (name) =>
      fetchChecked(base + name, manifest.pyodide.files[name], name),
    readVendored: (rel) =>
      fetchChecked(new URL(rel, manifestUrl), manifest.sources.files[rel], rel),
  });
}

if (
  typeof WorkerGlobalScope !== "undefined" &&
  self instanceof WorkerGlobalScope
) {
  const handle = createWorkerHandler({
    load: browserLoad,
    post: (m) => self.postMessage(m),
    report: (err) => console.error("[kv-worker]", err),
  });
  self.onmessage = ({ data }) => {
    handle(data);
  };
  self.postMessage({ ready: true }); // lets the page detect a worker that never loaded
}
