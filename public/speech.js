// Streaming C ABI from dkaraush/tinyasr. A worker owns one session until mic stop.
let api, session;
const decode = (p) => {
  const bytes = new Uint8Array(api.memory.buffer);
  return new TextDecoder().decode(bytes.subarray(p, bytes.indexOf(0, p)));
};
function put(bytes) {
  const p = api.tinyasr_alloc(bytes.byteLength);
  new Uint8Array(api.memory.buffer, p, bytes.byteLength).set(bytes);
  return p;
}
async function asset(file) {
  const response = await fetch("/models/" + file);
  if (!response.ok) throw Error(file);
  const body = file.endsWith(".gz")
    ? new Response(response.body.pipeThrough(new DecompressionStream("gzip")))
    : response;
  return new Uint8Array(await body.arrayBuffer());
}
async function init(lang) {
  const [wasm, model, vad] = await Promise.all([
    asset("tinyasr.wasm"),
    asset(lang === "bn" ? "bn.tzf.gz" : "en-ru-uk.tzf.gz"),
    asset("silero_vad.onnx.gz"),
  ]);
  api = (
    await WebAssembly.instantiate(wasm, {
      env: { now: () => performance.now() / 1000 },
    })
  ).instance.exports;
  const err = put(new Uint8Array(512)),
    mp = put(model),
    vp = put(vad);
  const handle = api.tinyasr_load(mp, model.length, vp, vad.length, err, 512);
  api.tinyasr_dealloc(mp, model.length);
  api.tinyasr_dealloc(vp, vad.length);
  if (!handle) throw Error(decode(err));
  session = api.tinyasr_session_new(
    handle,
    put(new TextEncoder().encode(lang + "\0")),
    api.tinyasr_clock(),
    4,
    0,
    err,
    512,
  );
  if (!session) throw Error(decode(err));
  postMessage({ ready: true });
}
onmessage = async ({ data }) => {
  try {
    if (typeof data === "string") return await init(data);
    const p = put(new Uint8Array(data.buffer));
    const events = JSON.parse(
      decode(api.tinyasr_session_push(session, p, data.length)),
    );
    api.tinyasr_dealloc(p, data.byteLength);
    for (const event of events) {
      if (!["commit", "partial"].includes(event.type)) continue;
      const words = event.words || [
        ...(event.open || []),
        ...(event.tail || []),
      ];
      const value = words
        .map((w, i) => (i && !w.join ? " " : "") + w.text)
        .join("")
        .trim();
      if (value) postMessage({ value, final: event.type === "commit" });
    }
  } catch (e) {
    postMessage({ error: String(e) });
  }
};
