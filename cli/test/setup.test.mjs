import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../releaseproof.mjs',import.meta.url));
const call = (...args) => spawnSync(process.execPath,[cli,...args],{encoding:'utf8',timeout:5000});
const sandbox = (t) => {
  const dir=mkdtempSync(join(tmpdir(),'rp-setup-test-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  return dir;
};
const json = (r) => { assert.equal(r.status,0,r.stderr); return JSON.parse(r.stdout); };
const orig = readFileSync(new URL('./fixtures/stellar-example-original.rs',import.meta.url),'utf8');
function createSource(t,src) {
  const dir=sandbox(t);
  mkdirSync(join(dir,'src'));
  writeFileSync(join(dir,'Cargo.toml'),'[package]\nname = "sample"\n');
  writeFileSync(join(dir,'src','lib.rs'),src);
  return dir;
}
test('pinned source returns an applicable diff without writing',t=>{
  const path=createSource(t,orig);
  const result=json(call('setup','--source',path,'--json'));
  assert.equal(result.status,'example-diff-for-review');
  assert.match(result.patch,/^--- a\/src\/lib.rs/);
  assert.match(result.patch,/\+        maintainer.require_auth\(\);/);
  assert.match(result.patch,/\+        reviewer.require_auth\(\);/);
  assert.equal(result.transactionsSent,false);
  assert.equal(result.authorizationVerified,false);
  assert.equal(readFileSync(join(path,'src','lib.rs'),'utf8'),orig);
  const apply=spawnSync('git',['apply','--check','-'],{cwd:path,input:result.patch,encoding:'utf8'});
  assert.equal(apply.status,0,apply.stderr);
});
test('known fixture also matches CRLF and remains unmodified',t=>{
  const crlf=orig.replaceAll('\n','\r\n'), path=createSource(t,crlf);
  assert.equal(json(call('setup','--source',path,'--json')).status,'example-diff-for-review');
  assert.equal(readFileSync(join(path,'src','lib.rs'),'utf8'),crlf);
});
test('unknown source gets no patch',t=>{
  const path=createSource(t,orig+'// modified\n');
  const result=json(call('setup','--source',path,'--json'));
  assert.equal(result.status,'manual-source-review');
  assert.equal(result.patch,undefined);
});
test('published template WASM reports interface only, never authorization',()=>{
  const wasm=fileURLToPath(new URL('../../web/public/wasm/base.wasm',import.meta.url));
  const result=json(call('setup','--wasm',wasm,'--json'));
  assert.equal(result.status,'interface-candidate');
  assert.equal(result.authorizationVerified,false);
  assert.deepEqual(result.missingExports,[]);
});
test('valid wasm without known route is unknown, not proven immutable',t=>{
  const file=join(sandbox(t),'empty.wasm');
  writeFileSync(file,Buffer.from([0,97,115,109,1,0,0,0]));
  const result=json(call('setup','--wasm',file,'--json'));
  assert.equal(result.status,'no-recognized-route');
  assert.match(result.steps.join(' '),/do not prove immutability/);
});
test('malformed module and ambiguous mode stop with a useful error',t=>{
  const file=join(sandbox(t),'bad.wasm');
  writeFileSync(file,'nope');
  const bad=call('setup','--wasm',file,'--json');
  assert.equal(bad.status,2);
  assert.match(bad.stderr,/Could not parse WASM/);
  assert.equal(call('setup','--wasm',file,'--source','other').status,2);
  assert.equal(call('--help').status,0);
});

test('one folder argument is concise and optional --diff matches the explicit command',t=>{
  const folder=createSource(t,orig);
  const result=call(folder);
  assert.equal(result.status,0,result.stderr);
  assert.match(result.stdout,/Source patch ready to review/);
  assert.match(result.stdout,/Add --diff/);
  assert.doesNotMatch(result.stdout,/--- a\/src/);
  assert.equal(call(folder,'--diff').stdout,call('setup','--source',folder).stdout);
  assert.deepEqual(json(call(folder,'--json')),json(call('setup','--source',folder,'--json')));
  assert.equal(readFileSync(join(folder,'src','lib.rs'),'utf8'),orig);
});

test('one WASM path with spaces matches the explicit command and cannot request --diff',t=>{
  const dir=sandbox(t);
  const path=join(dir,'candidate test.WASM');
  const fixture=fileURLToPath(new URL('../../web/public/wasm/base.wasm',import.meta.url));
  writeFileSync(path,readFileSync(fixture));
  assert.deepEqual(json(call(path,'-j')),json(call('setup','--wasm',path,'--json')));
  assert.equal(call(path,'--diff').status,2);
  assert.equal(call(path,dir).status,2);
});
