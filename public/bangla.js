// Adapted from Md Hasibur Rahman (Evan), docs/stt-worker.js, v2.1.
// https://github.com/Evan-CSE/bangla-speech-to-text
// CC BY-NC 4.0 https://creativecommons.org/licenses/by-nc/4.0/
// Changes: same-origin assets, verification, speech segmentation and ordered flushes.
"use strict";
const SR = 16000, FRAME = 320, MARKS = "।,?!";
let model, manifest;
async function getFile(name) {
  const res = await fetch("/models/" + name);
  if (!res.ok) throw Error("Unavailable: " + name);
  const bytes = await res.arrayBuffer();
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256",bytes));
  if (Array.from(digest, x=>x.toString(16).padStart(2,"0")).join("") !== manifest[name][1])
    throw Error("Checksum mismatch: " + name);
  return bytes;
}
async function loadModel() {
  manifest = await (await fetch("/bangla.json")).json();
  importScripts("/models/ort.wasm.min.js");
  ort.env.wasm.wasmPaths = new URL("/models/", self.location.href).href;
  ort.env.wasm.numThreads = 1;
  const [vocabData,marks,mel,bytes] = await Promise.all(
    ["vocab.json","marks.json","mel_filters.bin","model_int8.onnx"].map(getFile));
  const parse = data => JSON.parse(new TextDecoder().decode(data));
  const vocab = parse(vocabData), markPush = parse(marks).mark_push;
  const filters = new Float32Array(mel);
  const session = await ort.InferenceSession.create(bytes, {executionProviders: ["wasm"]});
  // Each of the 80 filters looks only at a few neighbouring tones: remember the first and the last one.
  const from = new Int32Array(80).fill(200), to = new Int32Array(80);
  for (let m = 0; m < 80; m++) for (let k = 0; k <= 200; k++) if (filters[k * 80 + m] > 0) {
    from[m] = Math.min(from[m], k);
    to[m] = k;
  }
  return {vocab, markPush, filters, from, to, session, markIds: [...MARKS].map(m => vocab.indexOf(m))};
}

const COS = new Float64Array(400), SIN = new Float64Array(400);
for (let i = 0; i < 400; i++) { COS[i] = Math.cos(2 * Math.PI * i / 400); SIN[i] = Math.sin(2 * Math.PI * i / 400); }

function fourier(x) {
  const n = x.length, turn = 400 / n;
  const re = new Float64Array(n), im = new Float64Array(n);
  if (n % 2 === 1) {
    for (let k = 0; k < n; k++) for (let i = 0; i < n; i++) {
      const a = (k * i * turn) % 400;
      re[k] += x[i] * COS[a];
      im[k] -= x[i] * SIN[a];
    }
    return [re, im];
  }
  const half = n / 2, even = new Float64Array(half), odd = new Float64Array(half);
  for (let i = 0; i < half; i++) { even[i] = x[2 * i]; odd[i] = x[2 * i + 1]; }
  const [er, ei] = fourier(even), [or, oi] = fourier(odd);
  for (let k = 0; k < half; k++) {
    const c = COS[k * turn], s = SIN[k * turn];
    const r = or[k] * c + oi[k] * s, i = oi[k] * c - or[k] * s;
    re[k] = er[k] + r; im[k] = ei[k] + i;
    re[k + half] = er[k] - r; im[k + half] = ei[k] - i;
  }
  return [re, im];
}

// Sound -> mel picture [80, time], the same steps as the Whisper feature extractor.
function makeMel(piece) {
  const {filters, from, to} = model;
  const length = Math.ceil(piece.length / FRAME) * FRAME;
  const sound = new Float64Array(length + 400);              // 200 mirrored samples on each side
  sound.set(piece, 200);
  for (let i = 1; i <= 200; i++) {
    sound[200 - i] = sound[200 + i];
    sound[199 + length + i] = sound[199 + length - i];
  }
  const time = length / 160;
  const mel = new Float32Array(80 * time);
  const cut = new Float64Array(400), power = new Float64Array(201);
  let loudest = -Infinity;
  for (let t = 0; t < time; t++) {
    for (let i = 0; i < 400; i++) cut[i] = sound[t * 160 + i] * (0.5 - 0.5 * COS[i]);
    const [re, im] = fourier(cut);
    for (let k = 0; k <= 200; k++) power[k] = re[k] * re[k] + im[k] * im[k];
    for (let m = 0; m < 80; m++) {
      let sum = 0;
      for (let k = from[m]; k <= to[m]; k++) sum += power[k] * filters[k * 80 + m];
      const value = Math.log10(Math.max(sum, 1e-10));
      mel[m * time + t] = value;
      if (value > loudest) loudest = value;
    }
  }
  for (let i = 0; i < mel.length; i++) mel[i] = (Math.max(mel[i], loudest - 8) + 4) / 4;
  return [mel, time];
}

// The best character of every frame -> words with times. Repeated characters count once, 0 is skipped.
function readWords(scores, frames, offset) {
  const {vocab, markPush, markIds} = model;
  const size = vocab.length, words = [], space = vocab.indexOf(" ");
  let letters = "", first = 0, last = 0, previous = 0;
  for (let frame = 0; frame <= frames; frame++) {
    let id = space;                                          // the extra space at the end closes the last word
    if (frame < frames) {
      for (const m of markIds) scores[frame * size + m] += markPush;
      id = 0;
      for (let c = 1; c < size; c++) if (scores[frame * size + c] > scores[frame * size + id]) id = c;
    }
    if (id !== previous && id !== 0) {
      const letter = vocab[id];
      if (letter !== " ") {
        if (!letters) first = last = frame;
        letters += letter;
        if (!MARKS.includes(letter)) last = frame;           // a mark has no sound: it does not move the end
      } else if (letters) {
        words.push({
          word: letters.replace(/([।,?!])[।,?!]+/g, "$1").normalize("NFC"),      // never two marks after each other
          start: Math.round((offset + first * FRAME) / SR * 100) / 100,
          end: Math.round((offset + (last + 1) * FRAME) / SR * 100) / 100,
        });
        letters = "";
      }
    }
    previous = id;
  }
  return words;
}


// The input is 16 kHz mono PCM from MedScript's AudioWorklet. Retain a
// short lead-in and wait for a pause before finalizing each utterance.
let chunks = [], length = 0, voiced = 0, quiet = 0;
async function finishTurn() {
  const frames = chunks, size = length, speech = voiced;
  chunks = [];
  length = voiced = quiet = 0;
  if (speech < SR / 5) return;
  const samples = new Float32Array(size);
  let pos = 0;
  for (const a of frames) { samples.set(a,pos); pos += a.length; }
  const [mel,time] = makeMel(samples);
  const input = new ort.Tensor("float32",mel,[1,80,time]);
  const result = await model.session.run({mel:input});
  try {
    const scores = result.log_probs;
    const value = readWords(scores.data,scores.dims[1],0).map(w=>w.word).join(" ").trim();
    postMessage(/[\p{L}\p{N}]/u.test(value) ? {value,final:true,lang:"bn"} : {missed:true});
  } finally {
    input.dispose();
    for (const tensor of Object.values(result)) tensor.dispose();
  }
}
async function processFrame(data) {
  if (typeof data === "string" && data !== "flush") {
    model = await loadModel();
    postMessage({ready:true});
    return;
  }
  if (data === "flush") {
    await finishTurn();
    postMessage({flushed:true});
    return;
  }
  const rms = Math.sqrt(data.reduce((sum,x)=>sum+x*x,0)/data.length);
  chunks.push(data);
  length += data.length;
  if (rms > 0.003) { voiced += data.length; quiet = 0; }
  else quiet += data.length;
  if (!voiced) {
    if (chunks.length > 2) length -= chunks.shift().length;
    return;
  }
  if (quiet >= (length > SR*7 ? SR*0.23 : SR*0.65) || length >= SR*13)
    await finishTurn();
}
// Serialize inference and acknowledgements, including during shared-mic handoff.
let queue = Promise.resolve(), failed = false;
self.onmessage = ({data}) => {
  queue = queue.then(()=>failed ? undefined : processFrame(data)).catch(error=>{
    failed = true;
    postMessage({error:String(error)});
  });
  return queue;
};
