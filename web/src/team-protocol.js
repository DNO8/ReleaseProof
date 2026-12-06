import { Address, xdr, StrKey } from "@stellar/stellar-sdk";
import { checkContract, checkHash, checkAuthorizationScope, credentialAddress, TESTNET_RPC } from "./scope.js";

export const TEAM_PROFILE = "releaseproof-team-testnet-v1";
export const STELLAR_NETWORK = "stellar:testnet";
export function parseBlob(text) {
  if (typeof text !== "string" || text.length > 18000) throw new Error("Invalid or oversized ReleaseProof data.");
  const data = JSON.parse(text);
  if (!data || data.profile !== TEAM_PROFILE || data.network !== STELLAR_NETWORK) throw new Error("This flow accepts Stellar Testnet data only.");
  return data;
}
export function round(data) {
  if (data.kind !== "signing-round" || data.network !== STELLAR_NETWORK || data.profile !== TEAM_PROFILE) throw new Error("Invalid signing round.");
  const target = checkContract(data.target);
  const hash = checkHash(data.hash);
  const mode = data.mode ?? "pinned";
  if (!["pinned","custom"].includes(mode)) throw new Error("Unknown proposal mode.");
  const activeHash = data.activeHash == null && mode === "pinned" ? null : checkHash(data.activeHash);
  if (activeHash === hash) throw new Error("The candidate is already active.");
  if (!Array.isArray(data.roles) || data.roles.length !== 2 || !Array.isArray(data.entries) || data.entries.length !== 2) throw new Error("A round needs two distinct wallets.");
  if (typeof data.nonce !== "string" || !/^(0|[1-9][0-9]{0,19})$/.test(data.nonce) || !Number.isInteger(data.expiry) || data.expiry < 1 || data.expiry > 0xffffffff ||
      !StrKey.isValidEd25519PublicKey(data.source) || !["maintainer","reviewer"].includes(data.role)) throw new Error("Invalid round identifiers.");
  const nonce = BigInt(data.nonce);
  const entries = data.entries.map(s=>xdr.SorobanAuthorizationEntry.fromXDR(s,"base64"));
  checkAuthorizationScope(entries,target,hash,nonce,data.roles);
  return {target,hash,mode,activeHash,nonce,entries,expiry:data.expiry,role:data.role,roles:data.roles,source:data.source};
}
export function roleEntry(p) {
  const index = p.role === "maintainer" ? 0 : 1;
  const signer = p.roles[index];
  return [signer,p.entries.find(entry=>credentialAddress(entry) === signer)];
}
export function guardEntry(signed, unsigned, expiry) {
  const c = signed.credentials();
  const d = unsigned.credentials();
  // Auth V2 entries are the current SDK shape; V1 remains supported.
  const addr = (a) => {
    if (a.switch().name === "sorobanCredentialsAddress") return a.address();
    if (a.switch().name === "sorobanCredentialsAddressV2") return a.addressV2();
    throw new Error("Unexpected authorization credential.");
  };
  const a = addr(c), b = addr(d);
  if (c.switch().name !== d.switch().name ||
      credentialAddress(signed) !== credentialAddress(unsigned) ||
      String(a.nonce()) !== String(b.nonce()) ||
      a.signatureExpirationLedger() !== expiry ||
      a.signature().switch().name === "scvVoid" ||
      !signed.rootInvocation().toXDR().equals(unsigned.rootInvocation().toXDR())) {
    throw new Error("The approval does not match this exact signing round.");
  }
  return signed;
}

export async function teamLedgerSequence() {
  // Only the JSON sequence is needed; not the optional full ledger header XDR,
  // whose schema can change independently of Soroban authorization entries.
  const resp=await fetch(TESTNET_RPC,{method:"POST",headers:{"content-type":"application/json"},
    body:JSON.stringify({jsonrpc:"2.0",method:"getLatestLedger",id:1}),credentials:"omit",signal:AbortSignal.timeout(12000)});
  if(!resp.ok)throw new Error("Testnet ledger check failed.");
  const body=await resp.json();
  if(body.id!==1||body.error||!Number.isSafeInteger(body.result?.sequence)||body.result.sequence<1)throw new Error("Testnet did not return a valid ledger sequence.");
  return body.result.sequence;
}

export async function directWasm(rpc, target) {
  const key = xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({
    contract: new Address(checkContract(target)).toScAddress(),
    key: xdr.ScVal.scvLedgerKeyContractInstance(),
    durability: xdr.ContractDataDurability.persistent(),
  }));
  const ledger = await rpc.getLedgerEntries(key);
  const executable = ledger.entries?.[0]?.val?.contractData().val().instance().executable();
  if (executable?.switch().name !== "contractExecutableWasm") throw new Error("Only direct-WASM contract instances are supported.");
  return rpc.getContractWasmByHash(executable.wasmHash());
}
