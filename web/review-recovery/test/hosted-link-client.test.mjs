import {test} from 'node:test';
import assert from 'node:assert/strict';
import {hostedLinkClient} from '../tools/hosted-link-client.mjs';
const origin='https://pilot.example.org';
const env={RELEASEPROOF_OPERATOR:'A'.repeat(43),VERCEL_OIDC_TOKEN:'aa.bb.cc'};
const payload={id:'a'.repeat(32),expiresAt:50000,links:{
 maintainer:origin+'/review.html#ticket='+'A'.repeat(43),
 reviewer:origin+'/review.html#ticket='+'B'.repeat(43)
}};
test('operator credentials only go to the fixed HTTPS origin, with allowlisted proposal',async()=>{
 const c=hostedLinkClient(origin,{trustedOrigin:origin,env,clock:()=>1,fetcher:async(url,options)=>{
   assert.equal(url,origin+'/api/review-ticket');assert.equal(options.redirect,'manual');
   assert.equal(options.headers['x-vercel-trusted-oidc-idp-token'],env.VERCEL_OIDC_TOKEN);
   const p=JSON.parse(options.body);
   assert.equal(p.proposal.secret,undefined);assert.equal(p.proposal.hash,'abc');
   return Response.json(payload);
 }});
 assert.deepEqual(await c.issue({hash:'abc',secret:'not-sent'}),payload);
 assert.throws(()=>hostedLinkClient('https://untrusted.example.org',{trustedOrigin:origin,env}));
 assert.throws(()=>hostedLinkClient(origin,{trustedOrigin:origin,env:{}}));
 assert.throws(()=>hostedLinkClient(origin,{env}));
 assert.throws(()=>hostedLinkClient('http://localhost',{trustedOrigin:'http://localhost',env}));
});
test('rejects redirects and off-origin or identical role links',async()=>{
 const use=fetcher=>hostedLinkClient(origin,{trustedOrigin:origin,env,clock:()=>1,fetcher});
 await assert.rejects(use(()=>Response.redirect('https://vercel.com')).issue({}),/redirect/);
 await assert.rejects(use(()=>Response.json({...payload,links:{...payload.links,reviewer:'https://untrusted.example.org/review.html#ticket='+'A'.repeat(43)}})).issue({}),/invalid review link/);
 await assert.rejects(use(()=>Response.json({...payload,links:{maintainer:payload.links.maintainer,reviewer:payload.links.maintainer}})).issue({}),/distinct/);
});
