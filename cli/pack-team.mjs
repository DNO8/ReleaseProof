import { cp, mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join,resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
const root=fileURLToPath(new URL('..',import.meta.url));
const dest=resolve(process.argv[2]??'.');
const dir=await mkdtemp(join(tmpdir(),'releaseproof-team-pack-'));
function npm(args) {
  const path=process.env.npm_execpath;
  if(!path)throw new Error('Run with npm run pack:team.');
  const result=spawnSync(process.execPath,[path,...args],{cwd:dir,stdio:'inherit',windowsHide:true});
  if(result.status!==0)throw new Error('npm did not finish the pack step.');
}
try{
  await mkdir(dest,{recursive:true});
  for(const path of ['package.json','package-lock.json','releaseproof.mjs','upgrade-check.mjs','team-engine.mjs','setup-templates']){
    await cp(join(root,'cli',path),join(dir,path),{recursive:true});
  }
  for(const path of ['tools/team.mjs','tools/artifact.mjs','tools/github-notice.mjs','src/scope.js','src/team-protocol.js','public/wasm/base.wasm','public/wasm/candidate.wasm']){
    const into=join(dir,'team',path); await mkdir(resolve(into,'..'),{recursive:true});
    await cp(join(root,'web',path),into);
  }
  npm(['ci','--ignore-scripts','--no-audit','--no-fund']);
  npm(['pack','--ignore-scripts','--pack-destination',dest]);
} finally {await rm(dir,{recursive:true,force:true});}
