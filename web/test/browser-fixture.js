import { PasskeyKit } from "passkey-kit";
import { Networks } from "@stellar/stellar-sdk";
import { TESTNET_RPC, WALLET_WASM } from "../src/scope.js";
import { signPrivateApproval } from "../src/private-approval.js";

export async function testPasskeysInBrowser({includeSyntheticTranscript=false,challengeHex}={}) {
  const kit = new PasskeyKit({
    rpcUrl: TESTNET_RPC, networkPassphrase: Networks.TESTNET, walletWasmHash: WALLET_WASM,
    rpId: location.hostname, allowedOrigins: [location.origin], requireUserVerification: true,
  });
  const ids = [];
  const synthetic = [];
  const hex = x=>Array.from(x,b=>b.toString(16).padStart(2,"0")).join("");
  const approvals = [];
  if (challengeHex !== undefined && !/^[0-9a-f]{64}$/i.test(challengeHex)) throw Error("Invalid synthetic challenge");
  const challenge = challengeHex === undefined
    ? crypto.getRandomValues(new Uint8Array(32))
    : Uint8Array.from(challengeHex.match(/../g),x=>parseInt(x,16));
  for (const role of ["maintainer","reviewer"]) {
    const k = await kit.createKey("ReleaseProof virtual-browser QA", role, {
      authenticatorSelection:{residentKey:"required",userVerification:"required"},
    });
    const transcript = await signPrivateApproval(k.keyId,challenge);
    const client = new TextDecoder().decode(transcript.client_data_json);
    const decoded = JSON.parse(client);
    const expected = btoa(String.fromCharCode(...challenge)).replace(/=/g,"").replace(/\+/g,"-").replace(/\//g,"_");
    if (decoded.origin !== location.origin || decoded.type !== "webauthn.get" || decoded.challenge !== expected) {
      throw Error("Challenge, origin or type did not match");
    }
    const rpHash = new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(location.hostname)));
    if (rpHash.some((v,i)=>v!==transcript.authenticator_data[i])) throw Error("RP hash did not match.");
    const pub = await crypto.subtle.importKey("raw",k.publicKey,{name:"ECDSA",namedCurve:"P-256"},false,["verify"]);
    const hash = new Uint8Array(await crypto.subtle.digest("SHA-256",transcript.client_data_json));
    const message = new Uint8Array(transcript.authenticator_data.length + hash.length);
    message.set(transcript.authenticator_data);message.set(hash,transcript.authenticator_data.length);
    approvals.push(await crypto.subtle.verify({name:"ECDSA",hash:"SHA-256"},pub,transcript.signature,message));
    ids.push(k.keyId);
    if(includeSyntheticTranscript) synthetic.push({role, publicKeyHex:hex(k.publicKey), signatureHex:hex(transcript.signature), authenticatorDataHex:hex(transcript.authenticator_data), clientDataJSON:client});
  }
  return {distinctCredentials:ids[0]!==ids[1],verifiedSignedChallenges:approvals.filter(Boolean).length,...(includeSyntheticTranscript?{challengeHex:hex(challenge),approvals:synthetic}:{})};
}
