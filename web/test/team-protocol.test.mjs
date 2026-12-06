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
