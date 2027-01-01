import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { spawn } from "node:child_process";
import WebSocket from "ws";
test(
  "waiting room, rejection, single admission, signaling and link expiry",
  { timeout: 8000 },
  async (t) => {
    const server = spawn(process.execPath, ["server.js"], {
      env: { ...process.env, PORT: "0", HOST: "127.0.0.1", ORIGIN: "" },
    });
    t.after(() => server.kill());
    const port = String((await once(server.stdout, "data"))[0])
      .trim()
      .split(" ")
      .pop();
    const base = "127.0.0.1:" + port;
    const connect = async () => {
      const s = new WebSocket("ws://" + base + "/signal", {
        origin: "http://" + base,
      });
      t.after(() => s.terminate());
      await once(s, "open");
      return s;
    };
    const send = (s, type, data = {}) =>
      s.send(JSON.stringify({ type, ...data }));
    const read = async (s) => JSON.parse((await once(s, "message"))[0]);
    const h = await connect();
    send(h, "create");
    const { id } = await read(h);
    assert.equal(id.length, 48);
    const join = async () => {
      const s = await connect();
      send(s, "join", { id, name: "Guest" });
      return s;
    };
    const requested = read(h);
    const first = await join();
    assert.equal((await read(first)).type, "waiting");
    await requested;
    const left = read(h);
    send(h, "reject");
    await once(first, "close");
    assert.equal((await left).type, "left");
    const next = read(h);
    const g = await join();
    assert.equal((await next).type, "request");
    // Guest is waiting
    // An extra participant must never reach the active room.
    const extra = await join();
    assert.equal((await once(extra, "close"))[0], 1008);
    const admission = read(g);
    send(h, "admit");

    assert.equal((await admission).type, "admitted");
    send(h, "description", { description: "offer" });
    assert.equal((await read(g)).description, "offer");
    g.close();
    await once(h, "close");
    const expired = await join();
    assert.equal((await once(expired, "close"))[0], 1008);
  },
);
