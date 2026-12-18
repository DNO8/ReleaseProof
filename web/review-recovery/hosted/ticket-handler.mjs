import {TicketConflictError} from './ticket-state.mjs';
import {createHash,timingSafeEqual} from 'node:crypto';
const capability=/^[A-Za-z0-9_-]{43}$/;
const headers={'cache-control':'private, no-store','referrer-policy':'no-referrer','x-content-type-options':'nosniff'};
const json=(status,data)=>Response.json(data,{status,headers});
const missing=()=>json(404,{error:'Review link unavailable or expired.'});
async function body(req) {
  const reader=req.body?.getReader(), chunks=[];
  if(!reader)throw Error('Missing JSON.');
  let size=0;
  try {
    for(;;){const {done,value}=await reader.read();if(done)break;
      size+=value.length;if(size>20000){await reader.cancel();throw Error('Request too large.');}
      chunks.push(Buffer.from(value));
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  }finally{reader.releaseLock();}
}
export function ticketHandler({origin,operatorDigest,operatorExpiresAt,state,validate,latestLedger,now=Date.now}) {
  if((operatorExpiresAt!==undefined&&!Number.isSafeInteger(operatorExpiresAt))||!/^[a-f0-9]{64}$/.test(operatorDigest)||new URL(origin).protocol!=='https:')throw Error('Invalid pilot settings.');
  const expected=Buffer.from(operatorDigest,'hex');
  return async req=>{
    if(new URL(req.url).origin!==origin)return json(421,{error:'Use the designated pilot origin.'});
    if(req.method!=='POST')return json(405,{error:'Expected POST.'});
    const caller=req.headers.get('origin');
    if((caller&&caller!==origin)||req.headers.get('sec-fetch-site')==='cross-site')return json(403,{error:'Origin not allowed.'});
    const ticket=req.headers.get('x-releaseproof-review-ticket');
    try {
      if(ticket!==null) {
        const data=await state.lookup(ticket);
        if(!data)return missing();
        const ledger=await latestLedger();
        if(!Number.isSafeInteger(ledger))return json(503,{error:'Testnet ledger unavailable.'});
        if(ledger>=data.payload.expiry)return missing();
        return json(200,data);
      }
      if(operatorExpiresAt!==undefined&&now()>=operatorExpiresAt)return missing();
      const auth=req.headers.get('authorization')?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1];
      if(!capability.test(auth??'')||!timingSafeEqual(expected,createHash('sha256').update(auth,'ascii').digest()))return missing();
      if(!/^application\/json(?:;|$)/i.test(req.headers.get('content-type')??''))return json(400,{error:'Expected JSON.'});
      let action;try{action=await body(req);}catch{return json(400,{error:'Invalid request.'});}
      if(action?.type==='issue'){
        let proposal;
        try{proposal=await validate(action.proposal);}catch{return json(400,{error:'Invalid Testnet proposal.'});}
        const ledger=await latestLedger();
        if(!Number.isSafeInteger(ledger))return json(503,{error:'Testnet ledger unavailable.'});
        if(!Number.isSafeInteger(proposal?.expiry)||ledger>=proposal.expiry)return missing();
        const retry=action.request===undefined?undefined:{id:action.request?.id,previous:action.request?.previous,operator:auth};
        return json(200,await state.issue(proposal,retry));
      }
      if(action?.type==='retire')return (await state.retire(action.id))?json(200,{ok:true}):missing();
      return json(400,{error:'Unknown action.'});
    }catch(e){
      return e instanceof TicketConflictError
        ? json(409,{error:'An approval round was replaced or expired.'})
        :json(503,{error:'Pilot unavailable.'});
    }
  };
}
