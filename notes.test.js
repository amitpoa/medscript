import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import vm from "node:vm";
const src=readFileSync("public/app.js","utf8");
const html=readFileSync("public/index.html","utf8");
function client(){
  function element(){return {value:"",hidden:false,children:[],append(...x){this.children.push(...x)},replaceChildren(){this.children=[]},classList:{add(){}},addEventListener(){},showModal(){},close(){},scrollIntoView(){}}}
  const nodes=Object.fromEntries([...html.matchAll(/id="([^"]+)"/g)].map(m=>[m[1],element()]));
  const document={getElementById(id){return nodes[id] || nodes.fields.children.find(x=>x.id===id)},createElement:element,createTextNode:String};
  const context=vm.createContext({document, MediaStream:class{},location:{hash:""},window:{addEventListener(){}},clearTimeout(){},setTimeout(){}});
  vm.runInContext(src,context);
  return {nodes,run:s=>vm.runInContext(s,context),field:document.getElementById};
}
test("Bilingual sample produces reviewed printable SOAP and protects edits",async()=>{
  const {nodes,field,run}=client();
  nodes.sample.onclick();
  for(const [key,match] of Object.entries({concern:/dry cough.*\n.*No fever/,history:/allergy নেই/,objective:/37\.0/,assessment:/possible viral/,plan:/diary/,follow:/তিন দিন/})) assert.match(field(key).value,match);
  field("plan").value="Reviewed text";
  field("plan").oninput();
  run('caption("Clinician","Please return tomorrow.",true,"en")');
  assert.equal(field("plan").value,"Reviewed text");
  nodes.attach.checked=true;
  await nodes.review.onclick();
  assert.match(nodes.detail.textContent,/Conversation · automatic transcript/);
  nodes.approve.onclick();
  assert.equal(nodes.print.hidden,false);
  assert.ok(nodes.report.children.length>10);
});
test("Questions, speaker attribution and withdrawal",()=>{
  const {run,field,nodes}=client();
  assert.equal(run('classify("Clinician","Do you have fever?")'),undefined);
  assert.equal(run('classify("Patient","I suspect a virus.")'),"concern");
  assert.equal(run('predict("Clinician","consistent with")'),"assessment");
  run('caption("Patient","আমার জ্বর আছে।",true,"bn"); withdraw()');
  assert.equal(field("concern").value,"");
  assert.equal(nodes.log.textContent,"");
});
