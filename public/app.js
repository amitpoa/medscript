const $ = (id) => document.getElementById(id),
  show = (id, yes = true) => ($(id).hidden = !yes),
  text = (id, t) => ($(id).textContent = t);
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
    "1. Enable your microphone or camera when ready. Only enabled devices are shared after admission.\n\n2. The clinician creates a room and shares the invite privately. The patient enters a name and requests admission. Verify identities independently.\n\n3. For captions, both people must opt in. Each person starts their own microphone captions and chooses a language.\n\n4. The clinician reviews and sends next steps. Save the summary before leaving. Rooms expire after 90 minutes.\n\nUse fictional information only. This app cannot verify identities or provide emergency care.",
  );
$("close").onclick = () => $("dialog").close();
function mediaState() {
  send("media", { video: !!tracks.video, audio: !!tracks.audio });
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
        if (kind === "audio") stopSpeech();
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
      await senders[kind]?.replaceTrack(tracks[kind] || null);
      if (kind === "video") {
        $("local").srcObject = tracks.video
          ? new MediaStream([tracks.video])
          : null;
        show("local", !!tracks.video);
      }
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
      if (host) $("concern").value = String(m.reason || "").slice(0, 1500);
      permitted = m.allow === true && $("allow").checked;
      show("speech", permitted);
      if (permitted)
        text(
          "asr",
          "Start to share captions of your own mic. Verify wording together. First load takes about 36 MB.",
        );
      else
        text(
          "hint",
          "Captions off. Both participants must opt in before joining. Check your mic before speaking.",
        );
    }
    if (m.type === "withdraw") withdraw();
    if (m.type === "media") {
      show("remote", m.video === true);
      text("badge", m.audio ? "Remote mic on" : "Remote mic off");
    }
    if (m.type === "caption" && permitted && typeof m.value === "string")
      caption(other, m.value, m.final);
    if (!host && m.type === "summary" && typeof m.value === "string") {
      receipt(m.value);
      send("received");
    }
    if (host && m.type === "received")
      text("delivery", "Delivered to the patient’s browser.");
  };
}
function receipt(value) {
  show("receipt");
  text("report", value);
  show("print");
}
$("review").onclick = () => {
  if (!$("plan").value.trim())
    return text("delivery", "Enter the agreed next steps before review.");
  summary = [
    "MedEcho • Test visit",
    new Date().toLocaleString(),
    "Clinician — " + name(),
    "Patient — " + other,
    "",
    "Patient-reported concerns",
    $("concern").value || "None recorded",
    "",
    "Agreed next steps",
    $("plan").value,
    "",
    "Follow-up",
    $("follow").value || "None recorded",
  ].join("\n");
  modal("Check before sending", summary, true);
};
$("approve").onclick = () => {
  $("dialog").close();
  if (channel?.readyState !== "open")
    return text("delivery", "Disconnected. Summary was not sent.");
  send("summary", { value: summary });
  receipt(summary);
  text("delivery", "Waiting for delivery confirmation…");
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
let worker, ctx, subTimer;
function caption(speaker, value, final) {
  text("subtitle", speaker + " · " + value.slice(-130));
  show("subtitle");
  clearTimeout(subTimer);
  subTimer = setTimeout(() => show("subtitle", false), 5500);
  if (final) {
    const log = $("log");
    log.textContent = (log.textContent + speaker + " · " + value + "\n").slice(
      -30000,
    );
    log.scrollTop = log.scrollHeight;
  }
}
function stopSpeech(msg = "Your captions are off.") {
  worker?.terminate();
  worker = null;
  ctx?.close();
  ctx = null;
  text("cc", "Start captions");
  $("language").disabled = false;
  text("asr", msg);
}
$("cc").onclick = async () => {
  if (worker) return stopSpeech();
  if (!permitted || !tracks.audio)
    return text("asr", "Turn on your mic to start captions.");
  text("cc", "Stop captions");
  text("asr", "Loading TinyASR…");
  $("language").disabled = true;
  const w = (worker = new Worker("/speech.js"));
  const failed = () => {
    if (worker === w)
      stopSpeech(
        "Captions unavailable. Check model installation and browser support. The call can continue.",
      );
  };
  w.onerror = failed;
  try {
    const audio = (ctx = new AudioContext({ sampleRate: 16000 }));
    await audio.resume();
    await audio.audioWorklet.addModule("/pcm.js");
    if (worker !== w) return;
    const source = audio.createMediaStreamSource(
        new MediaStream([tracks.audio]),
      ),
      node = new AudioWorkletNode(audio, "pcm");
    node.port.onmessage = (e) => {
      if (worker === w) w.postMessage(e.data, [e.data.buffer]);
    };
    w.onmessage = ({ data }) => {
      if (worker !== w) return;
      if (data.error) return failed();
      if (data.ready) {
        source.connect(node);
        node.connect(audio.destination);
        text(
          "asr",
          "Sharing your mic captions. Check names, numbers and negative statements.",
        );
        return;
      }
      caption("You", data.value, data.final);
      send("caption", data);
    };
    w.postMessage($("language").value);
  } catch {
    failed();
  }
};
function withdraw() {
  permitted = false;
  stopSpeech();
  show("speech", false);
  show("subtitle", false);
  text("log", "");
  text("subtitle", "");
  text(
    "hint",
    "Transcription consent withdrawn. Captions stopped and cleared.",
  );
}
$("withdraw").onclick = () => {
  send("withdraw");
  withdraw();
};
