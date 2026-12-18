import {test} from 'node:test';
import assert from 'node:assert/strict';
import {issueHostedRound} from '../tools/review-round-journal.mjs';
const old={expiry:150,version:'previous'};
test('network failure preserves old files and restarts from the exact pending request',async()=>{
 let state={round:old,tickets:{id:'a'.repeat(32)}}, persisted;
 const save=()=>{persisted=structuredClone(state);};
 const newRound={expiry:190,version:'next'};
 let built=0, firstCall;
 await assert.rejects(issueHostedRound({state,save,ledger:120,createRound:async()=>{built++;return newRound;},newId:()=> 'b'.repeat(32),
 issue:async(...args)=>{firstCall=args;assert.equal(persisted.reviewRoundPending.request.id,'b'.repeat(32));throw Error('network lost');}}),/network lost/);
 assert.deepEqual(persisted.round,old);
 state=structuredClone(persisted);
 await issueHostedRound({state,save,ledger:130,createRound:async()=>{throw Error('must reuse exact request');},issue:async(...args)=>{
   assert.deepEqual(args,firstCall);return {id:'b'.repeat(32),links:{}};}});
 assert.equal(built,1);
 assert.equal(state.round.version,'next');
 assert.equal(persisted.tickets.id,'b'.repeat(32));
 assert.equal(persisted.reviewRoundPending,undefined);
});

test('expired in-flight round gives new request both possible predecessors',async()=>{
 const state={round:old,tickets:{id:'a'.repeat(32)},reviewRoundPending:{round:{expiry:155},request:{id:'b'.repeat(32)}}};
 await issueHostedRound({state,save:()=>{},ledger:160,createRound:async()=>({expiry:220}),newId:()=> 'c'.repeat(32),
 issue:async (round,request)=>{
   assert.equal(round.expiry,220);
   assert.deepEqual(request,{id:'c'.repeat(32),previous:['a'.repeat(32),'b'.repeat(32)]});
   return {id:request.id};
 }});
 assert.equal(state.reviewRoundPending,undefined);
});
