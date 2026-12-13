import { createHash } from 'node:crypto';
import { open } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { runTeam } from './team-engine.mjs';
import { Address, Networks, StrKey, xdr } from '@stellar/stellar-sdk';
import { Spec } from '@stellar/stellar-sdk/contract';
import { Server } from '@stellar/stellar-sdk/rpc';

const RPC = 'https://soroban-testnet.stellar.org';
const hex64 = /^[a-f0-9]{64}$/;
const sha = data => createHash('sha256').update(data).digest('hex');
const required = ['nonce','version','upgrade_public'];
const usage = `releaseproof-preview upgrade ./candidate.wasm [--profile .releaseproof.json] [--json]
Read-only unless you explicitly pass --prepare --state FILE --origin URL.
Prepare can upload the candidate on Testnet and gives you two private review links.
It never executes the upgrade. Use the team submit command with both approvals.`;
async function file(path, max) {
  const handle=await open(path,'r');
  try {
    const stat=await handle.stat();
    if(!stat.isFile()||stat.size>max)throw new Error('Expected a regular file within the size limit.');
    const buffer=Buffer.alloc(max+1);
    let total=0;
    while(total<buffer.length) {
      const {bytesRead}=await handle.read(buffer,total,buffer.length-total,total);
      if(!bytesRead)break;
      total+=bytesRead;
    }
    if(total>max)throw new Error('File exceeds the size limit.');
    return buffer.subarray(0,total);
  } finally { await handle.close(); }
}
export function checkProfile(p) {
  if(!p || typeof p!=='object' || Object.keys(p).sort().join(',')!=='activeSha256,contract,network' ||
     p.network!=='stellar:testnet'||typeof p.contract!=='string'||!StrKey.isValidContract(p.contract)||
     typeof p.activeSha256!=='string'|| !hex64.test(p.activeSha256)) {
    throw new Error('The profile must pin a Testnet contract and its expected active SHA-256. Do not include credentials.');
  }
  return p;
}
export async function readTarget(target) {
  const rpc=new Server(RPC,{timeout:10000});
  if ((await rpc.getNetwork()).passphrase!==Networks.TESTNET) throw new Error('Unexpected network; stopped.');
  const key=xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({
    contract:new Address(target).toScAddress(),
    key:xdr.ScVal.scvLedgerKeyContractInstance(),
    durability:xdr.ContractDataDurability.persistent(),
  }));
  const ledger=await rpc.getLedgerEntries(key);
  const bin=ledger.entries?.[0]?.val?.contractData().val().instance().executable();
  if(bin?.switch().name!=='contractExecutableWasm')throw new Error('No direct-WASM contract instance was found.');
  const bytes=Buffer.from(await rpc.getContractWasmByHash(bin.wasmHash()));
  if(sha(bytes)!==bin.wasmHash().toString('hex'))throw new Error('Returned bytes do not match the installed hash.');
  return {bytes,ledger:ledger.latestLedger};
}
function shape(bytes,name) {
  try {
    const func=Spec.fromWasm(bytes).getFunc(name);
    return JSON.stringify([func.inputs().map(x=>x.type().toXDR('base64')),func.outputs().map(x=>x.toXDR('base64'))]);
  } catch { throw new Error('Unrecognized ReleaseProof interface: '+name); }
}
export async function assessUpgrade(rawProfile,candidate,lookup=readTarget) {
  const p=checkProfile(rawProfile);
  if(!WebAssembly.validate(candidate))throw new Error('Candidate is not valid WASM.');
  const candidateSha256=sha(candidate);
  if(candidateSha256===p.activeSha256)throw new Error('Candidate is identical to the expected active code.');
  const observed=await lookup(p.contract);
  if(!Number.isInteger(observed.ledger)||observed.ledger<1)throw new Error('Installed WASM observation has no valid ledger.');
  if(sha(observed.bytes)!==p.activeSha256)throw new Error('Active WASM differs from the profile. Stop and review the target.');
  for(const method of required) {
    if(shape(candidate,method)!==shape(observed.bytes,method))throw new Error('Candidate changes the expected interface: '+method);
  }
  return {schema:'releaseproof.upgrade-preflight/v1',network:p.network,contract:p.contract,ledger:observed.ledger,
    activeSha256:p.activeSha256,candidateSha256,interfaceMatched:true,authorizationVerified:false,
    uploaded:false,signaturesRequested:false,transactionsSent:false};
}
export async function upgradeCheck(argv) {
  const {positionals,values}=parseArgs({args:argv,allowPositionals:true,options:{json:{type:'boolean',short:'j'},
    profile:{type:'string'},prepare:{type:'boolean'},state:{type:'string'},origin:{type:'string'},
    help:{type:'boolean',short:'h'}}});
  if(values.help||!argv.length){console.log(usage);return;}
  if(positionals.length!==1 || !/\.wasm$/i.test(positionals[0]))throw new Error(usage);
  if(values.prepare && (!values.state||!values.origin))throw new Error('Prepare needs --state and --origin.');
  if(!values.prepare && (values.state!==undefined||values.origin!==undefined))throw new Error('State and origin are only used with explicit --prepare.');
  const profile=JSON.parse(await file(resolve(values.profile??'.releaseproof.json'),4096));
  const candidate=resolve(positionals[0]);
  const result=await assessUpgrade(profile,await file(candidate,128*1024));
  if(values.prepare) {
    return runTeam(['prepare-existing',resolve(values.state),values.origin,'--wasm',candidate,
      '--contract',result.contract,result.activeSha256,result.candidateSha256]);
  }
  if(values.json)console.log(JSON.stringify(result));
  else {
    console.log('Testnet preflight passed at ledger '+result.ledger);
    console.log('Contract: '+result.contract);
    console.log('Candidate SHA-256: '+result.candidateSha256);
    console.log('Interface matches. Permissions and business logic not verified.');
    console.log('No upload, signatures or transactions.');
  }
}
