import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const packaged = new URL('./team/tools/team.mjs', import.meta.url);
const checkout = new URL('../web/tools/team.mjs', import.meta.url);
const engine = existsSync(packaged) ? packaged : checkout;
export async function runTeam(args) {
  if (!existsSync(engine)) throw new Error('The Team pilot engine is missing. Use the packaged preview or a full checkout.');
  await new Promise((resolve,reject)=>{
    const proc=spawn(process.execPath,[fileURLToPath(engine),...args],{stdio:'inherit',shell:false,windowsHide:true});
    proc.once('error',reject);
    proc.once('close',(code)=>code===0?resolve():reject(new Error('Team operation did not complete. Review its status before retrying.')));
  });
}

export async function teamCommand(args) {
  if(!args.length||args[0]==='--help'||args[0]==='-h'){
    console.log('releaseproof-preview team <init|wallet|check|submit|refresh> STATE [...]');
    console.log('Stellar Testnet only. Keep the state, private links and approval files private.');
    return;
  }
  if(!['init','wallet','check','submit','refresh','prepare'].includes(args[0])) {
    throw new Error('Unknown Team operation. Run releaseproof-preview team --help.');
  }
  // A fresh gated template is available for a disposable lab; do not use this path for BYO.
  if(args[0]==='prepare') {
    if(args[1]!=='--demo'||args.length!==4)throw new Error('Testnet template bootstrap requires team prepare --demo STATE ORIGIN.');
    return runTeam(['prepare',...args.slice(2)]);
  }
  const counts={init:2,wallet:4,check:3,submit:4,refresh:2};
  if(args.length!==counts[args[0]])throw new Error('Incorrect number of Team arguments. See team --help.');
  return runTeam(args);
}
