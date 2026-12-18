import {createHash, createHmac, randomBytes, timingSafeEqual} from 'node:crypto';
import {reviewLinks, reviewOrigin} from '../tools/review-links.mjs';

const tokenPattern = /^[A-Za-z0-9_-]{43}$/;
const roleNames = ['maintainer','reviewer'];
const WINDOW = 600_000;
const digest = s => createHash('sha256').update(s,'ascii').digest('hex');
export class TicketConflictError extends Error {}
const empty = round => ({id:round.id,retired:true});
export function createTicketState({driver, origin, now=Date.now}) {
  const canonical = reviewOrigin(origin);
  if (!canonical.startsWith('https://')) throw Error('HTTPS required');
  const key = 'releaseproof/hosted-ticket-state/v1/'+digest(canonical)+'.json';
  async function replace(next, needs) {
    for(let i=0;i<5;i++){
      const current = await driver.read(key);
      if(!needs(current?.value)) return false;
      if(await driver.compareAndSet(key,current?.etag??null,next)) return true;
    }
    throw Error('Concurrent change; retry from current state.');
  }
  return {
    async issue(round, retry) {
      const links = reviewLinks(round,canonical);
      const id = retry ? retry.id : randomBytes(16).toString('hex');
      if(retry && (typeof id!=='string'||!/^[0-9a-f]{32}$/.test(id) || !tokenPattern.test(retry.operator??'') ||
           !Array.isArray(retry.previous) || retry.previous.length<1 || retry.previous.length>2 ||
           retry.previous.some(v=>v!==null && (typeof v!=='string'||!/^[0-9a-f]{32}$/.test(v)))))
        throw new TicketConflictError('Invalid issuance request.');
      const fingerprint = retry ? digest(JSON.stringify([links, retry.previous])) : undefined;
      const tokens = Object.fromEntries(roleNames.map(r=>[r,retry
        ? createHmac('sha256',retry.operator).update(JSON.stringify(['releaseproof-ticket/v2',canonical,id,r])).digest('base64url')
        : randomBytes(32).toString('base64url')]));
      const roles = Object.fromEntries(roleNames.map(r=>[r,{
        digest:digest(tokens[r]), payload:JSON.parse(decodeURIComponent(new URL(links[r]).hash.slice(1)))
      }]));
      const output = expiresAt => ({id,expiresAt,links:Object.fromEntries(roleNames.map(r=>[r,canonical+'/review.html#ticket='+tokens[r]]))});
      for(let i=0;i<5;i++){
        const current=await driver.read(key);
        const val=current?.value;
        if(retry && val?.id===id){
          if(val.fingerprint!==fingerprint || val.retired || !val.roles || now()>=val.expiresAt ||
             roleNames.some(r=>val.roles[r]?.digest!==roles[r].digest))
            throw new TicketConflictError('This issuance has already ended or changed.');
          return output(val.expiresAt);
        }
        const emptyOrExpired=!val||val.retired||(Number.isSafeInteger(val.expiresAt)&&now()>=val.expiresAt);
        if(retry && !retry.previous.includes(val?.id??null) && !(emptyOrExpired && retry.previous.includes(null)))
          throw new TicketConflictError('A different issuance is already current.');
        const expiresAt=now()+WINDOW;
        if(await driver.compareAndSet(key,current?.etag??null,{id,expiresAt,roles,fingerprint}))
          return output(expiresAt);
      }
      throw Error('Concurrent change; retry from current state.');
    },
    async lookup(token) {
      if(typeof token!=='string'||!tokenPattern.test(token))return null;
      const row=(await driver.read(key))?.value;
      if(!row?.roles||!Number.isSafeInteger(row.expiresAt)||now()>=row.expiresAt)return null;
      const hash=Buffer.from(digest(token),'hex');
      for(const role of roleNames){
        const entry=row.roles[role];
        if(!entry||!(/^[a-f0-9]{64}$/).test(entry.digest))throw Error('Invalid stored ticket.');
        if(timingSafeEqual(hash,Buffer.from(entry.digest,'hex')))
          return {payload:entry.payload,expiresAt:row.expiresAt};
      }
      return null;
    },
    async retire(id){
      if(typeof id!=='string'||!(/^[a-f0-9]{32}$/).test(id))return false;
      return replace(empty({id}),r=>r?.id===id&&!r.retired);
    }
  };
}
