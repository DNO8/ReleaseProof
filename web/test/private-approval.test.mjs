import assert from "node:assert/strict";
import test from "node:test";
import {generateKeyPairSync,sign,verify} from "node:crypto";
import {signPrivateApproval} from "../src/private-approval.js";
const opts={rpId:"localhost"};
const challenge=Buffer.alloc(32,11);
const keyId=Buffer.alloc(32,55).toString("base64url");
const {privateKey,publicKey}=generateKeyPairSync("ec",{namedCurve:"P-256"});
function assertion({flags=5,id=keyId}={}) {
  const authenticatorData=Buffer.alloc(37);
  authenticatorData[32]=flags;
  const clientDataJSON=Buffer.from(JSON.stringify({type:"webauthn.get",challenge:challenge.toString("base64url"),origin:"http://localhost:5173"}));
  const signature=sign("SHA256",authenticatorData,privateKey).toString("base64url");
  return {id,response:{authenticatorData:authenticatorData.toString("base64url"),clientDataJSON:clientDataJSON.toString("base64url"),signature}};
}
test("SDK private signing adapter requests exact credential, challenge and required UV",async()=>{
 const result=await signPrivateApproval(keyId,challenge,{...opts,authenticate:async({optionsJSON})=>{
   assert.equal(optionsJSON.challenge,challenge.toString("base64url"));
   assert.deepEqual(optionsJSON.allowCredentials,[{id:keyId,type:"public-key"}]);
   assert.equal(optionsJSON.userVerification,"required");
   return assertion();
 }});
 assert.equal(result.signature.length,64);
 assert.equal(result.authenticator_data[32],5);
 assert.ok(verify("SHA256",result.authenticator_data,{key:publicKey,dsaEncoding:"ieee-p1363"},result.signature));
});
test("Reject missing user verification, unexpected key or invalid challenge",async()=>{
 await assert.rejects(()=>signPrivateApproval(keyId,challenge,{...opts,authenticate:async()=>assertion({flags:1})}),/presencia y verificación/);
 await assert.rejects(()=>signPrivateApproval(keyId,challenge,{...opts,authenticate:async()=>assertion({id:Buffer.alloc(32,56).toString("base64url")})}),/no coincide/);
 await assert.rejects(()=>signPrivateApproval(keyId,Buffer.alloc(31),opts),/32 bytes/);
});
