#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { open } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';

const help = `ReleaseProof · read-only setup preview

  releaseproof-setup setup --source ./my-contract
  releaseproof-setup setup --wasm ./deployed.wasm
  releaseproof-setup setup --source ./my-contract --json

--source is for a contract that has NOT been deployed. The pinned Stellar
Rust example gets a review-only diff; other sources get a manual plan.
--wasm inspects exports, not the chain, authorization or storage.
A possible interface match does not authorize an upgrade.
No files changed, packages installed, signatures requested or transactions sent.
`;
const sha = data => createHash('sha256').update(data).digest('hex');
const example = '2537fd9f9b71472301f4e91a11e182e6216986a85e90359d662086f38fe1cbba';
async function bounded(file, max) {
  const handle = await open(file,'r');
  try {
    const s = await handle.stat();
    if (!s.isFile() || s.size > max) throw new Error('Expected a regular file within the size limit.');
    const bytes = Buffer.alloc(max+1);
    let total = 0;
    while(total < bytes.length) {
      const {bytesRead} = await handle.read(bytes, total, bytes.length-total, total);
      if (!bytesRead) break;
      total += bytesRead;
    }
    if (total > max) throw new Error('Input exceeds the size limit.');
    return bytes.subarray(0,total);
  } finally { await handle.close(); }
}
const empty = {schema:'releaseproof.setup/v1', filesChanged:false, transactionsSent:false, authorizationVerified:false};
function diff(before, after) {
  const a = before.trimEnd().split('\n'), b = after.trimEnd().split('\n');
  return ['--- a/src/lib.rs','+++ b/src/lib.rs',`@@ -1,${a.length} +1,${b.length} @@`,...a.map(x=>'-'+x),...b.map(x=>'+'+x),''].join('\n');
}
async function inspectSource(root) {
  await bounded(resolve(root,'Cargo.toml'), 128 * 1024);
  const src = (await bounded(resolve(root,'src','lib.rs'), 512 * 1024)).toString('utf8').replaceAll('\r\n','\n');
  const sourceSha256 = sha(src);
  const fixed = sourceSha256 === example;
  const steps = fixed ? [
    'Review the example-only diff before applying. This changes the constructor and is for new deployments only.',
    'The old example tests target a different constructor. The draft adds a smoke test; compile and add authorization/upgrade tests before deploying.',
    'Set two distinct enrolled roles. Do not leave a separate upgrade route.',
  ] : [
    'No patch was generated for this layout. Use the OpenZeppelin Soroban upgrade pattern and review contract-specific changes.',
    'For an existing deployment, inspect its currently authorized upgrade route instead; this source plan cannot migrate it.',
  ];
  return {...empty, status:fixed?'example-diff-for-review':'manual-source-review', sourceSha256, steps,
    ...(fixed?{patch:diff(src,(await bounded(new URL('./setup-templates/stellar-example-next.rs',import.meta.url),128*1024)).toString('utf8'))}:{})};
}
async function inspectWasm(path) {
  const bytes = await bounded(path,1024*1024);
  let mod;
  try { mod = new WebAssembly.Module(bytes); } catch { throw new Error('Could not parse WASM. No compatibility conclusion.'); }
  const names = new Set(WebAssembly.Module.exports(mod).filter(x=>x.kind==='function').map(x=>x.name));
  const required = ['upgrade_public','nonce','version'];
  const missing = required.filter(x=>!names.has(x));
  const status = missing.length===0?'interface-candidate':names.has('upgrade')?'legacy-route-review':'no-recognized-route';
  const steps = status==='interface-candidate'
    ? ['Confirm this exact WASM is installed at the intended Testnet address.', 'Verify the current authority, two-role policy and all upgrade paths before proposing or signing. Exports alone prove none of these.']
    : status==='legacy-route-review'
      ? ['The WASM exports an upgrade function, but not the full ReleaseProof interface.', 'Review the existing on-chain authority and state migration explicitly. Do not apply the new-source template to a deployed contract.']
      : ['Stop. No supported route was recognized. Unrecognized exports do not prove immutability.', 'An actually immutable deployment cannot adopt the gate in place.'];
  return {...empty,status,wasmSha256:sha(bytes),missingExports:missing,steps};
}
async function main(argv) {
  if (!argv.length || (argv.length===1 && ['-h','--help','help'].includes(argv[0]))) { console.log(help); return; }
  if (argv[0]!=='setup') throw new Error('Unknown command. Run releaseproof-setup --help.');
  const {values}=parseArgs({args:argv.slice(1),options:{source:{type:'string'},wasm:{type:'string'},json:{type:'boolean'},help:{type:'boolean',short:'h'}}});
  if(values.help) { console.log(help); return; }
  if(Boolean(values.source)===Boolean(values.wasm)) throw new Error('Choose exactly one of --source or --wasm.');
  const report=values.source?await inspectSource(values.source):await inspectWasm(values.wasm);
  if(values.json) console.log(JSON.stringify(report));
  else {
    console.log('ReleaseProof setup: '+report.status);
    for(const step of report.steps) console.log('  • '+step);
    if(report.patch) console.log('\n'+report.patch);
    console.log('Read-only. No files modified or transactions sent.');
  }
}
main(process.argv.slice(2)).catch(e=>{console.error('ReleaseProof: '+e.message);process.exitCode=2;});
