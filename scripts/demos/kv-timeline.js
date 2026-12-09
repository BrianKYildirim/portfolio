import { durationFields } from "./kv-events.js";

const NO_THREAD = "(no thread recorded)";

export function parseJsonl(text, file) {
  const lines = text.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  return lines.map((line, i) => {
    let event;
    try {
      event = JSON.parse(line);
    } catch {
      throw new Error(`${file} line ${i + 1} is not JSON`);
    }
    if (event === null || typeof event !== "object" || Array.isArray(event))
      throw new Error(`${file} line ${i + 1} is not a JSON object`);
    return { file, line: i + 1, text: line, event };
  });
}

export function buildTimeline(files) {
  const steps = [],
    lanes = [],
    dividers = [],
    summary = [];
  for (const { name, text } of files) {
    const items = parseJsonl(text, name);
    const ordered = items.every((it) => Number.isInteger(it.event.seq))
      ? items.slice().sort((a, b) => a.event.seq - b.event.seq)
      : items;
    if (steps.length && ordered.length) dividers.push(steps.length);
    summary.push({ name, first: steps.length, count: ordered.length });
    for (const { file, line, text: raw, event } of ordered) {
      const thread =
        typeof event.thread === "string" ? event.thread : NO_THREAD;
      let lane = lanes.indexOf(thread);
      if (lane < 0) lane = lanes.push(thread) - 1;
      steps.push({
        index: steps.length,
        key: `${file}:${event.seq ?? `line${line}`}`,
        file,
        line,
        seq: event.seq,
        type: event.type,
        thread,
        lane,
        text: raw,
        event,
      });
    }
  }
  return { steps, lanes, dividers, files: summary };
}

export function lockSpans(steps) {
  const spans = [],
    open = new Map();
  const slot = (s) => `${s.file}\u0000${s.thread}\u0000${s.event.data?.lock}`;
  const close = (span) => {
    span.from = span.waitStart ?? span.acquired ?? span.released ?? span.failed;
    span.to = span.released ?? span.acquired ?? span.failed ?? span.waitStart;
    spans.push(span);
  };
  const blank = (s) => ({
    file: s.file,
    thread: s.thread,
    lock: s.event.data?.lock,
    lane: s.lane,
    waitStart: null,
    acquired: null,
    released: null,
    failed: null,
    from: null,
    to: null,
    contended: null,
    wait_ns: null,
    hold_ns: null,
  });
  const field = (s, name) =>
    durationFields({ text: s.text, event: s.event }).find(
      ([n]) => n === name,
    )?.[1] ?? null;
  for (const s of steps) {
    const key = slot(s);
    switch (s.type) {
      case "lock.wait_start": {
        const stale = open.get(key);
        if (stale) close(stale);
        open.set(key, { ...blank(s), waitStart: s.index });
        break;
      }
      case "lock.acquired": {
        let span = open.get(key);
        if (!span || span.acquired !== null) {
          if (span) close(span);
          span = blank(s);
          open.set(key, span);
        }
        span.acquired = s.index;
        span.contended = s.event.data.contended ?? null;
        span.wait_ns = field(s, "wait_ns");
        break;
      }
      case "lock.acquire_failed": {
        const span = open.get(key) ?? blank(s);
        span.failed = s.index;
        span.wait_ns = field(s, "wait_ns");
        open.delete(key);
        close(span);
        break;
      }
      case "lock.released": {
        const span = open.get(key) ?? blank(s);
        span.released = s.index;
        span.hold_ns = field(s, "hold_ns");
        open.delete(key);
        close(span);
        break;
      }
    }
  }
  for (const span of open.values()) close(span);
  return spans.sort((a, b) => a.from - b.from || a.to - b.to);
}

export function recordingHeader(meta) {
  const sha = meta?.source?.sha,
    os = meta?.os?.name,
    version = meta?.toolchain?.version,
    impl = meta?.toolchain?.implementation,
    date = meta?.date_utc;
  if (
    typeof sha !== "string" ||
    sha.length < 7 ||
    typeof os !== "string" ||
    typeof version !== "string" ||
    typeof impl !== "string" ||
    typeof date !== "string" ||
    date.length < 10
  ) {
    throw new Error(
      "the recording metadata lacks its source commit, environment or date",
    );
  }
  return `Recording of a real native run · server.py @ ${sha.slice(0, 7)} · ${os}, ${impl === "cpython" ? "CPython" : impl} ${version} · captured ${date.slice(0, 10)}`;
}
