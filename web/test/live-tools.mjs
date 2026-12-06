import { readFile } from "node:fs/promises";
import { createHash, randomBytes } from "node:crypto";
import { Address, Contract, Keypair, Networks, Operation, TransactionBuilder, scValToNative, xdr } from "@stellar/stellar-sdk";
import { Api, Server, assembleTransaction } from "@stellar/stellar-sdk/rpc";
import { TESTNET_RPC } from "../src/scope.js";

export async function deployLivePublicTestnet({ secret, basePath, candidatePath, maintainer, reviewer }) {
  const payer = Keypair.fromSecret(secret);
  const rpc = new Server(TESTNET_RPC);
  if ((await rpc.getNetwork()).passphrase !== Networks.TESTNET) throw new Error("Not Testnet.");
  const files = [await readFile(basePath), await readFile(candidatePath)];
  const hashes = files.map(v=>createHash("sha256").update(v).digest("hex"));
  const delay = ms => new Promise(r=>setTimeout(r,ms));
  async function submit(op) {
    const acc=await rpc.getAccount(payer.publicKey());
    const tx = new TransactionBuilder(acc,{networkPassphrase:Networks.TESTNET,fee:"100"})
      .addOperation(op).setTimeout(90).build();
    const sim = await rpc.simulateTransaction(tx,undefined,"enforce",true);
    if (!Api.isSimulationSuccess(sim) || Api.isSimulationRestore(sim) || !sim.result)
      throw Error("Testnet setup simulation failed: " + (sim.error ?? "unavailable"));
    const prepared = assembleTransaction(tx,sim).build();
    prepared.sign(payer);
    const hash = prepared.hash().toString("hex");
    let response;
    try { response=await rpc.sendTransaction(prepared); } catch {}
    if (response && !["PENDING","DUPLICATE"].includes(response.status)) throw Error("Testnet setup rejected: "+response.status+" "+hash);
    for (let n=0;n<20;n++) {
      const confirmed = await rpc.getTransaction(hash);
      if (confirmed.status===Api.GetTransactionStatus.SUCCESS) return {confirmed,hash,retval:sim.result.retval};
      if (confirmed.status===Api.GetTransactionStatus.FAILED) throw Error("Testnet setup failed: "+hash);
      await delay(1600);
    }
    throw Error("Testnet setup unconfirmed; check "+hash+" before trying again.");
  }
  for (const [i,wasm] of files.entries()) {
    try {
      const bound=await rpc.getContractWasmByHash(Buffer.from(hashes[i],"hex"));
      if (createHash("sha256").update(bound).digest("hex")!==hashes[i]) throw Error("Hash mismatch");
    } catch { await submit(Operation.uploadContractWasm({wasm})); }
  }
  const policy=xdr.ScVal.scvVec([
    xdr.ScVal.scvSymbol("Public"),
    xdr.ScVal.scvMap(Object.entries({maintainer,reviewer}).map(([key,value])=>new xdr.ScMapEntry({
      key:xdr.ScVal.scvSymbol(key),val:xdr.ScVal.scvAddress(new Address(value).toScAddress()),
    }))),
  ]);
  const result=await submit(Operation.createCustomContract({
    address:new Address(payer.publicKey()),wasmHash:Buffer.from(hashes[0],"hex"),salt:randomBytes(32),constructorArgs:[policy],
  }));
  const id=scValToNative(result.retval);
  const before = await readLiveState(payer.publicKey(), id);
  if (before.nonce !== "0" || before.version!==1 || before.wasmHash!==hashes[0]) throw Error("Unexpected initial state.");
  return {id,baseHash:hashes[0],candidateHash:hashes[1],setupTx:result.hash,before};
}
export async function readLiveState(payer, id) {
  const rpc=new Server(TESTNET_RPC);
  async function sim(name) {
    const account=await rpc.getAccount(payer);
    const tx=new TransactionBuilder(account,{networkPassphrase:Networks.TESTNET,fee:"100"}).addOperation(new Contract(id).call(name)).setTimeout(30).build();
    const result=await rpc.simulateTransaction(tx,undefined,"enforce",true);
    if(!Api.isSimulationSuccess(result)||Api.isSimulationRestore(result)||!result.result) throw Error("Live state unavailable.");
    return scValToNative(result.result.retval);
  }
  const code=await rpc.getContractWasmByContractId(id);
  return {nonce:String(await sim("nonce")),version:await sim("version"),wasmHash:createHash("sha256").update(code).digest("hex")};
}
