import http from "node:http";
import { createReadStream, existsSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { WebSocketServer } from "ws";
import { readFileSync } from "node:fs";
const bangla = JSON.parse(readFileSync("public/bangla.json","utf8"));
const rooms = new Map();
const mime = {
  json:"application/json", mjs:"text/javascript", onnx:"application/octet-stream", bin:"application/octet-stream",
  html: "text/html; charset=utf-8",
  js: "text/javascript",
  css: "text/css",
  wasm: "application/wasm",
  gz: "application/octet-stream",
};
const server = http.createServer((req, res) => {
  const file = req.url.split("?")[0] === "/" ? "index.html" : req.url.slice(1);
  if (
    file !== "bangla.json" && !(file.startsWith("models/") && Object.hasOwn(bangla,file.slice(7))) &&
    !/^([a-z]+\.(html|js|css)|models\/[\w.\-]+\.(wasm|gz))$/.test(file) ||
    !existsSync("public/" + file)
  ) {
    res.writeHead(404);
    return res.end();
  }
  res.writeHead(200, {
    "Content-Type": mime[file.split(".").pop()],
    "Cache-Control": file.startsWith("models/")
      ? "private,max-age=86400"
      : "no-store",
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy":
      "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; style-src 'self'; frame-ancestors 'none'; object-src 'none'; base-uri 'none'",
  });
  createReadStream("public/" + file).pipe(res);
});
const wss = new WebSocketServer({ server, path: "/signal", maxPayload: 24000 });
const send = (s, m) => {
  if (s?.readyState === 1) s.send(JSON.stringify(m));
};
const iceServers = JSON.parse(process.env.ICE_SERVERS || "[]");
wss.on("connection", (s, req) => {
  if (
    req.headers.origin !==
      (process.env.ORIGIN || "http://" + req.headers.host) ||
    wss.clients.size > 200
  )
    return s.close(1008);
  let room,
    alive = true;
  const beat = setInterval(() => {
    if (!alive) return s.terminate();
    alive = false;
    s.ping();
  }, 25000);
  s.on("pong", () => (alive = true));
  const expiry = setTimeout(() => s.close(), 90 * 60 * 1000);
  s.on("error", () => s.terminate());
  s.on("close", () => {
    clearInterval(beat);
    clearTimeout(expiry);
    if (!room) return;
    if (s === room.host || room.live) {
      rooms.delete(room.id);
      const other = s === room.host ? room.guest : room.host;
      other?.close();
    } else if (room.guest === s) {
      room.guest = null;
      send(room.host, { type: "left" });
    }
  });
  s.on("message", (raw) => {
    let m;
    try {
      m = JSON.parse(raw);
    } catch {
      return s.close(1008);
    }
    if (!m || typeof m.type !== "string") return s.close(1008);
    if (!room) {
      if (m.type === "create") {
        room = { id: randomBytes(24).toString("hex"), host: s };
        rooms.set(room.id, room);
        return send(s, { type: "created", id: room.id, iceServers });
      }
      const target = rooms.get(m.id);
      if (
        m.type !== "join" ||
        !target ||
        target.guest ||
        target.live ||
        typeof m.name !== "string" ||
        !m.name.trim()
      )
        return s.close(1008);
      room = target;
      room.guest = s;
      send(s, { type: "waiting", iceServers });
      return send(room.host, { type: "request", name: m.name.slice(0, 60) });
    }
    const host = s === room.host;
    if (!room.live) {
      if (host && room.guest && m.type === "reject") {
        room.guest.close();
        return;
      }
      if (host && room.guest && m.type === "admit") {
        room.live = true;
        for (const p of [room.host, room.guest]) send(p, { type: "admitted" });
      }
      return;
    }
    if (["description", "candidate"].includes(m.type))
      send(host ? room.guest : room.host, m);
  });
});
server.listen(
  Number(process.env.PORT || 3000),
  process.env.HOST || "127.0.0.1",
  () => console.log("MedEcho listening on port", server.address().port),
);
