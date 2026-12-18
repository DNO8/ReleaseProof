import {randomBytes} from 'node:crypto';

// Persist the opaque request ID and unsigned proposal before network I/O.
// A failed or lost response never discards the previous local approval round.
export async function issueHostedRound({state,save,ledger,createRound,issue,newId=()=>randomBytes(16).toString('hex')}){
 if(!Number.isSafeInteger(ledger))throw Error('Could not verify the current Testnet ledger.');
 let next=state.reviewRoundPending;
 if(!next || ledger>=next.round.expiry){
   const previous=[...new Set([state.tickets?.id??null,...(next?[next.request.id]:[])])];
   const round=await createRound();
   if(!Number.isSafeInteger(round.expiry)||round.expiry<=ledger)throw Error('The proposed review window already expired.');
   next={request:{id:newId(),previous},round};
   state.reviewRoundPending=next;
   save();
 }
 const tickets=await issue(next.round,next.request);
 state.round=next.round;
 state.tickets=tickets;
 delete state.reviewRoundPending;
 delete state.receipt;
 save();
}
