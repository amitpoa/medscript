const $ = (id) => document.getElementById(id),
  show = (id, yes = true) => ($(id).hidden = !yes),
  text = (id, t) => ($(id).textContent = t);
let sample = false;
const invite = location.hash.slice(1),
  host = !invite,
  tracks = {},
  senders = {},
  incoming = new MediaStream();
let socket,
  peer,
  channel,
  iceServers,
  closed = false,
  permitted = false,
  other = "",
  summary = "",
  timer;
const signal = (type, data = {}) => {
  if (socket?.readyState === 1) socket.send(JSON.stringify({ type, ...data }));
};
const send = (type, data = {}) => {
  if (channel?.readyState === "open")
    channel.send(JSON.stringify({ type, ...data }));
};
const name = () => $("name").value.trim();
if (!host) {
  show("sample", false);
  text("role", "Patient");
  text("heading", "Join your visit");
  text("intro", "Enter a name your clinician will recognize.");
  text("start", "Request to join →");
  $("name").placeholder = "Your name";
  show("intake");
}
$("name").oninput = () =>
  text(
    "avatar",
    name()
      .split(/\s+/)
      .map((s) => s[0])
      .join("")
      .slice(0, 2)
      .toUpperCase() || "ME",
  );
function modal(title, body, review = false) {
  text("dialogTitle", title);
  text("detail", body);
  show("approve", review);
  $("dialog").showModal();
}
$("help").onclick = () =>
  modal(
    "How it works",
    "1. Enable your microphone or camera when ready. Only enabled devices are shared after admission.\n\n2. The clinician creates a room and shares the invite privately. The patient enters a name and requests admission. Verify identities independently.\n\n3. For captions, both people must opt in. Captions start with each live mic. For a shared computer, select the two-tab option in both tabs and take turns.\n\n4. The clinician reviews and sends next steps. Save the summary before leaving. Rooms expire after 90 minutes.\n\nUse fictional information only. This app cannot verify identities or provide emergency care.",
  );
$("close").onclick = () => $("dialog").close();
function mediaState() {
  send("media", { video: !!tracks.video, audio: !!tracks.audio?.enabled });
}
for (const [kind, key, label] of [
  ["audio", "mic", "Mic"],
  ["video", "cam", "Camera"],
]) {
  const btn = $(key);
  btn.onclick = async () => {
    btn.disabled = true;
    try {
      if (tracks[kind]) {
        if (kind === "audio") await pauseSpeech();
        tracks[kind].stop();
        delete tracks[kind];
      } else {
        const stream = await navigator.mediaDevices.getUserMedia({
          [kind]:
            kind === "video"
              ? { width: { ideal: 640 }, height: { ideal: 360 } }
              : true,
        });
        if (closed) {
          stream.getTracks().forEach((t) => t.stop());
          return;
        }
        const track = (tracks[kind] = stream.getTracks()[0]);
        track.onended = () => {
          if (tracks[kind] === track) btn.click();
        };
      }
      if (kind === "audio" && shared && permitted && tracks.audio)
        tracks.audio.enabled = myTurn;
      await senders[kind]?.replaceTrack(tracks[kind] || null);
      if (kind === "video") {
        $("local").srcObject = tracks.video
          ? new MediaStream([tracks.video])
          : null;
        show("local", !!tracks.video);
      }
      if (kind === "audio" && permitted) syncMic();
      mediaState();
      btn.classList.toggle("on", !!tracks[kind]);
      text(key, label + (tracks[kind] ? " on" : " off"));
      text(
        "hint",
        tracks.audio
          ? "Your microphone is on. Use headphones to reduce echo."
          : "Your microphone is off. Turn it on to speak.",
      );
    } catch {
      text(
        "hint",
        label +
          " unavailable. Check browser permissions and use HTTPS or localhost.",
      );
    } finally {
      btn.disabled = false;
    }
  };
}
$("start").onclick = () => {
  if (!name()) {
    $("name").focus();
    return text("hint", "Enter your display name first.");
  }
  if ($("evan").checked) $("language").value = "recover";
  $("start").disabled = true;
  socket = new WebSocket(
    (location.protocol === "https:" ? "wss://" : "ws://") +
      location.host +
      "/signal",
  );
  socket.onopen = () =>
    signal(host ? "create" : "join", { id: invite, name: name() });
  socket.onclose = () =>
    finish(
      peer
        ? "The visit ended. Save any approved summary before closing."
        : "Room unavailable, declined or disconnected. Request a fresh link or retry.",
    );
  let queue = Promise.resolve();
  socket.onmessage = (e) => {
    queue = queue
      .then(() => handle(JSON.parse(e.data)))
      .catch((e) => {
        finish(
          "Unable to connect. Create a fresh room and check your network.",
        );
      });
  };
};
async function handle(m) {
  if (closed) return;
  switch (m.type) {
    case "created":
    case "waiting":
      iceServers = m.iceServers;
      show("setup", false);
      show("waiting");
      show("end");
      show("invite", host);
      text("stage", "WAITING ROOM");
      text("status", "Waiting");
      if (host) {
        $("link").value = location.origin + "/#" + m.id;
        if (["127.0.0.1", "localhost"].includes(location.hostname))
          text(
            "network",
            "Local test link. Open in another tab on this computer.",
          );
      } else {
        text("waitTitle", "Waiting for admission");
        text("pending", "Your clinician will let you in.");
      }
      break;
    case "request":
      text("pending", m.name + " wants to join");
      show("decision");
      break;
    case "left":
      show("decision", false);
      text("pending", "Waiting for patient…");
      break;
    case "admitted":
      show("waiting", false);
      text("status", "Connecting…");
      $("local").classList.add("live");
      peer = new RTCPeerConnection({ iceServers });
      if (host)
        for (const kind of ["audio", "video"]) {
          const tr = peer.addTransceiver(kind, { direction: "sendrecv" });
          senders[kind] = tr.sender;
          await tr.sender.replaceTrack(tracks[kind] || null);
        }
      peer.onicecandidate = (e) => {
        if (e.candidate) signal("candidate", { candidate: e.candidate });
      };
      peer.ontrack = (e) => {
        incoming.addTrack(e.track);
        $("remote").srcObject = incoming;
        $("remote")
          .play()
          .catch(() => show("play"));
      };
      peer.onconnectionstatechange = () => {
        if (peer.connectionState === "failed")
          finish("Connection failed. Check network and TURN settings.");
        if (peer.connectionState === "disconnected")
          text("status", "Connection interrupted");
        if (peer.connectionState === "connected") text("status", "Connected");
      };
      timer = setTimeout(
        () => finish("Connection timed out. Check network and TURN settings."),
        45000,
      );
      if (host) {
        wire(peer.createDataChannel("visit"));
        await describe();
      } else peer.ondatachannel = (e) => wire(e.channel);
      break;
    case "description":
      await peer.setRemoteDescription(m.description);
      if (!host) {
        for (const t of peer.getTransceivers()) {
          const k = t.receiver.track.kind;
          senders[k] = t.sender;
          t.direction = "sendrecv";
          await t.sender.replaceTrack(tracks[k] || null);
        }
        await describe();
      }
      break;
    case "candidate":
      await peer.addIceCandidate(m.candidate);
  }
}
async function describe() {
  await peer.setLocalDescription();
  signal("description", { description: peer.localDescription });
}
$("copy").onclick = async () => {
  try {
    await navigator.clipboard.writeText($("link").value);
    text("copy", "Link copied ✓");
  } catch {
    $("link").select();
    text("copy", "Select and copy the link above");
  }
};
$("admit").onclick = () => signal("admit");
$("reject").onclick = () => signal("reject");
$("play").onclick = async () => {
  await $("remote").play();
  show("play", false);
};
function wire(dc) {
  channel = dc;
  dc.onopen = () => {
    clearTimeout(timer);
    text("stage", "IN CONSULTATION");
    text("status", "Connected");
    text("badge", "Remote participant");
    text("who", "Audio only");
    send("intro", {
      name: name(),
      allow: $("allow").checked,
      shared: $("shared").checked,
      reason: $("reason").value,
    });
    mediaState();
  };
  dc.onclose = () =>
    finish("Visit ended. Save any approved summary before closing.");
  dc.onmessage = (e) => {
    if (typeof e.data !== "string" || e.data.length > 16000) return;
    let m;
    try {
      m = JSON.parse(e.data);
    } catch {
      return;
    }
    if (!m) return;
    if (m.type === "intro" && !other && typeof m.name === "string") {
      other = m.name.slice(0, 60) || "Guest";
      text("party", other);
      text("avatar", other.slice(0, 2).toUpperCase());
      text("title", "Visit with " + other);
      show("visit");
      show("editor", host);
      show("receipt", !host);
      document.body.classList.add("inCall");
      intake = String(m.reason || "").slice(0, 1500);
      if (host) draft();
      shared = m.shared === true && $("shared").checked;
      permitted = m.allow === true && $("allow").checked;
      show("speech", permitted);
      show("attachRow", permitted && host);
      show("turn", shared);
      if (permitted) {
        if (shared) {
          $("remote").muted = true;
          show("play", false);
          text(
            "theirState",
            "Shared test · Only the active tab captures speech.",
          );
          text(
            "hint",
            "Use Speak in this tab to switch roles. Remote playback is muted for this test.",
          );
        }
        syncMic();
      } else
        text(
          "hint",
          "Automatic notes off. Both people must opt in before joining.",
        );
    }
    if (m.type === "withdraw") withdraw();
    if (m.type === "floor" && shared && permitted) {
      myTurn = false;
      syncMic();
      flushSpeech().then(() => {
        if (permitted) send("floorReady");
      });
    }
    if (m.type === "floorReady" && shared && permitted) {
      myTurn = true;
      paused = false;
      syncMic();
    }
    if (m.type === "transcribing" && permitted)
      text(
        "theirState",
        remoteRole + " · " + (m.on ? "Captions active" : "Captions off"),
      );
    if (m.type === "flushRequest" && !host && permitted)
      flushSpeech().then(() => send("flushed", { id: m.id }));
    if (m.type === "flushed" && host && m.id === reviewId) ack?.();
    if (m.type === "media") {
      show("remote", m.video === true);
      text("badge", m.audio ? "Remote mic on" : "Remote mic off");
    }
    if (
      m.type === "caption" &&
      permitted &&
      typeof m.value === "string" &&
      m.value.trim()
    )
      caption(remoteRole, m.value, m.final === true, m.lang);
    if (!host && m.type === "reportPart" && typeof m.value === "string") {
      if (m.first) incomingReport = "";
      if (incomingReport.length + m.value.length > 400000) return;
      incomingReport += m.value;
      if (m.last) {
        receipt(incomingReport);
        incomingReport = "";
        send("received");
      }
    }
    if (host && m.type === "received")
      text("delivery", "Delivered to the patient’s browser.");
  };
}
function receipt(value) {
  show("receipt");
  const article = $("report");
  article.replaceChildren();
  const headings = new Set([...Object.values(sections), "Additional clinician notes", "Conversation · automatic transcript"]);
  for (const [index, line] of value.split("\n").entries()) {
    if (!line) continue;
    const el = document.createElement(!index ? "h3" : headings.has(line) ? "h4" : "div");
    el.textContent = line;
    if (line === "Not recorded") el.className = "absent";
    article.append(el);
  }
  show("print");
}
// Automatic notes retain the words spoken. Review is required before sharing.
const localRole = host ? "Clinician" : "Patient",
  remoteRole = host ? "Patient" : "Clinician";
let intake = "",
  shared = false,
  myTurn = host,
  revision = 0,
  snapshot = -1,
  reviewId = 0,
  ack,
  incomingReport = "";
const turns = [],
  locked = new Set();
const sections = {
  concern: "S · Subjective — presenting concerns",
  history: "S · History, medications and allergies",
  objective: "O · Objective — clinician-reported findings",
  assessment: "A · Assessment stated by clinician",
  plan: "P · Plan and instructions",
  follow: "P · Follow-up",
  discussion: "Additional discussion for review",
};
for (const [id, label] of Object.entries(sections)) {
  const l = document.createElement("label"),
    field = document.createElement("textarea"),
    reset = document.createElement("button");
  l.htmlFor = field.id = id;
  l.textContent = label;
  field.placeholder = "Not captured";
  reset.textContent = "Restore from conversation";
  reset.hidden = true;
  field.oninput = () => {
    revision++;
    locked.add(id);
    reset.hidden = false;
  };
  reset.onclick = () => {
    revision++;
    locked.delete(id);
    reset.hidden = true;
    draft();
  };
  $("fields").append(l, field, reset);
}
// Local nearest-neighbour classifier. Use only the original sentence as evidence.
// Fit character n-grams to bilingual examples. Abstain on weak similarity.
const examples = {
  history: ["previous surgery", "family history", "currently taking medication", "drug allergies", "allergic to penicillin", "আগে অপারেশন হয়েছে", "নিয়মিত ওষুধ খাই", "অ্যালার্জি আছে", "ডায়াবেটিস আছে"],
  objective: ["blood pressure measured", "pulse rate is", "oxygen saturation", "temperature is", "examination reveals", "on examination", "রক্তচাপ মাপা হয়েছে", "তাপমাত্রা", "পরীক্ষায় দেখা যাচ্ছে"],
  assessment: ["my impression is", "I suspect", "most likely", "consistent with", "working diagnosis", "আমার ধারণা", "মনে হচ্ছে", "সম্ভবত"],
  plan: ["I recommend", "please schedule", "we will arrange", "continue taking", "I will refer", "please bring", "বিশ্রাম নেবেন", "পরীক্ষা করাবেন", "রিপোর্ট পাঠান"],
  follow: ["follow up", "next appointment", "come back", "return in", "review in", "আবার দেখা", "ফলো আপ", "দিন পর আসবেন"],
};
function features(t) {
  const v = new Set();
  for (const token of t.normalize("NFC").toLowerCase().split(/[^\p{L}\p{M}]+/u)) {
    if (token.length < 3) continue;
    const w = "^" + token + "$";
    for (let i=0; i<=w.length-3; i++) v.add(w.slice(i,i+3));
  }
  return v;
}
const training = Object.entries(examples).flatMap(([id, rows]) =>
  rows.map(row => [id, features(row)]));
function predict(role, line) {
  const v = features(line);
  let score = 0.54, label;
  for (const [id, x] of training) {
    if ((role === "Patient") !== (id === "history")) continue;
    let matches = 0;
    for (const k of x) if (v.has(k)) matches++;
    const similarity = matches / Math.sqrt(v.size * x.size);
    if (matches >= 5 && similarity > score) {
      label = id;
      score = similarity;
    }
  }
  return label;
}
function classify(role, line) {
  const t = line.normalize("NFC").trim();
  if (!t || /^(hello|hi|okay|thanks|thank you|হ্যালো|ধন্যবাদ|আচ্ছা)[.!। ]*$/iu.test(t)) return;
  if (role === "Patient") {
    if (/[?？]/u.test(t)) return "concern";
    return predict(role,t) || (/allerg|history|medication|previous|taking|diabet|অ্যালার্জি|এলার্জি|ইতিহাস|ডায়াবেট|আগে থেকে|ওষুধ|ঔষধ/iu.test(t) ? "history" : "concern");
  }
  if (/[?？]/u.test(t) || /^(do you|did you|are you|have you|can you|what|when|how|where|is there|any |which|আপনার কি |আপনি কি |কতদিন|কবে |কী )/iu.test(t)) return;
  if (/follow[ -]?up|see (you|me)|come back|return in|review in|next visit|next appointment|ফলো[ -]?আপ|আবার (আস|দেখা)|পরে আস|পর দেখা|পরে দেখা|পর আস|পরের ভিজিট/iu.test(t)) return "follow";
  if (/\b(please|schedule|bring|arrange|refer|recommend|send|avoid|continue|stop|start|take|plan|order|check|need to|should|will review)\b|করুন|করবেন|করতে হবে|করাবেন|নেবেন|নিন|খাবেন|দেখাবেন|পাঠান|দেবেন|নিয়ে আস|লাগবে/iu.test(t)) return "plan";
  if (/assessment|impression|diagnos|suspect|suggests|likely|মনে হচ্ছে|সম্ভবত/iu.test(t)) return "assessment";
  if (/exam shows|on examination|পরীক্ষায়|(?:bp|spo2|pulse|temperature|রক্তচাপ|তাপমাত্রা).*?[0-9০-৯]/iu.test(t)) return "objective";
  return predict(role,t) || "discussion";
}
function draft() {
  if (!host) return;
  const values = Object.fromEntries(
    Object.keys(sections).map((id) => [id, new Set()]),
  );
  if (intake) values.concern.add("Intake — " + intake);
  let question = "";
  for (const turn of turns) {
    for (const sentence of turn.value.split(/(?<=[.!?।])\s+|(?<=।)(?=\S)/u)) {
      const id = classify(turn.role, sentence);
      if (turn.role === "Clinician") {
        question = !id && /[?？]/u.test(sentence) ? sentence : "";
      }
      if (id) {
        const brief =
          turn.role === "Patient" &&
          question &&
          sentence.split(/\s+/).length <= 5;
        values[id].add(
          brief
            ? "Clinician: " + question + " / Patient: " + sentence
            : (id === "concern" ? "Patient reports — " :
               id === "history" ? "Patient history — " :
               id === "discussion" ? "Clinician — " : "") + sentence,
        );
        if (turn.role === "Patient") question = "";
      }
    }
  }
  for (const [id, entries] of Object.entries(values))
    if (!locked.has(id)) $(id).value = [...entries].join("\n");
  text(
    "draftStatus",
    turns.length
      ? turns.length + " captured turns · Check the draft before sharing."
      : "No speech captured yet. You can also type a note.",
  );
}
function report() {
  const lines = [
    "MedScript  /  Teleconsultation · SOAP note",
    "Fictional visit only · Extractive draft reviewed in clinician view",
    new Date().toISOString(),
    "Clinician — " + name(),
    "Patient — " + other,
  ];
  for (const [id, title] of Object.entries(sections))
    lines.push("", title, $(id).value.trim() || "Not recorded");
  if ($("extra").value.trim())
    lines.push("", "Additional clinician notes", $("extra").value);
  if ((sample || permitted) && $("attach").checked)
    lines.push(
      "",
      "Conversation · automatic transcript",
      ...turns.map((t) => t.time + " · " + t.role + (t.typed ? " (typed)" : "") + " — " + t.value),
    );
  return lines.join("\n");
}
$("review").onclick = async () => {
  $("review").disabled = true;
  try {
    if (permitted) {
      text("delivery", "Finishing the last spoken turn…");
      const id = ++reviewId;
      const remote = new Promise((resolve, reject) => {
        const t = setTimeout(
          () =>
            reject(Error("Could not confirm the other microphone. Try again.")),
          18000,
        );
        ack = () => {
          clearTimeout(t);
          resolve();
        };
      });
      send("flushRequest", { id });
      await Promise.all([remote, flushSpeech()]);
    }
    if (closed) return;
    if (
      !Object.keys(sections).some((id) => $(id).value.trim()) &&
      !$("extra").value.trim() &&
      !turns.length
    )
      return text(
        "delivery",
        "No note yet. Check the microphones or enter a note.",
      );
    summary = report();
    if (summary.length > 400000)
      return text(
        "delivery",
        "Report too large. Uncheck the transcript attachment or shorten the note.",
      );
    snapshot = revision;
    text("delivery", "");
    modal("Review the visit note", summary, true);
  } catch (e) {
    text("delivery", e.message);
  } finally {
    $("review").disabled = false;
    ack = null;
  }
};
$("approve").onclick = () => {
  $("dialog").close();
  if (snapshot !== revision || !summary)
    return text(
      "delivery",
      "Conversation changed. Review the updated draft again.",
    );
  if (sample) {
    receipt(summary);
    text("delivery", "Sample approved locally. Nothing was sent.");
    $("receipt").scrollIntoView();
    return;
  }
  if (channel?.readyState !== "open")
    return text("delivery", "Disconnected. Summary was not sent.");
  try {
    for (let i = 0; i < summary.length; i += 2000)
      channel.send(
        JSON.stringify({
          type: "reportPart",
          first: i === 0,
          last: i + 2000 >= summary.length,
          value: summary.slice(i, i + 2000),
        }),
      );
    receipt(summary);
    text("delivery", "Waiting for delivery confirmation…");
  } catch {
    text("delivery", "Delivery failed. Try sending again.");
  }
};
$("print").onclick = () => window.print();
$("end").onclick = () => {
  if (
    confirm(
      "Leave this room for both people? Unsent changes will not be shared.",
    )
  )
    finish("You left the room.");
};
$("again").onclick = () =>
  location.replace(location.origin + "/?new=" + Date.now());
window.addEventListener("pagehide", () => finish("Session closed."));
function finish(message) {
  if (closed) return;
  closed = true;
  clearTimeout(timer);
  stopSpeech();
  socket?.close();
  peer?.close();
  $("dialog").close();
  Object.values(tracks).forEach((t) => t.stop());
  for (const id of [
    "setup",
    "waiting",
    "mic",
    "cam",
    "end",
    "local",
    "remote",
    "speech",
    "subtitle",
    "review",
    "play",
  ])
    show(id, false);
  show("again");
  text("stage", "SESSION CLOSED");
  text("status", "Offline");
  text("hint", message);
  text("who", "Room closed");
  text("badge", "Disconnected");
  text("title", "Visit ended");
  if ($("visit").hidden) {
    show("visit");
    show("editor", false);
    text("party", "");
    $("visit").querySelector("h2").textContent = "Room closed";
  }
}
let worker,
  ctx,
  subTimer,
  ready = false,
  flushWait,
  paused = false;
const partial = {};
function caption(role, value, final, lang) {
  text("subtitle", role + " · " + value.slice(-130));
  show("subtitle");
  clearTimeout(subTimer);
  subTimer = setTimeout(() => show("subtitle", false), 5500);
  partial[role] = final ? "" : role + " · " + value;
  text("partial", Object.values(partial).filter(Boolean).join(" / "));
  if (!final) return;
  const time = new Date().toLocaleTimeString();
  if (role === localRole) show("missed",false);
  turns.push({ role, value, time, typed: lang === "typed" });
  revision++;
  const div = document.createElement("div"),
    label = document.createElement("b");
  label.textContent =
    role +
    " · " +
    time +
    (lang === "bn" ? " · বাংলা" : lang === "en" ? " · English" : lang === "typed" ? " · Typed" : "");
  div.className = role.toLowerCase();
  div.append(label, document.createTextNode(value));
  $("log").append(div);
  $("log").scrollTop = $("log").scrollHeight;
  draft();
}
function stopSpeech(msg = "Your captions are off.") {
  worker?.terminate();
  worker = null;
  ready = false;
  ctx?.close();
  ctx = null;
  flushWait?.();
  $("meter").value = 0;
  text("cc", "Start captions");
  $("language").disabled = false;
  text("asr", msg);
  send("transcribing", { on: false });
}
function flushSpeech() {
  if (!ready || !worker) return Promise.resolve();
  if (flushWait) return flushWait.promise;
  let resolve;
  const promise = new Promise((r) => (resolve = r));
  const timer = setTimeout(() => {
    stopSpeech(
      "Speech engine stalled. Restart captions and repeat the last turn.",
    );
  }, 15000);
  flushWait = () => {
    clearTimeout(timer);
    flushWait = null;
    resolve();
  };
  flushWait.promise = promise;
  worker.postMessage("flush");
  return promise;
}
async function pauseSpeech() {
  const old = worker;
  await flushSpeech();
  if (worker === old) stopSpeech();
}
function syncMic() {
  const enabled = !shared || myTurn;
  if (tracks.audio) tracks.audio.enabled = enabled;
  mediaState();
  $("take").disabled = myTurn;
  text("floor", myTurn ? "Your turn" : "Other tab speaking");
  if (!tracks.audio) {
    text("asr", "Turn on your mic to transcribe.");
    return;
  }
  if (!enabled) {
    $("meter").value = 0;
    send("transcribing", { on: false });
    flushSpeech();
    text("asr", "Shared mic paused. Choose Speak in this tab for your turn.");
    return;
  }
  if (!paused && !worker) startSpeech();
  else if (ready) {
    send("transcribing", { on: true });
    text("asr", "Listening · Pause briefly between sentences.");
  }
}
$("take").onclick = () => {
  if (!shared || !permitted || !tracks.audio)
    return text("asr", "Turn on your microphone first.");
  text("floor", "Switching microphone…");
  send("floor");
};
$("cc").onclick = async () => {
  if (worker) {
    paused = true;
    await pauseSpeech();
    return;
  }
  paused = false;
  if (shared && !myTurn) return $("take").click();
  startSpeech();
};
async function startSpeech() {
  if (worker || !permitted || closed || !tracks.audio?.enabled)
    return text("asr", "Turn on your mic to start captions.");
  text("cc", "Stop captions");
  const retry = $("language").value === "recover";
  const ctc = $("language").value === "ctc";
  text("asr", retry ? "Loading both Bangla models (~110 MB). Wait for Listening." : ctc ? "Loading Bangla v2.1 (~71 MB). Wait for Listening before speaking." : "Loading speech models…");
  $("language").disabled = true;
  const w = (worker = new Worker(ctc ? "/bangla.js" : "/speech.js"));
  const failed = () => {
    if (worker === w)
      stopSpeech(
        ctc || retry ? "Bangla v2.1 unavailable. Choose বাংলা · TinyASR and press Start captions. Self-hosters must install the optional bangla pack." :
        "Cannot load speech. Run the models installer and restart. For Auto, install TinyLID too, or choose বাংলা or English.",
      );
  };
  w.onerror = failed;
  try {
    const audio = (ctx = new AudioContext({ sampleRate: 16000 }));
    await Promise.race([
      audio.resume(),
      new Promise((_, reject) =>
        setTimeout(() => reject(Error("blocked")), 4000),
      ),
    ]);
    await audio.audioWorklet.addModule("/pcm.js");
    if (worker !== w) return;
    const source = audio.createMediaStreamSource(
        new MediaStream([tracks.audio]),
      ),
      node = new AudioWorkletNode(audio, "pcm");
    node.port.onmessage = (e) => {
      if (worker !== w || !tracks.audio?.enabled || !permitted || flushWait)
        return;
      $("meter").value = Math.min(
        1,
        Math.sqrt(e.data.reduce((s, x) => s + x * x, 0) / e.data.length) * 13,
      );
      w.postMessage(e.data, [e.data.buffer]);
    };
    w.onmessage = ({ data }) => {
      if (worker !== w || !permitted) return;
      if (data.error) return failed();
      if (data.missed) {
        text("missed", "Sound detected without a transcript. Repeat slowly, select a fixed language or type the missed phrase.");
        show("missed");
        return;
      }
      if (data.flushed) {
        flushWait?.();
        return;
      }
      if (data.ready) {
        ready = true;
        source.connect(node);
        node.connect(audio.destination);
        text(
          "asr",
          shared && !myTurn
            ? "Waiting for your turn."
            : retry ? "Listening · বাংলা with automatic retry · Pause between sentences." : ctc ? "Listening · বাংলা v2.1 · Pause for a second to see your words." : "Listening · Pause briefly between sentences.",
        );
        send("transcribing", { on: true });
        return;
      }
      caption(localRole, data.value, data.final, data.lang);
      send("caption", data);
    };
    w.postMessage($("language").value);
  } catch (error) {
    if (worker === w && error.message === "blocked")
      stopSpeech(
        "Browser paused the microphone. Click Start captions to resume.",
      );
    else failed();
  }
}
function withdraw() {
  permitted = false;
  revision++;
  stopSpeech();
  show("speech", false);
  show("subtitle", false);
  $("dialog").close();
  summary = "";
  turns.length = 0;
  locked.clear();
  text("log", "");
  $("statement").value = "";
  text("detail","");
  $("extra").value = "";
  text("subtitle", "");
  text("partial", "");
  $("attach").checked = false;
  show("attachRow", false);
  draft();
  text(
    "hint",
    "Transcription stopped. Draft sections reset. Already shared summaries remain available.",
  );
}
$("withdraw").onclick = () => {
  send("withdraw");
  withdraw();
};

for (const id of ["extra","attach"]) $(id).addEventListener("input", () => revision++);
$("sample").onclick = () => {
  if (!host || socket) return;
  sample = true;
  Object.values(tracks).forEach(track => track?.stop());
  $("name").value = "Dr. Noor (sample)";
  other = "Rafi (sample)";
  for (const id of ["setup","typed","mic","cam","cc","meter","withdraw","language","theirState","local"]) show(id,false);
  for (const id of ["visit","speech","again","attachRow"]) show(id);
  text("title","Bilingual sample visit");
  text("stage","FICTIONAL EXAMPLE");
  text("hint","Review the draft, approve it locally and choose Print / Save PDF.");
  text("badge","Scripted example");
  text("asr","Sample transcript · No microphone or speech recognition used.");
  text("approve","Approve sample");
  text("party",other);
  for (const [role,value] of [
    ["Clinician","কী সমস্যা হচ্ছে?"],
    ["Patient","দুই দিন ধরে dry cough হচ্ছে। No fever."],
    ["Patient","কোনো drug allergy নেই।"],
    ["Clinician","Temperature is 37.0 °C on the displayed thermometer."],
    ["Clinician","My impression is a possible viral illness."],
    ["Clinician","Please keep a symptom diary."],
    ["Clinician","তিন দিন পর follow-up করুন।"]
  ]) caption(role,value,true,"auto");
};

$("typed").onsubmit = event => {
  event.preventDefault();
  const value = $("statement").value.trim();
  if (!permitted || closed || !value || channel?.readyState !== "open") return;
  send("caption", { value, final:true, lang:"typed" });
  caption(localRole,value,true,"typed");
  $("statement").value = "";
};
