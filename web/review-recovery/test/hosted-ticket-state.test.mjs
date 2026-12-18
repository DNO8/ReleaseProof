import test from 'node:test';
import assert from 'node:assert/strict';
import {createTicketState} from '../hosted/ticket-state.mjs';
import {privateBlobDriver} from '../hosted/blob-ticket-driver.mjs';
const origin='https://pilot.example.org';
const round={profile:'releaseproof-team-testnet-v1',network:'stellar:testnet',kind:'signing-round',roles:['a','b'],entries:['x','y'],expiry:123,hash:'test'};
const token=url=>new URL(url).hash.slice(8);
function mock(){
  let row, version=0;
  let calls=[];
  class Conflict extends Error{}
  class Missing extends Error{}
  const head=async key=>{if(!row)throw new Missing();return {pathname:key,etag:row.etag};};
  const get=async(key,opts)=> {
    calls.push(['get',opts]);
    if(!row)return null;
    const bytes=JSON.stringify(row.value);
    return {statusCode:200,blob:{etag:'download-representation-'+row.etag,size:Buffer.byteLength(bytes)},stream:new Response(bytes).body};
  };
  const put=async(key,txt,opts)=>{
    calls.push(['put',opts]);
    if(row&&(!opts.allowOverwrite||opts.ifMatch!==row.etag))throw new Conflict();
    row={etag:String(++version),value:JSON.parse(txt)};
  };
  return {driver:privateBlobDriver({get,head,put,BlobNotFoundError:Missing,BlobPreconditionFailedError:Conflict}),calls,row:()=>row};
}
test('different instances see issue, rotation and retirement; stored values contain no raw ticket',async()=>{
  const m=mock(), a=createTicketState({driver:m.driver,origin}), b=createTicketState({driver:m.driver,origin});
  const first=await a.issue(round), x=token(first.links.maintainer), y=token(first.links.reviewer);
  assert.notEqual(x,y);
  assert.equal((await b.lookup(x)).payload.role,'maintainer');
  assert.equal((await b.lookup(y)).payload.role,'reviewer');
  assert.equal((await b.lookup(y)).payload.role,'reviewer');
  assert.equal(JSON.stringify(m.row()).includes(x),false);
  assert.ok(m.calls.filter(([op])=>op==='get').every(([,v])=>v.useCache===false&&v.access==='private'));
  const second=await b.issue(round);
  assert.equal(await a.lookup(x),null);
  assert.equal(await a.retire(first.id),false);
  assert.equal(await a.retire(second.id),true);
  assert.equal(await b.lookup(token(second.links.reviewer)),null);
});
test('expiry boundary, malformed ticket and HTTPS requirement',async()=>{
  let time=100;
  const m=mock(), a=createTicketState({driver:m.driver,origin,now:()=>time});
  const first=await a.issue(round), x=token(first.links.reviewer);
  assert.equal(first.expiresAt,600100);
  time=600099; assert.ok(await a.lookup(x));
  time=600100; assert.equal(await a.lookup(x),null);
  assert.equal(await a.lookup('bad'),null);
  assert.throws(()=>createTicketState({driver:m.driver,origin:'http://localhost:4281'}));
});
test('simultaneous issue resolves to one active pair',async()=>{
 const m=mock(), a=createTicketState({driver:m.driver,origin}), b=createTicketState({driver:m.driver,origin});
 const all=await Promise.all([a.issue(round),b.issue(round)]);
 const states=await Promise.all(all.map(x=>a.lookup(token(x.links.reviewer))));
 assert.equal(states.filter(Boolean).length,1);
 assert.ok(m.calls.some(([op,o])=>op==='put'&&o.allowOverwrite&&o.ifMatch));
});
test('storage errors do not open access',async()=>{
 const a=createTicketState({driver:{read(){throw Error('offline');}},origin});
 await assert.rejects(a.lookup('a'.repeat(43)),/offline/);
});
import {createHash} from 'node:crypto';
import {ticketHandler} from '../hosted/ticket-handler.mjs';
test('protected route distinguishes operator and reviewer, checks clock and ledger',async()=>{
 const m=mock(), state=createTicketState({driver:m.driver,origin});
 const secret='x'.repeat(43), operatorDigest=createHash('sha256').update(secret).digest('hex');
 let ledger=120;
 const handle=ticketHandler({origin,operatorDigest,state,validate:x=>x,latestLedger:()=>ledger});
 const req=(url=origin,headers={},payload,method='POST')=>new Request(url+'/api/review-ticket',{method,headers,body:payload===undefined?undefined:JSON.stringify(payload)});
 assert.equal((await handle(req(origin,{},undefined,'GET'))).status,405);
 assert.equal((await handle(req('https://other.example.org'))).status,421);
 assert.equal((await handle(req(origin,{'sec-fetch-site':'cross-site'}))).status,403);
 assert.equal((await handle(req(origin,{}, {type:'issue',proposal:round}))).status,404);
 const auth={authorization:'Bearer '+secret,'content-type':'application/json'};
 const res=await handle(req(origin,auth,{type:'issue',proposal:round}));
 assert.equal(res.status,200);
 assert.equal(res.headers.get('cache-control'),'private, no-store');
 const issued=await res.json(), hd={'x-releaseproof-review-ticket':token(issued.links.reviewer)};
 assert.equal((await handle(req(origin,hd))).status,200);
 ledger=NaN; assert.equal((await handle(req(origin,hd))).status,503);
 ledger=123; assert.equal((await handle(req(origin,hd))).status,404);
});
test('temporary operator expires without revoking a previously issued role link',async()=>{
 const m=mock();let clock=100,ledger=120;
 const state=createTicketState({driver:m.driver,origin,now:()=>clock});
 const secret='x'.repeat(43), operatorDigest=createHash('sha256').update(secret).digest('hex');
 const handle=ticketHandler({origin,operatorDigest,operatorExpiresAt:200,now:()=>clock,state,validate:x=>x,latestLedger:()=>ledger});
 const operator=()=>new Request(origin+'/api/review-ticket',{method:'POST',headers:{authorization:'Bearer '+secret,'content-type':'application/json'},body:JSON.stringify({type:'issue',proposal:round})});
 const first=await handle(operator());assert.equal(first.status,200);
 const issued=await first.json();
 clock=200;
 assert.equal((await handle(operator())).status,404);
 const view=await handle(new Request(origin+'/api/review-ticket',{method:'POST',headers:{'x-releaseproof-review-ticket':token(issued.links.reviewer)}}));
 assert.equal(view.status,200);
 assert.throws(()=>ticketHandler({origin,operatorDigest,operatorExpiresAt:'200',state,validate:x=>x,latestLedger:()=>ledger}));
});

test('metadata change during the body read does not pair stale data with a new ETag',async()=>{
 const key='fixture'; let v=1;
 const driver=privateBlobDriver({
  head:async()=>({etag:'e'+v,pathname:key}),
  get:async()=>{
   const body=JSON.stringify({revision:v});
   v=2;
   return {statusCode:200,blob:{size:Buffer.byteLength(body),etag:'compressed'},stream:new Response(body).body};
  }
 });
 assert.deepEqual(await driver.read(key),{etag:'e2',value:{revision:2}});
});

test('lost issuance response recovers the same links without extending expiry or invalidating again',async()=>{
 const m=mock();let time=100;
 const state=createTicketState({driver:m.driver,origin,now:()=>time});
 const request={id:'a'.repeat(32),previous:[null],operator:'A'.repeat(43)};
 const first=await state.issue(round,request);
 time=200;
 assert.deepEqual(await state.issue(round,request),first);
 assert.equal(m.calls.filter(([op])=>op==='put').length,1);
 assert.ok(await state.lookup(token(first.links.reviewer)));
 assert.equal(JSON.stringify(m.row()).includes(token(first.links.reviewer)),false);
 await assert.rejects(state.issue({...round,hash:'different'},request),/changed/);
 await assert.rejects(state.issue(round,{previous:[null],operator:request.operator}),/Invalid issuance/);
 const pendingB={id:'b'.repeat(32),previous:[first.id],operator:request.operator};
 const b=await state.issue({...round,hash:'second'},pendingB);
 assert.equal(await state.lookup(token(first.links.maintainer)),null);
 await assert.rejects(state.issue(round,request),/different issuance/);
 assert.ok(await state.lookup(token(b.links.maintainer)));
});

test('simultaneous requests cannot both replace the same live predecessor',async()=>{
 const m=mock(), state=createTicketState({driver:m.driver,origin});
 const op='a'.repeat(43);
 const first=await state.issue(round,{id:'a'.repeat(32),operator:op,previous:[null]});
 const contenders=['b','c'].map(c=>state.issue({...round,hash:c},{id:c.repeat(32),operator:op,previous:[first.id]}));
 const settled=await Promise.allSettled(contenders);
 assert.equal(settled.filter(x=>x.status==='fulfilled').length,1);
 assert.equal(await state.lookup(token(first.links.reviewer)),null);
});

test('matching request ID cannot create fresh links after expiry',async()=>{
 const m=mock();let time=100;
 const state=createTicketState({driver:m.driver,origin,now:()=>time});
 const first={id:'a'.repeat(32),previous:[null],operator:'a'.repeat(43)};
 const ticket=await state.issue(round,first);
 time=ticket.expiresAt;
 await assert.rejects(state.issue(round,first),/ended/);
 assert.equal(await state.lookup(token(ticket.links.reviewer)),null);
 const next=await state.issue(round,{id:'b'.repeat(32),previous:[ticket.id],operator:first.operator});
 assert.notEqual(next.id,ticket.id);
});
