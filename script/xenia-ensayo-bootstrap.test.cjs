"use strict";
const {test}=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const vm=require("node:vm");
const source=fs.readFileSync(__dirname+"/xenia-ensayo-bootstrap.cjs","utf8");
const fixture={ENSAYO_AUTHORIZATION:"XENIA_ENSAYO_20261215",OWNER_USERNAME:"owner.fixture",OWNER_PASSWORD:"fictional-fixture-only",ENSAYO_PASSWORD:"fictional-pilot-fixture-password-2026",ENSAYO_PUBLIC_KEY:"-----BEGIN PUBLIC KEY-----fixture"};
for(const [name,change] of [
  ["missing explicit task authorization",{ENSAYO_AUTHORIZATION:""}],
  ["different task authorization",{ENSAYO_AUTHORIZATION:"OTHER_TASK"}],
  ["missing owner identity",{OWNER_USERNAME:""}],
  ["missing owner credential",{OWNER_PASSWORD:""}],
  ["undersized pilot credential",{ENSAYO_PASSWORD:"short"}],
  ["missing encryption recipient",{ENSAYO_PUBLIC_KEY:""}],
]) test("no browser or login occurs with "+name,async()=>{
  let starts=0;const messages=[];const p={env:{...fixture,...change},exitCode:0};
  const context={process:p,Buffer,URL,console:{log:s=>messages.push(JSON.parse(s))},require:n=>n==="@playwright/test"?{chromium:{launch:()=>{starts++;throw Error("must not start");}},expect:{}}:require(n)};
  await vm.runInNewContext(source,context,{timeout:1000});
  assert.equal(starts,0);assert.equal(p.exitCode,1);
  assert.deepEqual(messages,[{status:"xenia_ensayo_bootstrap_needs_attention",step:"preflight",code:"check_failed"}]);
});
