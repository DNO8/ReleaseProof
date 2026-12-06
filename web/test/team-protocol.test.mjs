import test from "node:test";
import assert from "node:assert/strict";
import {Address,Keypair,StrKey,xdr} from "@stellar/stellar-sdk";
import {TEAM_PROFILE,STELLAR_NETWORK,round,roleEntry,guardEntry} from "../src/team-protocol.js";
import {upgradeParams} from "../src/scope.js";
const addresses=[1,2,3].map(n=>StrKey.encodeContract(Buffer.alloc(32,n)));
const [maintainer,reviewer,target]=addresses, hash="bb".repeat(32);
const source=Keypair.fromRawEd25519Seed(Buffer.alloc(32,4)).publicKey();
function entry(account,{expiry=0,signed=false}={}){
  return new xdr.SorobanAuthorizationEntry({
    credentials:xdr.SorobanCredentials.sorobanCredentialsAddress(new xdr.SorobanAddressCredentials({
      address:new Address(account).toScAddress(),nonce:xdr.Int64.fromString("20"),
      signatureExpirationLedger:expiry,signature:signed?xdr.ScVal.scvBytes(Buffer.from([4])):xdr.ScVal.scvVoid(),
    })),
    rootInvocation:new xdr.SorobanAuthorizedInvocation({
      function:xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(new xdr.InvokeContractArgs({
        contractAddress:new Address(target).toScAddress(),functionName:"upgrade_public",args:upgradeParams(hash,0n),
      })),subInvocations:[],
    }),
  });
}
const data={profile:TEAM_PROFILE,network:STELLAR_NETWORK,kind:"signing-round",source,target,hash,nonce:"0",roles:[maintainer,reviewer],role:"reviewer",expiry:42,entries:[entry(maintainer),entry(reviewer)].map(x=>x.toXDR("base64"))};
test("uses separate entries for each role in a Testnet signing round",()=>{
  const [signer,unsigned]=roleEntry(round(data));
  assert.equal(signer,reviewer);
  assert.doesNotThrow(()=>guardEntry(entry(reviewer,{expiry:42,signed:true}),unsigned,42));
  assert.throws(()=>guardEntry(entry(reviewer,{expiry:41,signed:true}),unsigned,42));
  assert.throws(()=>guardEntry(entry(maintainer,{expiry:42,signed:true}),unsigned,42));
  assert.throws(()=>guardEntry(entry(reviewer,{expiry:42}),unsigned,42));
});
test("refuses a malformed proposal or a different reviewed build",()=>{
  assert.throws(()=>round({...data,network:"stellar:mainnet"}));
  assert.throws(()=>round({...data,hash:"fa".repeat(32)}));
  assert.throws(()=>round({...data,nonce:0}));
});

import {draftNotice, sendNotice} from "../tools/github-notice.mjs";
const noticeRound={...data,seed:"must-not-be-exported",walletReceipts:{maintainer:"11".repeat(32),reviewer:"22".repeat(32)}};
const origin="https://team.example";
const repo="team/reviews";
test("drafts a reviewer-only link without exporting private state or signing",()=>{
  const draft=draftNotice(noticeRound,origin,repo,"reviewer-one");
  assert.match(draft.body, /^@reviewer-one /);
  const payload=JSON.parse(decodeURIComponent(draft.body.match(/review\.html#([^\s)]+)/)[1]));
  assert.equal(payload.role,"reviewer");
  assert.equal(payload.hash,hash);
  assert.equal(payload.seed,undefined);
  assert.equal(payload.walletReceipts.reviewer,noticeRound.walletReceipts.reviewer);
  assert.throws(()=>draftNotice(noticeRound,origin,repo,"person\n@other"));
  assert.throws(()=>draftNotice(noticeRound,"http://localhost",repo,"person"));
  assert.throws(()=>draftNotice({...noticeRound,entries:[entry(maintainer),entry(reviewer,{signed:true})].map(e=>e.toXDR("base64"))},origin,repo,"person"),/signed authorization/);
});
test("only sends to the checked private repo and passes body via stdin",()=>{
  const draft=draftNotice(noticeRound,origin,repo,"person");
  const info={nameWithOwner:repo,url:"https://github.com/"+repo,visibility:"PRIVATE",hasIssuesEnabled:true,isArchived:false};
  assert.throws(()=>sendNotice(draft,args=>{
    assert.equal(args[0],"repo");
    return JSON.stringify({...info,visibility:"PUBLIC"});
  }),/private/);
  assert.throws(()=>sendNotice(draft,args=>{
    assert.equal(args[0],"repo");
    return JSON.stringify({...info,nameWithOwner:"other/reviews"});
  }),/private/);
  let called=0;
  const issue=sendNotice(draft,(args,input)=>{
    called++;
    if (args[0]==="repo") {
      assert.equal(args[2],repo);
      return JSON.stringify(info);
    }
    assert.deepEqual(args.slice(-2),["--body-file","-"]);
    assert.equal(input,draft.body);
    return "https://github.com/team/reviews/issues/1";
  });
  assert.equal(called,2);
  assert.equal(issue,"https://github.com/team/reviews/issues/1");
});

import {execFileSync} from "node:child_process";
import {mkdtempSync, writeFileSync, rmSync} from "node:fs";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {fileURLToPath} from "node:url";

test("the terminal previews a notice without GitHub or Testnet access",()=>{
  const folder=mkdtempSync(join(tmpdir(),"rp-notice-fixture-"));
  try {
    const file=join(folder,"state.json");
    const seed=Keypair.fromRawEd25519Seed(Buffer.alloc(32,4)).secret();
    writeFileSync(file,JSON.stringify({profile:TEAM_PROFILE,network:STELLAR_NETWORK,seed,
      round:noticeRound,proposal:{origin}}),{mode:0o600});
    const cli=fileURLToPath(new URL("../tools/team.mjs",import.meta.url));
    const result=execFileSync(process.execPath,[cli,"notify",file,repo,"reviewer-one"],{
      encoding:"utf8",timeout:4000,env:{...process.env,PATH:""}
    });
    assert.equal(JSON.parse(result).mode,"draft");
    assert.equal(JSON.parse(result).reviewer,"reviewer-one");
    assert.ok(!result.includes(seed));
  } finally {
    rmSync(folder,{recursive:true,force:true});
  }
});

import {readFileSync} from "node:fs";
import {Spec} from "@stellar/stellar-sdk/contract";
import {checkCompatibleSpec, wasmArtifact} from "../tools/artifact.mjs";
test("accepts a WASM path with the compatible interface and rejects incompatible code",()=>{
  const base=readFileSync(new URL("../public/wasm/base.wasm", import.meta.url));
  const path=fileURLToPath(new URL("../public/wasm/candidate.wasm", import.meta.url));
  const candidate=wasmArtifact(path);
  assert.match(candidate.hash,/^[a-f0-9]{64}$/);
  const baseline=Spec.fromWasm(base);
  assert.doesNotThrow(()=>checkCompatibleSpec(Spec.fromWasm(candidate.bytes),baseline));
  assert.throws(()=>checkCompatibleSpec({getFunc:()=>baseline.getFunc("version")},baseline),/nonce/);
  assert.throws(()=>wasmArtifact(fileURLToPath(import.meta.url)),/Invalid/);
});
test("custom rounds require a distinct, explicit active hash",()=>{
  assert.throws(()=>round({...data,mode:"custom"}),/SHA-256/);
  assert.throws(()=>round({...data,mode:"custom",activeHash:hash}),/already active/);
  assert.equal(round({...data,mode:"custom",activeHash:"cc".repeat(32)}).activeHash,"cc".repeat(32));
});
