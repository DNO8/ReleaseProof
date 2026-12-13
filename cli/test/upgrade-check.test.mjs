import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { assessUpgrade } from '../upgrade-check.mjs';
const base=readFileSync(new URL('../../web/public/wasm/base.wasm',import.meta.url));
const candidate=readFileSync(new URL('../../web/public/wasm/candidate.wasm',import.meta.url));
const sha=v=>createHash('sha256').update(v).digest('hex');
const profile={network:'stellar:testnet',contract:'CDADA7XNADSY64HKZDUNEBJJII26242NB5F3JPQQLI3CPTOPRCZG5PMA',activeSha256:sha(base)};
test('preflight pins target and both hashes without authorization or writes',async()=>{
  const out=await assessUpgrade(profile,candidate,async address=>{
    assert.equal(address,profile.contract);
    return {bytes:base,ledger:5};
  });
  assert.equal(out.ledger,5);
  assert.equal(out.candidateSha256,sha(candidate));
  for(const field of ['uploaded','signaturesRequested','transactionsSent','authorizationVerified'])assert.equal(out[field],false);
});
test('wrong network, invalid ID, embedded secret, malformed or no-op candidate stop before RPC',async()=>{
  const stop=async()=>assert.fail('RPC called');
  await assert.rejects(assessUpgrade({...profile,network:'stellar:mainnet'},candidate,stop),/profile/);
  await assert.rejects(assessUpgrade({...profile,contract:'CABC'},candidate,stop),/profile/);
  await assert.rejects(assessUpgrade({...profile,seed:'never include this'},candidate,stop),/credentials/);
  await assert.rejects(assessUpgrade(profile,Buffer.alloc(10),stop),/valid WASM/);
  await assert.rejects(assessUpgrade(profile,base,stop),/identical/);
});
test('refuses drift, absent evidence and unknown WASM interface',async()=>{
  await assert.rejects(assessUpgrade(profile,candidate,async()=>({bytes:candidate,ledger:5})),/Active WASM differs/);
  await assert.rejects(assessUpgrade(profile,candidate,async()=>({bytes:base,ledger:undefined})),/valid ledger/);
  const minimal=Buffer.from([0,97,115,109,1,0,0,0]);
  await assert.rejects(assessUpgrade(profile,minimal,async()=>({bytes:base,ledger:5})),/Unrecognized ReleaseProof interface/);
});
