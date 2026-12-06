import "./style.css";
import { PasskeyKit, PasskeySigner } from "passkey-kit";
import { IndexedDBStorage } from "passkey-kit/storage";
import { Contract, Networks, TransactionBuilder, scValToNative, xdr } from "@stellar/stellar-sdk";
import { Api } from "@stellar/stellar-sdk/rpc";
import { TESTNET_RPC, WALLET_WASM, checkAuthorizationScope, upgradeParams } from "./scope.js";
import { TEAM_PROFILE, STELLAR_NETWORK, directWasm, guardEntry, parseBlob, roleEntry, round, teamLedgerSequence } from "./team-protocol.js";
import publicEvidence from "../evidence/testnet-public.json";

const $=id=>document.getElementById(id);
const kit=new PasskeyKit({rpcUrl:TESTNET_RPC,networkPassphrase:Networks.TESTNET,walletWasmHash:WALLET_WASM,rpId:location.hostname,allowedOrigins:[location.origin],requireUserVerification:true,storage:new IndexedDBStorage()});
const env={profile:TEAM_PROFILE,network:STELLAR_NETWORK};
const name=role=>role==="maintainer"?"Maintainer":"Reviewer";
const status=(message,error=false)=>{$("team-status").textContent=message;$("team-status").dataset.error=String(error);};
const storageKey=role=>"releaseproof.team.1."+role;
const originRound=location.hash.slice(1);
// A fresh round uses a new fragment on the same origin. Clear the prior approval UI.
window.addEventListener("hashchange",()=>location.reload());
let p, pendingOutput;
function show(obj){
  pendingOutput=JSON.stringify({...env,...obj},null,2);
  $("team-output").value=pendingOutput;
  $("download-team").href="data:application/json;charset=utf-8,"+encodeURIComponent(pendingOutput);
  $("download-team").download="releaseproof-"+obj.role+"-"+obj.kind+".json";
  $("result-section").hidden=false;
}
function event(id,fn){
  const el=$(id);
  el.addEventListener("click",async()=>{
    if(el.disabled)return;
    el.disabled=true;
    try{await fn();}
    catch(e){status(e?.name==="NotAllowedError"?"Passkey request cancelled or timed out. You can retry.":e.message,true);}
    finally{el.disabled=false;}
  });
}
async function enforceFreshness(){
  const ledger=await teamLedgerSequence();
  if(!Number.isSafeInteger(ledger)||ledger>=p.expiry)throw new Error("This signing round has expired. Ask for a new link for the same proposal.");
  if(p.expiry>ledger+60)throw new Error("This authorization window is longer than the pilot allows.");
  return ledger;
}
async function validateOnChain(){
  if((await kit.rpc.getNetwork()).passphrase!==Networks.TESTNET)throw new Error("Unable to verify Stellar Testnet.");
  await enforceFreshness();
  const code=await directWasm(kit.rpc,p.target);
  const asHex=b=>Array.from(new Uint8Array(b),n=>n.toString(16).padStart(2,"0")).join("");
  const liveHash=asHex(await crypto.subtle.digest("SHA-256",code));
  if (p.mode==="pinned") {
    if(liveHash!==publicEvidence.baseHash || p.hash!==publicEvidence.candidateHash)throw new Error("This pilot requires the expected v1 contract and reviewed v2 build.");
  } else {
    if(liveHash!==p.activeHash)throw new Error("The live WASM changed since the proposal was prepared.");
    const candidate=await kit.rpc.getContractWasmByHash(p.hash,"hex");
    if(asHex(await crypto.subtle.digest("SHA-256",candidate))!==p.hash)throw new Error("Uploaded candidate does not match this proposal.");
  }
  $("review-active").textContent=liveHash;
  const payer=await kit.rpc.getAccount(p.source);
  const build=(method,args=[])=>new TransactionBuilder(payer,{networkPassphrase:Networks.TESTNET,fee:"100"})
    .addOperation(new Contract(p.target).call(method,...args)).setTimeout(65).build();
  const [current, simulated]=await Promise.all([
    kit.rpc.simulateTransaction(build("nonce")),
    kit.rpc.simulateTransaction(build("upgrade_public",upgradeParams(p.hash,p.nonce)),undefined,"record",true)
  ]);
  for(const r of [current,simulated])if(!Api.isSimulationSuccess(r)||Api.isSimulationRestore(r)||!r.result)throw new Error("Unable to confirm the Testnet proposal.");
  if(scValToNative(current.result.retval)!==p.nonce)throw new Error("This proposal is no longer current.");
  checkAuthorizationScope(simulated.result.auth,p.target,p.hash,p.nonce,p.roles);
  await enforceFreshness();
}
$("team-status").classList.add("team-status");
event("copy-team",async()=>{await navigator.clipboard.writeText(pendingOutput);status("Copied. Send the JSON only to your maintainer.");});
if(originRound){
  $("enrollment").hidden=true;
  $("signing").hidden=false;
  try{
    const payload=parseBlob(decodeURIComponent(originRound));
    p=round(payload);
    $("signing-name").textContent=name(p.role)+" · Review upgrade";
    $("review-target").textContent=p.target;
    $("review-hash").textContent=p.hash;
    $("review-nonce").textContent=String(p.nonce);
    $("review-expiry").textContent=String(p.expiry);
    const [expected]=roleEntry(p);
    const saved=JSON.parse(localStorage.getItem(storageKey(p.role))??"null");
    if(!saved || saved.address!==expected || typeof saved.keyId!=="string")throw new Error("Open this link in the same browser/profile that enrolled this role on this site.");
    status("Checking the contract and role policy on Testnet…");
    await validateOnChain();
    const creation=payload.walletReceipts?.[p.role];
    if(typeof creation!=="string" || !/^[0-9a-f]{64}$/.test(creation) || !Array.isArray(saved.publicKey) || saved.publicKey.length!==65)throw new Error("Missing wallet enrollment receipt. Request a fresh pilot link.");
    const confirmedKey=storageKey(p.role)+".confirmed";
    if(localStorage.getItem(confirmedKey)!==creation){
      await kit.confirmWalletCreation({contractId:saved.address,keyIdBase64:saved.keyId,publicKey:Uint8Array.from(saved.publicKey)},creation);
      localStorage.setItem(confirmedKey,creation);
    }
    $("review-connect").disabled=false;
    event("review-connect",async()=>{
      const connected=await kit.connectWallet({keyId:saved.keyId});
      if(connected.contractId!==expected)throw new Error("The connected wallet does not match this role.");
      await enforceFreshness();
      $("review-connect").hidden=true;
      $("review-sign").hidden=false;
      $("review-sign").disabled=false;
      status("Wallet confirmed. Approve only if the contract and hash match your proposal.");
    });
    status("Ready to review. If this signing round expires, the maintainer can refresh it.");
    event("review-sign",async()=>{
      // Start WebAuthn from the explicit click without an intervening network round-trip.
      const [signer,entry]=roleEntry(p);
      const signed=await kit.signAuthEntry(xdr.SorobanAuthorizationEntry.fromXDR(entry.toXDR()),new PasskeySigner(saved.keyId),{expiration:p.expiry});
      guardEntry(signed,entry,p.expiry);
      await enforceFreshness();
      show({kind:"approval",role:p.role,signer,target:p.target,hash:p.hash,nonce:String(p.nonce),entry:signed.toXDR("base64")});
      status("Approved. Send this response to the maintainer. No transaction was submitted.");
    });
  }catch(e){$("signing-name").textContent="Testnet proposal";status(e.message,true);}
}else{
  const role=new URL(location.href).searchParams.get("role");
  if(role==="maintainer"||role==="reviewer")$("team-role").value=role;
  event("enroll-team",async()=>{
    const role=$("team-role").value;
    if(!["maintainer","reviewer"].includes(role))throw new Error("Invalid enrollment role.");
    const w=await kit.createWallet("ReleaseProof team · Testnet",name(role)+" · "+crypto.randomUUID().slice(0,8),{authenticatorSelection:{residentKey:"required",userVerification:"required"}});
    localStorage.setItem(storageKey(role),JSON.stringify({address:w.contractId,keyId:w.keyIdBase64,publicKey:Array.from(w.publicKey)}));
    show({kind:"wallet",role,address:w.contractId,carrier:w.signedTx});
    status("Passkey created. Send the enrollment response. The maintainer activates the test wallet from the CLI.");
  });
}
