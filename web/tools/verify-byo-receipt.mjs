#!/usr/bin/env node
import { createHash } from 'node:crypto';

const contract = 'CDADA7XNADSY64HKZDUNEBJJII26242NB5F3JPQQLI3CPTOPRCZG5PMA';
const operation = '26542403968106497';
const tx = '2cb2767e6c811145eb5b7ed185a33af34d656ffca00b299d760b970ae72e3b1e';
const approved = '0e409f70ac426efde09204786407f7a150f78684fa0c7e95b7f7207b1ecc1ab5';
const ledger = 6179885;
const expert = 'https://api.stellar.expert/explorer/testnet';
const horizon = 'https://horizon-testnet.stellar.org';
async function get(url, mode) {
  const res = await fetch(url,{signal:AbortSignal.timeout(10000),redirect:'error'});
  if (!res.ok) throw new Error('Evidence endpoint returned HTTP '+res.status);
  if (mode==='json') return res.json();
  const reader=res.body.getReader();
  const chunks=[];
  let size=0;
  try {
    while(true) {
      const {value,done}=await reader.read();
      if(done) break;
      size+=value.length;
      if(size>1024*1024) throw new Error('Indexed WASM exceeded the read limit.');
      chunks.push(value);
    }
  } finally { await reader.cancel(); }
  return Buffer.concat(chunks);
}
try {
  const [versions, op, transaction]=await Promise.all([
    get(`${expert}/contract/${contract}/version?limit=25&order=desc`,'json'),
    get(`${horizon}/operations/${operation}`,'json'),
    get(`${expert}/tx/${tx}`,'json')
  ]);
  const row=versions?._embedded?.records?.find(v=>v.operation===operation);
  if(row?.wasm!==approved || op.id!==operation || op.transaction_hash!==tx ||
    op.transaction_successful!==true || op.type!=='invoke_host_function' ||
    transaction.hash!==tx || transaction.ledger!==ledger) {
    throw new Error('Could not match the recorded version to the successful operation.');
  }
  const bytes=await get(`${expert}/contract-wasm/${row.wasm}`,'wasm');
  if(!bytes.subarray(0,8).equals(Buffer.from([0,97,115,109,1,0,0,0]))) throw new Error('The response is not WASM.');
  const downloadedSha256=createHash('sha256').update(bytes).digest('hex');
  if(downloadedSha256!==approved) throw new Error('The downloaded bytes do not match the approved WASM.');
  console.log(JSON.stringify({network:'stellar:testnet', evidence:'indexed-historical-upgrade', contract,operation,tx,ledger,approvedSha256:approved,downloadedSha256,wasmBytes:bytes.length,signaturesRequested:false,transactionsSent:false},null,2));
} catch (e) {
  console.error('Historical proof unavailable or unmatched: '+e.message+'. Do not treat this as approval or current chain state.');
  process.exitCode=1;
}
