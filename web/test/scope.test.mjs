import assert from "node:assert/strict";
import test from "node:test";
import {Address,StrKey,xdr} from "@stellar/stellar-sdk";
import {checkAuthorizationScope,upgradeParams} from "../src/scope.js";
const id = v => StrKey.encodeContract(Buffer.alloc(32,v));
const [a,b,c,target] = [id(1),id(2),id(3),id(4)];
const hash = "0b".repeat(32), nonce=4n;
function entry(signer,{recipient=target, args=upgradeParams(hash,nonce), fn="upgrade_public", nested=[]}={}){
  return new xdr.SorobanAuthorizationEntry({
    credentials:xdr.SorobanCredentials.sorobanCredentialsAddress(new xdr.SorobanAddressCredentials({
      address:new Address(signer).toScAddress(),nonce:xdr.Int64.fromString("13"),
      signatureExpirationLedger:1,signature:xdr.ScVal.scvVoid(),
    })),
    rootInvocation:new xdr.SorobanAuthorizedInvocation({
      function:xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(new xdr.InvokeContractArgs({
        contractAddress:new Address(recipient).toScAddress(),functionName:fn,args,
      })),
      subInvocations:nested,
    }),
  });
}
const check=entries=>checkAuthorizationScope(entries,target,hash,nonce,[a,b]);
test("exact two authorization roots for separate wallet addresses accepted",()=>assert.doesNotThrow(()=>check([entry(a),entry(b)])));
for(const [label,override] of [
  ["different target",{recipient:c}],["different build",{args:upgradeParams("aa".repeat(32),nonce)}],
  ["different nonce",{args:upgradeParams(hash,7n)}],["different method",{fn:"upgrade"}],
  ["extra invocation",{nested:[entry(c).rootInvocation()]}],
]) test("refuses "+label,()=>assert.throws(()=>check([entry(a),entry(b,override)])));
test("refuses a sole approver, repeated signer, unknown signer and extra signer",()=>{
 for(const entries of [[entry(a)],[entry(a),entry(a)],[entry(a),entry(c)],[entry(a),entry(b),entry(c)]]){
   assert.throws(()=>check(entries));
 }
});
