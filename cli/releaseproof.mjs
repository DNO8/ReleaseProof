#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { open } from 'node:fs/promises';
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';

const help = `ReleaseProof · read-only setup preview

  releaseproof-setup .                 Preview the current contract folder
  releaseproof-setup ./candidate.wasm  Inspect one compiled contract
  releaseproof-setup . --diff          Show the proposed source patch
  releaseproof-setup . --json          Machine-readable report
  releaseproof-preview upgrade --help  Testnet preflight and review links

Source mode is for a contract that has NOT been deployed. The pinned Stellar
Rust example gets a review-only diff; other sources get a manual plan.
WASM mode inspects exports, not the chain, authorization or storage.
Explicit form: releaseproof-setup setup --source DIR | --wasm FILE.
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
  if(argv[0]==='team') return (await import('./team-engine.mjs')).teamCommand(argv.slice(1));
  if(argv[0]==='upgrade') return (await import('./upgrade-check.mjs')).upgradeCheck(argv.slice(1));
  const explicit=argv[0]==='setup';
  const {values,positionals}=parseArgs({
    args:explicit?argv.slice(1):argv,allowPositionals:!explicit,
    options:{source:{type:'string'},wasm:{type:'string'},json:{type:'boolean',short:'j'},diff:{type:'boolean'},help:{type:'boolean',short:'h'}},
  });
  if(values.help) { console.log(help); return; }
  let {source,wasm}=values;
  if(explicit) {
    if(Boolean(source)===Boolean(wasm)) throw new Error('Choose exactly one of --source or --wasm.');
  } else {
    if(positionals.length!==1 || source!==undefined || wasm!==undefined) throw new Error('Pass one folder or WASM file. Run releaseproof-setup --help.');
    const path=positionals[0];
    if(/\.wasm$/i.test(path)) wasm=path; else source=path;
  }
  if(values.diff && wasm) throw new Error('--diff applies only to a source folder.');
  const report=source?await inspectSource(source):await inspectWasm(wasm);
  if(values.json) console.log(JSON.stringify(report));
  else {
    const summaries={
      'example-diff-for-review':'Source patch ready to review (new deployments only).',
      'manual-source-review':'Manual review needed. No patch was generated.',
      'interface-candidate':'Expected exports found. On-chain permissions not checked.',
      'legacy-route-review':'Existing upgrade route needs manual review.',
      'no-recognized-route':'No supported upgrade route found. No change proposed.',
    };
    console.log('ReleaseProof setup: '+summaries[report.status]);
    if(explicit || values.diff) {
      for(const step of report.steps) console.log('  • '+step);
      if(report.patch) console.log('\n'+report.patch);
    } else if(report.patch) console.log('Add --diff to see the proposed changes.');
    console.log('Read-only. No files modified or transactions sent.');
  }
}
main(process.argv.slice(2)).catch(e=>{console.error('ReleaseProof: '+e.message);process.exitCode=2;});
