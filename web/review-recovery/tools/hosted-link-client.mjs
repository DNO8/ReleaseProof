import {reviewOrigin} from './review-links.mjs';
const token=/^[A-Za-z0-9_-]{43}$/;
const link=/^#ticket=[A-Za-z0-9_-]{43}$/;
const id=/^[a-f0-9]{32}$/;
export function hostedLinkClient(origin,{trustedOrigin,env=process.env,fetcher=fetch,clock=Date.now}={}) {
  // Pass trustedOrigin from deployment configuration, never from a link or CLI argument.
  const base=reviewOrigin(origin);
  if(!trustedOrigin || !base.startsWith('https://') || base!==reviewOrigin(trustedOrigin))throw Error('Use the designated ReleaseProof private pilot.');
  const capability=env.RELEASEPROOF_OPERATOR;
  const oidc=env.VERCEL_OIDC_TOKEN;
  if(!token.test(capability??'')||typeof oidc!=='string'||oidc.length>8192||
       !/^[\w-]+\.[\w-]+\.[\w-]+$/.test(oidc))
    throw Error('A protected pilot session is required. No links or transactions sent.');
  async function request(message) {
    let response;
    try{
      response=await fetcher(base+'/api/review-ticket',{
        method:'POST',redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(15000),
        headers:{authorization:'Bearer '+capability,'content-type':'application/json',
          'x-vercel-trusted-oidc-idp-token':oidc},
        body:JSON.stringify(message)
      });
    }catch{throw Error('Private pilot did not respond. Check access before requesting new links.');}
    if(response.status>=300&&response.status<400||[401,403].includes(response.status))
      throw Error('Vercel did not accept this pilot session. No redirect followed.');
    return response;
  }
  return {
    async issue(proposal,requestId){
      const {profile,network,kind,action,target,hash,mode,activeHash,nonce,roles,walletReceipts,source,entries,expiry}=proposal;
      const envelope={profile,network,kind,action,target,hash,mode,activeHash,nonce,roles,
        walletReceipts:walletReceipts&&{maintainer:walletReceipts.maintainer,reviewer:walletReceipts.reviewer},source,entries,expiry};
      const response=await request({type:'issue',proposal:envelope,request:requestId});
      if(response.status===409)throw Error('Another review round is current or this round expired. No transaction was sent.');
      if(!response.ok)throw Error('The private pilot could not issue this Testnet round. HTTP '+response.status+'. The request is saved for retry.');
      let data;
      try{data=await response.json();}catch{throw Error('The private pilot returned an unexpected response.');}
      const t=clock();
      if(typeof data?.id!=='string'||!id.test(data.id)||(requestId&&data.id!==requestId.id)||!Number.isSafeInteger(data.expiresAt)||data.expiresAt<=t||
         data.expiresAt>t+630000)throw Error('The private pilot returned invalid review-link metadata.');
      const result={};
      for(const role of ['maintainer','reviewer']){
        let u;try{u=new URL(data.links?.[role]);}catch{throw Error('Missing review link.');}
        if(u.origin!==base||u.pathname!=='/review.html'||u.search||u.username||u.password||!link.test(u.hash))
          throw Error('The private pilot returned an invalid review link.');
        result[role]=u.href;
      }
      if(result.maintainer===result.reviewer)throw Error('Role links must be distinct.');
      return {id:data.id,expiresAt:data.expiresAt,links:result};
    },
    async retire(roundId){
      if(!id.test(roundId??''))throw Error('Invalid pilot round.');
      const response=await request({type:'retire',id:roundId});
      return response.ok;
    }
  };
}
