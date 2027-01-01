import test from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { readFileSync } from "node:fs";

const worker = readFileSync("public/speech.js","utf8");
function fixture() {
  const sent = [], frames = [];
  const c = vm.createContext({postMessage:m=>sent.push(m), child:{
    postMessage(a) {
      if (a !== "flush") { frames.push(a); return; }
      queueMicrotask(()=>{
        this.onmessage({data:{final:true,value:"বাংলা"}});
        this.onmessage({data:{flushed:true}});
      });
    }
  }});
  vm.runInContext(worker + `
    recovery=child;
    mode="bn";
    begin=()=>{session=1;pieces=[]};
    push=()=>{};
    emit=()=>{};
    api={tinyasr_session_finish(){},tinyasr_session_free(){}};
  `,c);
  return {sent,frames,c,send:data=>c.onmessage({data})};
}
test("Bangla retry completes before acknowledgement and never sends PCM to the UI",async()=>{
  const {sent,frames,send} = fixture();
  const audio=Array.from({length:6},()=>new Float32Array(2048).fill(.1));
  await Promise.all([...audio,"flush","flush"].map(send));
  assert.equal(frames.length,audio.length);
  assert.deepEqual(sent.map(m=>m.value||m.flushed),["বাংলা",true,true]);
  assert.equal(sent[0].recovered,true);
  assert.ok(sent.every(m=>!Object.values(m).some(ArrayBuffer.isView)));
});
test("silence and turns already committed by TinyASR are never retried",async()=>{
  const {sent,frames,c,send} = fixture();
  for(let i=0;i<10;i++) await send(new Float32Array(2048));
  await send("flush");
  for(let i=0;i<6;i++) await send(new Float32Array(2048).fill(.1));
  vm.runInContext("committed=true",c);
  await send("flush");
  assert.equal(frames.length,0);
  assert.equal(sent.length,2);
});
test("optional assets use SHA-256 pins and stable filenames",()=>{
  const files=JSON.parse(readFileSync("public/bangla.json","utf8"));
  assert.equal(Object.keys(files).length,7);
  for(const [key,[url,hash]] of Object.entries(files)){
    assert.equal(new URL(url).protocol,"https:");
    assert.equal(url.split("/").pop(),key);
    assert.match(hash,/^[0-9a-f]{64}$/);
  }
});
