// Streaming C ABI from dkaraush/tinyasr. A worker owns one session until mic stop.
let api, session, committed = false;
const decode = (p) => {
  const bytes = new Uint8Array(api.memory.buffer);
  return new TextDecoder().decode(bytes.subarray(p, bytes.indexOf(0, p)));
};
function put(bytes) {
  const p = api.tinyasr_alloc(bytes.byteLength);
  new Uint8Array(api.memory.buffer, p, bytes.byteLength).set(bytes);
  return p;
}
const hashes = {
  "tinylid.bin.gz":
    "3c5a84e8ef21c8245f07a9fe1f3ea2c0bf1366b2a2db7ecc26668d491ecf8e79",
  "bn.tzf.gz":
    "acf676cdf33b97072f83224a5af7af105f1a4d86d7e448b6a4afc5d387cba791",
  "en-ru-uk.tzf.gz":
    "5215d4e6c90b9c119f1267862d83833ba5b6ea9c28c5df4ebefe4265e26f2f53",
  "silero_vad.onnx.gz":
    "4f4fd094f7d05a852d037c5c190c91fd2c0b87047f4f788da63ad7322e7fbc13",
  "tinyasr.wasm":
    "feaf674f85b66ff80243397f3c10f103d5eef92ffae277490601ea45af2eb0e7",
};
async function asset(file) {
  const response = await fetch("/models/" + file);
  if (!response.ok) throw Error(file);
  const bytes = await response.arrayBuffer();
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  if (Array.from(digest, b => b.toString(16).padStart(2,"0")).join("") !== hashes[file])
    throw Error("Unverified speech asset: " + file);
  const verified = new Response(bytes);
  const body = file.endsWith(".gz")
    ? new Response(verified.body.pipeThrough(new DecompressionStream("gzip")))
    : verified;
  return new Uint8Array(await body.arrayBuffer());
}
const handles = {},
  codes = {};
let mode,
  lid,
  err,
  n,
  current,
  pieces = [],
  quiet = 0,
  heard = 0,
  active = false;
async function init(lang) {
  mode = lang;
  const wasm = await asset("tinyasr.wasm");
  api = (
    await WebAssembly.instantiate(wasm, {
      env: { now: () => performance.now() / 1000 },
    })
  ).instance.exports;
  err = put(new Uint8Array(512));
  const vad = await asset("silero_vad.onnx.gz"),
    v = put(vad);
  for (const code of mode === "auto" ? ["bn", "en"] : [mode]) {
    const bytes = await asset(code === "bn" ? "bn.tzf.gz" : "en-ru-uk.tzf.gz"),
      p = put(bytes);
    handles[code] = api.tinyasr_load(p, bytes.length, v, vad.length, err, 512);
    api.tinyasr_dealloc(p, bytes.length);
    if (!handles[code]) throw Error(decode(err));
    codes[code] = put(new TextEncoder().encode(code + "\0"));
  }
  api.tinyasr_dealloc(v, vad.length);
  if (mode === "auto") {
    const bytes = await asset("tinylid.bin.gz"),
      p = put(bytes);
    lid = api.tinylid_load(p, bytes.length);
    api.tinyasr_dealloc(p, bytes.length);
    if (!lid) throw Error("Language model unavailable");
    n = api.tinylid_num_languages(lid);
    for (let i = 0; i < n; i++)
      codes["lid_" + decode(api.tinylid_language(lid, i))] = i;
    if (codes.lid_bn == null || codes.lid_en == null)
      throw Error("Unsupported language pack");
  }
  postMessage({ ready: true });
}
function choose() {
  if (mode !== "auto") return mode;
  const size = pieces.reduce((sum, a) => sum + a.length, 0);
  const p = api.tinylid_alloc(size * 4),
    out = api.tinylid_alloc(n * 4);
  const x = new Float32Array(api.memory.buffer, p, size);
  let k = 0;
  for (const a of pieces) {
    x.set(a, k);
    k += a.length;
  }
  const rc = api.tinylid_predict(lid, p, size, 16000, 0, out);
  const probs = new Float32Array(api.memory.buffer, out, n).slice();
  api.tinylid_dealloc(p, size * 4);
  api.tinylid_dealloc(out, n * 4);
  if (rc !== 0) return current || "bn";
  return probs[codes.lid_en] > probs[codes.lid_bn] ? "en" : "bn";
}
function emit(ptr) {
  for (const event of JSON.parse(decode(ptr))) {
    if (!["partial", "commit"].includes(event.type)) continue;
    const words = event.words || [...(event.open || []), ...(event.tail || [])];
    const value = words
      .map((w, i) => (i && !w.join ? " " : "") + w.text)
      .join("")
      .trim();
    if (value && event.type === "commit") committed = true;
    if (value)
      postMessage({ value, final: event.type === "commit", lang: current });
  }
}
function push(a) {
  const p = put(new Uint8Array(a.buffer, a.byteOffset, a.byteLength));
  emit(api.tinyasr_session_push(session, p, a.length));
  api.tinyasr_dealloc(p, a.byteLength);
}
function begin(language = choose()) {
  current = language;
  session = api.tinyasr_session_new(
    handles[current],
    codes[current],
    api.tinyasr_clock(),
    4,
    0,
    err,
    512,
  );
  if (!session) throw Error(decode(err));
  for (const a of pieces) push(a);
  pieces = [];
}
function flush() {
  if (!session && active) begin();
  else if (session && pieces.length) routeWindow(true);
  if (session) {
    emit(api.tinyasr_session_finish(session));
    api.tinyasr_session_free(session);
  }
  if (active && heard >= 8192 && !committed) postMessage({missed:true});
  committed = false;
  session = 0;
  active = false;
  pieces = [];
  quiet = heard = 0;
}
// Buffer each new language window once. A switch commits the prior decoder
// before replaying the buffered PCM to the other model, without duplicating it.
function routeWindow(last) {
  const count = pieces.reduce((sum, a) => sum + a.length, 0);
  if (!last && count < 32000) return;
  const language = count >= 16000 ? choose() : current;
  if (language !== current) {
    emit(api.tinyasr_session_finish(session));
    api.tinyasr_session_free(session);
    begin(language);
  } else {
    for (const a of pieces) push(a);
    pieces = [];
  }
}
// Use short pauses to re-evaluate the language. Keep a little pre-roll for quiet consonants.
function audio(a) {
  const rms = Math.sqrt(a.reduce((s, x) => s + x * x, 0) / a.length);
  if (rms > 0.003) {
    quiet = 0;
    active = true;
    heard += a.length;
  } else quiet += a.length;
  if (session && mode !== "auto") push(a);
  else {
    pieces.push(a);
    if (session) routeWindow(false);
  }
  if (!active) {
    if (pieces.length > 3) pieces.shift();
    return;
  }
  if (!session && (mode !== "auto" || heard >= 32000)) begin();
  if (quiet >= (mode === "auto" ? 8000 : 12500) || heard >= 320000) flush();
}
onmessage = async ({ data }) => {
  try {
    if (data === "flush") {
      flush();
      postMessage({ flushed: true });
      return;
    }
    if (typeof data === "string") return await init(data);
    audio(data);
  } catch (e) {
    postMessage({ error: String(e) });
  }
};
