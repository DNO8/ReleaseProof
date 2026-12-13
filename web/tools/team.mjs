import { randomBytes, createHash } from "node:crypto";
import { readFileSync, writeFileSync, lstatSync } from "node:fs";
import { Address, Contract, Keypair, Networks, Operation, TransactionBuilder, scValToNative, xdr } from "@stellar/stellar-sdk";
import { Spec } from "@stellar/stellar-sdk/contract";
import { Api, assembleTransaction, Server } from "@stellar/stellar-sdk/rpc";
import { TESTNET_RPC, WALLET_WASM, upgradeParams, checkAuthorizationScope, checkContract } from "../src/scope.js";
import { TEAM_PROFILE, STELLAR_NETWORK, directWasm, guardEntry, parseBlob, roleEntry, round, teamLedgerSequence } from "../src/team-protocol.js";

import { checkCompatibleSpec, wasmArtifact } from "./artifact.mjs";
import { draftNotice, sendNotice } from "./github-notice.mjs";

const [cmd,file,...args] = process.argv.slice(2);
const rpc = new Server(TESTNET_RPC);
const env = {profile:TEAM_PROFILE,network:STELLAR_NETWORK};
const code = (name) => readFileSync(new URL("../public/wasm/"+name+".wasm",import.meta.url));
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const BASE = digest(code("base")), CANDIDATE = digest(code("candidate"));
const nap = ms => new Promise(r=>setTimeout(r,ms));
const url = (hash) => "https://stellar.expert/explorer/testnet/tx/"+hash;

if (!file) throw new Error("Usage: node tools/team.mjs <init|wallet|prepare|refresh|notify|check|submit> ~/team.state.json [arguments]. Keep the state file private.");
const state = cmd === "init" ? { ...env, seed:Keypair.random().secret(), wallets:{} } : load();
if (cmd === "init") writeFileSync(file,JSON.stringify(state),{flag:"wx",mode:0o600});
const payer = Keypair.fromSecret(state.seed);
function load() {
  const f = lstatSync(file);
  if (!f.isFile() || (process.platform !== "win32" && f.mode & 0o077)) throw new Error("State file must be private (mode 0600).");
  return parseBlob(readFileSync(file,"utf8"));
}
function save() {writeFileSync(file,JSON.stringify(state,null,2),{mode:0o600});}
function out(value) {console.log(JSON.stringify(value,null,2));}
async function account() {return rpc.getAccount(payer.publicKey());}
async function tx(op) {
  return new TransactionBuilder(await account(),{networkPassphrase:Networks.TESTNET,fee:"100"}).addOperation(op).setTimeout(80).build();
}
const result = (r) => {
  if (!Api.isSimulationSuccess(r)||Api.isSimulationRestore(r)||!r.result) throw new Error("Testnet simulation rejected: "+(r.error??"no result"));
  return r.result;
};
async function read(target,method) {
  const sim = await rpc.simulateTransaction(await tx(new Contract(target).call(method)));
  return scValToNative(result(sim).retval);
}
async function send(op,max=50000000n,previewMode="enforce") {
  if (state.pending) {
    const prior=await rpc.getTransaction(state.pending);
    if (!["SUCCESS","FAILED"].includes(prior.status)) throw new Error("Previous transaction unresolved: "+url(state.pending));
    delete state.pending;save();
    throw new Error("Previous transaction settled. Inspect its receipt before proceeding.");
  }
  const raw=await tx(op);
  const sim=await rpc.simulateTransaction(raw,undefined,previewMode,true);
  const ret=result(sim).retval;
  const signed=assembleTransaction(raw,sim).build();
  if (BigInt(signed.fee)>max) throw new Error("Testnet fee exceeds the bound: estimated "+signed.fee+" stroops, limit "+max+" stroops. No transaction submitted.");
  signed.sign(payer);
  const hash=signed.hash().toString("hex");
  state.pending=hash;
  save();
  const sent=await rpc.sendTransaction(signed);
  if (sent.status==="ERROR") {delete state.pending;save();throw new Error("Testnet refused submission: "+url(hash));}
  for(let i=0;i<16;i++){
    const confirmed=await rpc.getTransaction(hash);
    if(confirmed.status==="SUCCESS" || confirmed.status==="FAILED"){
      delete state.pending;save();
      if(confirmed.status==="FAILED")throw new Error("Testnet transaction failed: "+url(hash));
      return {hash,ledger:confirmed.ledger,ret};
    }
    await nap(2000);
  }
  throw new Error("Confirmation pending. Do not resubmit: "+url(hash));
}
function installOp(entries) {
  const p=state.proposal;
  const raw = new Contract(p.target).call("upgrade_public",...upgradeParams(p.hash,BigInt(p.nonce)));
  const fn=raw.body().invokeHostFunctionOp().hostFunction();
  return Operation.invokeHostFunction({func:fn,auth:entries});
}
async function upload(wasm,expected){
  const bytes=Buffer.from(expected,"hex");
  let present;
  try {present=await rpc.getContractWasmByHash(bytes);} catch {}
  if(present && digest(present)===expected) return;
  await send(Operation.uploadContractWasm({wasm}));
  if(digest(await rpc.getContractWasmByHash(bytes))!==expected)throw new Error("Uploaded WASM did not match the local hash.");
}
async function newRound(){
  if(!state.proposal) throw new Error("Prepare the proposal first.");
  if(String(await read(state.proposal.target,"nonce"))!==state.proposal.nonce || digest(await directWasm(rpc,state.proposal.target))!==(state.proposal.activeHash??BASE)) throw new Error("Proposal is no longer current.");
  const sim=await rpc.simulateTransaction(await tx(installOp([])),undefined,"record",true);
  const entries=result(sim).auth;
  checkAuthorizationScope(entries,state.proposal.target,state.proposal.hash,BigInt(state.proposal.nonce),state.proposal.roles);
  const seq=Number(sim.latestLedger);
  if(!Number.isSafeInteger(seq)||seq<1||seq>0xffffffff-48) throw new Error("No valid Testnet ledger sequence.");
  state.round={...env,...state.proposal,kind:"signing-round",source:payer.publicKey(),entries:entries.map(x=>x.toXDR("base64")),expiry:seq+48};
  delete state.receipt;
  save();
  const origin=state.proposal.origin;
  const link=role=>origin+"/review.html#"+encodeURIComponent(JSON.stringify({...state.round,role}));
  out({target:state.proposal.target,hash:state.proposal.hash,activeHash:state.proposal.activeHash??BASE,nonce:state.proposal.nonce,expiryLedger:state.round.expiry,maintainer:link("maintainer"),reviewer:link("reviewer")});
}
function importApproval(path){
  const value=parseBlob(readFileSync(path,"utf8"));
  if(value.kind!=="approval" || !state.round) throw new Error("No matching signing round.");
  const p=round({...state.round,role:value.role});
  const [signer,unsigned]=roleEntry(p);
  const signed=xdr.SorobanAuthorizationEntry.fromXDR(value.entry,"base64");
  guardEntry(signed,unsigned,p.expiry);
  if(value.target!==p.target || value.hash!==p.hash || value.nonce!==String(p.nonce) || value.signer!==signer) throw new Error("Approval metadata does not match the proposal.");
  return signed;
}
async function ensureFresh(){
  const seq=await teamLedgerSequence();
  if(!Number.isSafeInteger(seq) || !state.round || seq>=state.round.expiry) throw new Error("Expired or unknown signing round. Run refresh and request both approvals again.");
}
try {
  if (cmd==="notify") {
    const [repo, reviewer, flag] = args;
    if (args.length < 2 || args.length > 3 || (flag && flag !== "--send")) throw new Error("Usage: node tools/team.mjs notify STATE owner/private-repo reviewer [--send]");
    if (!state.round || !state.proposal || state.receipt || state.pending) throw new Error("No open signing round.");
    const draft = draftNotice(state.round,state.proposal.origin,repo,reviewer);
    if (!flag) {
      out({mode:"draft",...draft,warning:"Review the contents. Use --send only for the intended private repository and reviewer."});
    } else {
      const roundId = digest(JSON.stringify([state.round.entries,state.round.expiry]));
      if (state.notice?.round === roundId) throw new Error("This round was already announced: "+state.notice.issue);
      await ensureFresh();
      const issue = sendNotice(draft);
      state.notice={round:roundId,issue};
      save();
      out({mode:"sent",issue,reviewer:draft.reviewer,approvalReceived:false});
    }
  } else {
  if((await rpc.getNetwork()).passphrase!==Networks.TESTNET) throw new Error("Refusing a non-Testnet network.");
  if(cmd==="init"){
    await fetch("https://friendbot.stellar.org/?addr="+payer.publicKey(),{signal:AbortSignal.timeout(15000)});
    for(let i=0;i<8;i++) {
      try {await account();break;}catch {if(i===7)throw new Error("Friendbot funding not confirmed: "+payer.publicKey());}
      await nap(1000);
    }
    out({network:STELLAR_NETWORK,feePayer:payer.publicKey()});
  } else if(cmd==="wallet"){
    const [role,path]=args;
    if(!["maintainer","reviewer"].includes(role)||state.wallets[role]||state.proposal)throw new Error("Role already registered or invalid.");
    const v=parseBlob(readFileSync(path,"utf8"));
    if(v.kind!=="wallet"||v.role!==role)throw new Error("Wrong enrollment role.");
    const expected=checkContract(v.address);
    if(Object.values(state.wallets).includes(expected))throw new Error("The two accounts must be distinct.");
    const carrier=TransactionBuilder.fromXDR(v.carrier,Networks.TESTNET);
    const [op]=carrier.operations, a=op?.auth?.[0], root=a?.rootInvocation();
    if(carrier.operations.length!==1 || op?.type!=="invokeHostFunction" || op.func.switch().name!=="hostFunctionTypeCreateContractV2" ||
        op.func.createContractV2().executable().switch().name!=="contractExecutableWasm" ||
        op.func.createContractV2().executable().wasmHash().toString("hex")!==WALLET_WASM ||
        op.auth.length!==1 || root.subInvocations().length || root.function().switch().name!=="sorobanAuthorizedFunctionTypeCreateContractV2HostFn" ||
        !root.function().createContractV2HostFn().toXDR().equals(op.func.createContractV2().toXDR())) throw new Error("Rejecting an enrollment outside the Testnet wallet scope.");
    const response=await send(Operation.invokeHostFunction({func:op.func,auth:op.auth}));
    if(scValToNative(response.ret)!==expected)throw new Error("Created wallet differs from the enrollment file.");
    state.wallets[role]=expected;
    state.walletReceipts??={};state.walletReceipts[role]=response.hash;save();
    out({role,address:expected,receipt:url(response.hash)});
  } else if(cmd==="prepare"||cmd==="prepare-existing"){
    const expected = cmd==="prepare-existing" ? args.splice(5) : null;
    if(expected && (args.length!==5||args[3]!=="--contract"||!args[4]||
        expected.length!==2||expected.some(h=>!/^[a-f0-9]{64}$/.test(h)))) {
      throw new Error("Prepare requires an existing contract and both pinned WASM hashes.");
    }
    if (!state.wallets.maintainer || !state.wallets.reviewer || state.pending ||
        (state.proposal && !state.receipt)) throw new Error("Enroll both wallets and finish any pending proposal first.");
    const u=new URL(args[0]);
    if((u.protocol!=="https:" && !(u.protocol==="http:" && ["localhost","127.0.0.1"].includes(u.hostname)))||u.href!==u.origin+"/")throw new Error("Provide the signer page origin only (HTTPS, or localhost for tests).");
    const custom=args.length>1;
    if (custom && (![3,5].includes(args.length) || args[1]!=="--wasm" || (args.length===5 && args[3]!=="--contract"))) {
      throw new Error("Usage: prepare STATE ORIGIN [--wasm FILE [--contract ADDRESS]]");
    }
    if (state.receipt && (!custom || u.origin!==state.proposal.origin ||
        (args[4] && args[4]!==state.proposal.target))) throw new Error("For a subsequent upgrade, use --wasm, the same origin and the same contract.");
    const candidate=custom?wasmArtifact(args[2]):{bytes:code("candidate"),hash:CANDIDATE};
    if (custom) checkCompatibleSpec(Spec.fromWasm(candidate.bytes),Spec.fromWasm(code("base")));
    let target=args[4]?checkContract(args[4]):state.receipt?state.proposal.target:null;
    const activeHash=target?digest(await directWasm(rpc,target)):BASE;
    if(expected && (activeHash!==expected[0] || candidate.hash!==expected[1])) {
      throw new Error("The active or candidate WASM changed after preflight. No upload attempted.");
    }
    if (activeHash===candidate.hash) throw new Error("Candidate already matches the active WASM.");
    if (state.receipt && activeHash!==state.proposal.hash) throw new Error("The active contract changed after the last verified release.");
    await upload(candidate.bytes,candidate.hash);
    let initialTx=state.proposal?.initialTx;
    if(!target){
      await upload(code("base"),BASE);
      const policy=xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Public"),xdr.ScVal.scvMap(Object.entries(state.wallets).sort(([a],[b])=>a.localeCompare(b)).map(([k,v])=>new xdr.ScMapEntry({key:xdr.ScVal.scvSymbol(k),val:new Address(v).toScVal()})))]);
      const deployed=await send(Operation.createCustomContract({address:new Address(payer.publicKey()),wasmHash:Buffer.from(BASE,"hex"),salt:randomBytes(32),constructorArgs:[policy]}),50000000n,"record");
      target=checkContract(scValToNative(deployed.ret));initialTx=deployed.hash;
    }
    const nonce=String(await read(target,"nonce"));
    if(state.receipt && nonce!==String(BigInt(state.proposal.nonce)+1n)) throw new Error("Unexpected contract nonce after the last release.");
    state.proposal={target,hash:candidate.hash,activeHash,mode:custom?"custom":"pinned",nonce,roles:[state.wallets.maintainer,state.wallets.reviewer],walletReceipts:state.walletReceipts,origin:u.origin,initialTx};
    await newRound();
  } else if(cmd==="refresh"){
    if (state.receipt || state.pending) throw new Error("No open proposal to refresh.");
    await newRound();
  } else if(cmd==="check"||cmd==="submit"){
    await ensureFresh();
    if (state.receipt) throw new Error("Already upgraded: "+url(state.receipt.hash));
    if (args.length!==(cmd==="check"?1:2))throw new Error("Provide the required number of approval files.");
    const approvals=args.map(importApproval);
    if(String(await read(state.proposal.target,"nonce"))!==state.proposal.nonce || digest(await directWasm(rpc,state.proposal.target))!==(state.proposal.activeHash??BASE))throw new Error("Proposal is no longer current.");
    const op=installOp(approvals);
    if(cmd==="check"){
      const sim=await rpc.simulateTransaction(await tx(op),undefined,"enforce",true);
      if(!Api.isSimulationError(sim)||!/\b(?:Auth|Authorization|Unauthorized)\b|require_auth|not authorized/i.test(sim.error))throw new Error("No conclusive missing-approval rejection. No upgrade submitted.");
      out({result:"Blocked with one approval",version:await read(state.proposal.target,"version"),submitted:false});
    } else {
      checkAuthorizationScope(approvals,state.proposal.target,state.proposal.hash,BigInt(state.proposal.nonce),state.proposal.roles);
      await ensureFresh();
      const {hash,ledger}=await send(op,5000000n);
      state.receipt={hash,ledger};save();
      const observed=digest(await directWasm(rpc,state.proposal.target));
      const version=await read(state.proposal.target,"version");
      const nonce=String(await read(state.proposal.target,"nonce"));
      if(observed!==state.proposal.hash||(state.proposal.mode!=="custom"&&version!==2)||nonce!==String(BigInt(state.proposal.nonce)+1n)) throw new Error("Transaction confirmed but ledger verification did not match: "+url(hash));
      out({network:STELLAR_NETWORK,address:state.proposal.target,version,nonce,hash,ledger,approvedWasm:state.proposal.hash,installedWasm:observed,explorer:url(hash)});
    }
  } else throw new Error("Unknown command.");
  }
} catch(e) {
  console.error(e?.message??"Testnet operation failed.");process.exitCode=1;
}
