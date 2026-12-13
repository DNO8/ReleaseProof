import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const { chromium }=createRequire(import.meta.url)(process.env.RP_PLAYWRIGHT_MODULE ?? 'playwright-core');
import { spawn } from 'node:child_process';
import { readFileSync,writeFileSync,mkdtempSync,rmSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join,resolve } from 'node:path';
import { tmpdir } from 'node:os';
const [bin,root,receiptPath]=process.argv.slice(2).map(s=>resolve(s));
if(process.env.RUN_RELEASEPROOF_TEAM_TESTNET!=='1') throw new Error('Opt in with RUN_RELEASEPROOF_TEAM_TESTNET=1. This uses disposable Stellar Testnet accounts.');
const temp=mkdtempSync(join(tmpdir(),'releaseproof-pack-live-'));
const state=join(temp,'state.json');
const origin='http://localhost:8800';
const cli=(...args)=>new Promise((ok,bad)=>{
  const p=spawn(bin,args,{shell:false,timeout:110000});
  let out='',err='';p.stdout.on('data',x=>out+=x);p.stderr.on('data',x=>err+=x);
  p.once('error',bad);
  p.once('close',code=>{
    if(code!==0)return bad(new Error(args.slice(0,2).join(' ')+' failed: '+err.replace(/https?:\/\/\S+#\S+/g,'[private review link]').trim().slice(0,1000)));
    try{ok(JSON.parse(out));}catch{bad(new Error('No JSON was returned.'));}
  });
});
const stage=n=>console.log(n);
let browser;
try{
  await cli('team','init',state); stage('Disposable fee payer funded on Testnet.');
  const proxy=process.env.HTTPS_PROXY || process.env.https_proxy;
  const launch={executablePath:process.env.CHROMIUM_PATH,headless:true};
  if(proxy){const url=new URL(proxy);launch.proxy={server:url.origin,bypass:'localhost,127.0.0.1'};if(url.username){launch.proxy.username=decodeURIComponent(url.username);launch.proxy.password=decodeURIComponent(url.password);}}
  browser=await chromium.launch(launch);
  const sessions={};
  async function visible(page,id,condition='visible'){
    try{if(condition==='visible')await page.locator(id).waitFor({state:'visible',timeout:40000});
      else await page.locator(id).click({trial:true,timeout:40000});}
    catch {throw new Error(id+': '+(await page.locator('#team-status').innerText().catch(()=>'(not loaded)')).slice(0,450));}
  }
  for(const [role,width] of [['maintainer',1280],['reviewer',393]]){
    const ctx=await browser.newContext({viewport:{width,height:844},hasTouch:width<500});
    if(process.env.RP_RPC_RELAY==='1') await ctx.route('https://soroban-testnet.stellar.org/**',async route=>{
      const req=route.request();
      if(req.method()!=='POST')return route.abort();
      const payload=req.postDataJSON();
      const allowed=['getHealth','getNetwork','getLatestLedger','getLedgerEntries','getTransaction','simulateTransaction'];
      if(!payload||!allowed.includes(payload.method)) throw new Error('Unexpected browser RPC method: '+payload?.method);
      const response=await fetch('https://soroban-testnet.stellar.org',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(payload),signal:AbortSignal.timeout(18000)});
      await route.fulfill({status:response.status,body:await response.text(),headers:{'content-type':'application/json','access-control-allow-origin':origin}});
    });
    const page=await ctx.newPage();
    page.on('requestfailed', r=>{ if(r.url().startsWith('https://soroban-testnet.stellar.org/')) console.log('Browser Testnet fetch: '+r.failure()?.errorText); });
    const cd=await ctx.newCDPSession(page);
    await cd.send('WebAuthn.enable');
    const {authenticatorId}=await cd.send('WebAuthn.addVirtualAuthenticator',{options:{protocol:'ctap2',transport:'internal',hasResidentKey:true,hasUserVerification:true,isUserVerified:true,automaticPresenceSimulation:true}});
    await page.goto(origin+'/review.html?role='+role,{waitUntil:'domcontentloaded'});
    await page.locator('#enroll-team').click();
    await visible(page,'#team-output');
    const out=join(temp,role+'.json');
    writeFileSync(out,await page.locator('#team-output').inputValue(),{mode:0o600});
    await cli('team','wallet',state,role,out);
    sessions[role]={ctx,page,cd,authenticatorId};
    stage('Enrolled separate virtual '+role+' profile.');
  }
  async function sign(role,proposal,lane) {
    const {page,cd,authenticatorId}=sessions[role];
    const u=new URL(proposal[role]);
    assert.equal(u.origin,origin);
    assert.ok(u.hash);
    await page.goto(u.href,{waitUntil:'domcontentloaded'});
    await visible(page,'#review-connect','enabled');
    assert.equal(await page.locator('#review-hash').innerText(),proposal.hash);
    await page.locator('#review-connect').click();
    await visible(page,'#review-sign','enabled');
    await page.locator('#review-sign').click();
    await visible(page,'#team-output');
    const cred=await cd.send('WebAuthn.getCredentials',{authenticatorId});
    assert.equal(cred.credentials.length,1);
    const file=join(temp,lane+'-'+role+'.json');
    writeFileSync(file,await page.locator('#team-output').inputValue(),{mode:0o600});
    return file;
  }
  const bootstrap=await cli('team','prepare','--demo',state,origin);
  stage('Disposable template deployed and bootstrap links created.');
  // Setup only: no one signs the bootstrap round. Retire that unsigned local
  // fixture draft so the existing-address command begins with an idle state.
  const fixture=JSON.parse(readFileSync(state,'utf8'));
  assert.equal(fixture.proposal.target,bootstrap.target);
  assert.ok(!fixture.receipt && !fixture.pending);
  delete fixture.proposal;
  delete fixture.round;
  writeFileSync(state,JSON.stringify(fixture),{mode:0o600});
  const installed={address:bootstrap.target,installedWasm:bootstrap.activeHash};
  stage('Fresh V1 test contract ready. No bootstrap approvals were requested.');
  const profile=join(temp,'profile.json');
  writeFileSync(profile,JSON.stringify({network:'stellar:testnet',contract:installed.address,activeSha256:installed.installedWasm}));
  const candidate=join(temp,'candidate test.wasm');
  const bytes=readFileSync(join(root,'public/wasm/candidate.wasm'));
  writeFileSync(candidate,bytes);
  const dry=await cli('upgrade',candidate,'--profile',profile,'--json');
  assert.equal(dry.transactionsSent,false);assert.equal(dry.contract,installed.address);
  const proposed=await cli('upgrade',candidate,'--profile',profile,'--prepare','--state',state,'--origin',origin);
  assert.equal(proposed.target,installed.address);
  assert.equal(proposed.hash,createHash('sha256').update(bytes).digest('hex'));
  assert.equal(proposed.activeHash,installed.installedWasm);
  stage('Installed CLI created both role links for the exact same contract and candidate.');
  const one=await sign('maintainer',proposed,'exact');
  const blocked=await cli('team','check',state,one);
  assert.equal(blocked.version,1);assert.equal(blocked.submitted,false);
  stage('One virtual passkey: simulation refused; V1 still active.');
  writeFileSync(receiptPath,JSON.stringify({fixtureDeployment:installed,blocked,
    proposal:{target:proposed.target,hash:proposed.hash,nonce:proposed.nonce},
    state:'blocked-with-one-signature',credentials:'isolated virtual passkeys'},null,2));
  const two=await sign('reviewer',proposed,'exact');
  let final;
  try { final=await cli('team','submit',state,one,two); }
  catch (error) {
    if (!error.message.includes('fee exceeds the bound')) throw error;
    const unchanged=await cli('upgrade',candidate,'--profile',profile,'--json');
    writeFileSync(receiptPath,JSON.stringify({fixtureDeployment:installed,blocked,proposal:{target:proposed.target,hash:proposed.hash,nonce:proposed.nonce},
      state:'fee-bound-refusal',transactionsSentForUpgrade:false,feeRefusal:error.message.split('\n')[0],unchanged,
      credentials:'two isolated virtual passkeys'},null,2));
    stage(error.message.split('\n')[0]);
    returnFromFeeCheck();
  }
  function returnFromFeeCheck(){throw new Error('Test completed through both approvals; no upgrade was submitted because of the fee cap.');}

  assert.equal(final.address,installed.address);
  assert.equal(final.approvedWasm,proposed.hash);
  assert.equal(final.installedWasm,proposed.hash);
  const secondProfile=join(temp,'final-profile.json');
  writeFileSync(secondProfile,JSON.stringify({network:'stellar:testnet',contract:final.address,activeSha256:final.installedWasm}));
  const recheck=await cli('upgrade',join(root,'public/wasm/base.wasm'),'--profile',secondProfile,'--json');
  assert.equal(recheck.activeSha256,final.installedWasm);
  writeFileSync(receiptPath,JSON.stringify({bootstrap:installed,blocked,
    proposal:{target:proposed.target,hash:proposed.hash,nonce:proposed.nonce},receipt:final,recheck,
    credentials:'two independently enrolled virtual passkeys in isolated Chromium contexts'},null,2));
  stage('Success: '+final.explorer);
} finally {if(browser)await browser.close();rmSync(temp,{recursive:true,force:true});}
