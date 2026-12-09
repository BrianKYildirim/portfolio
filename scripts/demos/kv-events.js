export const BROWSER_LABEL = "measured in your browser (Pyodide)";
export const RECORDED_LABEL = "recorded in a native run";

export const DURATION_KEYS = Object.freeze([
  "duration_ns",
  "hold_ns",
  "latency_ns",
  "send_ns",
  "wait_ns",
]);

export function parseEvents(texts) {
  return texts.map((text) => {
    let event = null;
    try {
      event = JSON.parse(text);
    } catch {
      /* shown as raw text only; the engine always writes JSON, so this is defensive */
    }
    return { text, event };
  });
}

export function changedKeys(parsed) {
  return parsed
    .filter(({ event }) => event?.type === "store.mutation" && event.data)
    .map(({ event }) => ({
      seq: event.seq,
      op: event.data.op,
      key: event.data.key,
      existed: event.data.existed,
      generation: event.data.generation,
    }))
    .sort((a, b) => a.seq - b.seq);
}

export function keyMatch(entryKey, mutationKey) {
  if (!entryKey || !mutationKey || typeof entryKey.text !== "string")
    return null;
  if (
    entryKey.text !== mutationKey.text ||
    entryKey.chars !== mutationKey.chars ||
    entryKey.truncated !== mutationKey.truncated
  )
    return null;
  return entryKey.truncated ? "prefix" : "exact";
}

export function durationFields(item) {
  const text = typeof item === "string" ? item : item.text;
  const event = typeof item === "string" ? safeParse(item) : item.event;
  const data = event?.data;
  if (!data) return [];
  const out = [];
  for (const name of DURATION_KEYS) {
    if (!(name in data) || data[name] === null) continue;
    const m = new RegExp(`"${name}":("[^"\\\\]*"|-?[0-9][0-9.eE+-]*)`).exec(
      text,
    );
    out.push([name, m ? m[1].replace(/^"|"$/g, "") : String(data[name])]);
  }
  return out;
}

function safeParse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null; /* no structure to read */
  }
}

export const isLockEvent = (type) =>
  typeof type === "string" && type.startsWith("lock.");

export function fieldText(field) {
  if (field === null || field === undefined) return "null";
  if (typeof field.text !== "string")
    return field.redacted ? "(hidden)" : "null";
  return field.truncated
    ? `${field.text}… (${field.chars} characters)`
    : field.text;
}

export function eventSummary(event) {
  const d = event?.data ?? {};
  switch (event?.type) {
    case "store.mutation":
      return `${d.op} ${fieldText(d.key)}`;
    case "store.lookup":
      return d.op === "print"
        ? "print"
        : `${d.op} ${fieldText(d.key)}, found ${d.found}`;
    case "cmd.parse":
      return d.valid ? `${d.verb}, valid` : `${d.verb}, rejected: ${d.reason}`;
    case "lock.wait_start":
      return `${d.lock}, waiting ${d.waiting}`;
    case "lock.acquired":
      return `${d.lock}, contended ${d.contended}, waiting ${d.waiting}`;
    case "lock.acquire_failed":
      return `${d.lock}, waiting ${d.waiting}`;
    case "lock.released":
      return `${d.lock}`;
    case "store.save_start":
      return `generation ${d.generation}, keys ${d.keys}`;
    case "store.save_end":
      return `bytes ${d.bytes}, ok ${d.ok}`;
    case "store.load":
      return `exists ${d.exists}, ok ${d.ok}, keys ${d.keys}`;
    default:
      return "";
  }
}
