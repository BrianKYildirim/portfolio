import { IqgLoadError, loadIqg } from "./iqg-pyodide.js";

export function createWorkerHandler({ load, post, report = () => {} }) {
  let iqg = null,
    manifest = null;
  return async (data) => {
    const { id, op } = data;
    if (op === "load") {
      try {
        manifest = data.manifest;
        iqg = await load(data.manifest, data.manifestUrl, (p) =>
          post({ id, progress: p }),
        );
        post({ id, done: true, config: iqg.config(), load: iqg.loadTimings });
      } catch (err) {
        iqg = null;
        report(err);
        post({ id, fail: err instanceof IqgLoadError ? err.kind : "load" });
      }
      return;
    }
    try {
      if (!iqg) throw new Error(`${op}: the runtime is not loaded`);
      if (op === "analyze") {
        const r = iqg.analyze(new Uint8Array(data.bytes), data.type, {
          bins: manifest.parity.bins,
        });
        if (r.status === 200)
          post({
            id,
            done: true,
            status: 200,
            response_json: r.response_json,
            response_json_indented: r.response_json_indented,
          });
        else
          post({
            id,
            fail: r.fail,
            status: r.status,
            detail: r.detail,
            cause: r.cause,
          });
      } else if (op === "reevaluate") {
        const r = iqg.reevaluate(data.scores, data.overrides);
        if (r.invalid)
          post({ id, fail: "invalid_override", fields: r.invalid });
        else
          post({ id, done: true, decision: r.decision, settings: r.settings });
      } else {
        throw new Error(`unknown op: ${op}`);
      }
    } catch (err) {
      report(err);
      post({ id, fail: "fatal" });
    }
  };
}

const sri = (hex) =>
  `sha256-${btoa(String.fromCharCode(...hex.match(/../g).map((h) => parseInt(h, 16))))}`;

async function fetchChecked(url, entry, name) {
  if (!entry) throw new IqgLoadError("integrity", name); // not in the manifest, so there is nothing to check it against
  const r = await fetch(url, { integrity: sri(entry.sha256) }); // a hash mismatch rejects the fetch
  if (!r.ok) throw new IqgLoadError("load", name);
  return new Uint8Array(await r.arrayBuffer());
}

function browserLoad(manifest, manifestUrl, onProgress) {
  const base = manifest.pyodide.cdn_base;
  return loadIqg({
    manifest,
    onProgress,
    pyodideUrl: `${base}pyodide.mjs`,
    indexURL: base,
    readCdn: (name) =>
      fetchChecked(base + name, manifest.pyodide.files[name], name),
    readVendored: (rel) =>
      fetchChecked(
        new URL(rel, manifestUrl),
        manifest.wheels[rel] ?? manifest.sources.files[rel],
        rel,
      ),
  });
}

if (
  typeof WorkerGlobalScope !== "undefined" &&
  self instanceof WorkerGlobalScope
) {
  const handle = createWorkerHandler({
    load: browserLoad,
    post: (m) => self.postMessage(m),
    report: (err) => console.error("[iqg-worker]", err),
  });
  self.onmessage = ({ data }) => {
    handle(data);
  };
  self.postMessage({ ready: true });
}
