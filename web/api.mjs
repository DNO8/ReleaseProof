import { Networks, Keypair, Contract, TransactionBuilder, Operation, xdr } from "@stellar/stellar-sdk";
import { Server, Api, assembleTransaction } from "@stellar/stellar-sdk/rpc";
import { TESTNET_RPC, WALLET_WASM, upgradeParams, checkAuthorizationScope, checkContract, checkHash } from "./src/scope.js";

const env = process.env;
const rpc = new Server(TESTNET_RPC);
const noStore = {"content-type":"application/json; charset=utf-8","cache-control":"no-store","x-content-type-options":"nosniff"};
const bodyLimit = 60000;
const respond = (res, code, data) => {res.writeHead(code,noStore);res.end(JSON.stringify(data));};
const delay = ms => new Promise(done=>setTimeout(done,ms));
let queued = false;
let walletAttempts = 0;
async function body(req) {
  const chunks = []; let len = 0;
  for await (const chunk of req) {
    len += chunk.length;
    if (len > bodyLimit) throw new Error("Solicitud demasiado grande.");
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}
function fromWalletCarrier(value) {
  const carrier = TransactionBuilder.fromXDR(value,Networks.TESTNET);
  if (carrier.operations.length !== 1 || carrier.operations[0].type !== "invokeHostFunction") throw new Error("Se necesita un alta de billetera.");
  const op = carrier.operations[0];
  if (op.func.switch().name !== "hostFunctionTypeCreateContractV2" ||
      op.func.createContractV2().executable().switch().name !== "contractExecutableWasm" ||
      op.func.createContractV2().executable().wasmHash().toString("hex") !== WALLET_WASM ||
      op.auth.length !== 1 ||
      op.auth[0].rootInvocation().function().switch().name !== "sorobanAuthorizedFunctionTypeCreateContractV2HostFn" ||
      !op.auth[0].rootInvocation().function().createContractV2HostFn().toXDR().equals(op.func.createContractV2().toXDR()) ||
      op.auth[0].rootInvocation().subInvocations().length !== 0) throw new Error("Alta fuera del alcance de la billetera de prueba.");
  return Operation.invokeHostFunction({func:op.func,auth:op.auth});
}
async function send(payer, op) {
  if ((await rpc.getNetwork()).passphrase !== Networks.TESTNET) throw new Error("No se permiten redes que no sean Stellar Testnet.");
  const account = await rpc.getAccount(payer.publicKey());
  const tx = new TransactionBuilder(account,{networkPassphrase:Networks.TESTNET,fee:"100"}).addOperation(op).setTimeout(60).build();
  const sim = await rpc.simulateTransaction(tx,undefined,"enforce",true);
  if (!Api.isSimulationSuccess(sim) || Api.isSimulationRestore(sim) || !sim.result) throw new Error("El RPC rechazó la simulación; no se envió la transacción.");
  const assembled = assembleTransaction(tx,sim).build();
  // Validate the budget of the disposable relayer and never queue multiple writes.
  const creating = op.body().invokeHostFunctionOp().hostFunction().switch().name === "hostFunctionTypeCreateContractV2";
  if (BigInt(assembled.fee) > (creating ? 50_000_000n : 5_000_000n))
    throw new Error("La comisión supera el límite de la demo de Testnet: " + assembled.fee + " stroops.");
  assembled.sign(payer);
  const hash = assembled.hash().toString("hex");
  try {
    const result = await rpc.sendTransaction(assembled);
    if (!["PENDING","DUPLICATE"].includes(result.status) || result.hash !== hash) throw new Error("Stellar no aceptó el envío.");
  } catch {
    // A timeout may have happened after the write. Never resubmit here.
  }
  for(let attempt=0;attempt<16;attempt++) {
    const result = await rpc.getTransaction(hash).catch(()=>null);
    if (result?.status === Api.GetTransactionStatus.SUCCESS) return {hash,ledger:result.ledger};
    if (result?.status === Api.GetTransactionStatus.FAILED) throw new Error("La transacción falló en Testnet: " + hash);
    await delay(1800);
  }
  throw new Error("No se pudo confirmar la transacción. Consulta el hash antes de reintentar: " + hash);
}
export async function api(req,res,next) {
  const route = req.url?.split("?")[0];
  if (!route?.startsWith("/api/")) return next?.();
  // Explicitly local-only. Never deploy or reverse-proxy this sponsor publicly.
  const ip = req.socket.remoteAddress;
  const origin = `http://${req.headers.host}`;
  if (!["127.0.0.1","::ffff:127.0.0.1","::1"].includes(ip) ||
      !/^(127\.0\.0\.1|localhost):\d+$/.test(req.headers.host ?? "") ||
      (req.headers.origin && req.headers.origin !== origin)) return respond(res,403,{error:"La demo solo acepta el navegador local."});
  if (!env.RELEASEPROOF_TESTNET_RELAYER_SECRET) return respond(res,503,{error:"Relayer local de Testnet no configurado."});
  let payer;
  try { payer = Keypair.fromSecret(env.RELEASEPROOF_TESTNET_RELAYER_SECRET); } catch { return respond(res,503,{error:"Relayer local de Testnet inválido."}); }
  if (req.method === "GET" && route === "/api/config") return respond(res,200,{source:payer.publicKey()});
  if (req.method !== "POST" || req.headers.origin !== origin || !req.headers["content-type"]?.startsWith("application/json")) return respond(res,403,{error:"Petición no autorizada."});
  if (queued) return respond(res,409,{error:"Hay otra transacción pendiente de confirmación."});
  queued=true;
  try {
    const input = await body(req);
    if (route === "/api/wallet") {
      if (walletAttempts >= 4) throw new Error("Se alcanzó el límite local de intentos de alta de billetera.");
      const op = fromWalletCarrier(input.xdr);
      walletAttempts++;
      return respond(res,200,await send(payer,op));
    }
    if (route === "/api/upgrade") {
      const target = checkContract(input.target);
      const hash = checkHash(input.hash);
      if (target !== env.RELEASEPROOF_TESTNET_CONTRACT || hash !== env.RELEASEPROOF_TESTNET_TARGET_WASM) {
        throw new Error("El contrato y código candidato deben estar habilitados explícitamente en el relayer.");
      }
      if (!/^\d{1,20}$/.test(input.nonce ?? "") || !Array.isArray(input.auth) || input.auth.length !== 2)
        throw new Error("La propuesta debe tener dos aprobaciones y versión válida.");
      const nonce = BigInt(input.nonce);
      const entries = input.auth.map(v=>xdr.SorobanAuthorizationEntry.fromXDR(v,"base64"));
      checkAuthorizationScope(entries,target,hash,nonce,[
        env.RELEASEPROOF_TESTNET_MAINTAINER,env.RELEASEPROOF_TESTNET_REVIEWER,
      ]);
      const raw = new Contract(target).call("upgrade_public",...upgradeParams(hash,nonce));
      const call = raw.body().invokeHostFunctionOp().hostFunction();
      return respond(res,200,await send(payer,Operation.invokeHostFunction({func:call,auth:entries})));
    }
    return respond(res,404,{error:"Ruta desconocida."});
  } catch(e) {
    const message = e instanceof Error && /^(?:El |La |Las |No |Se |Stellar |Relayer |Alta |Solicitud |Petición )/.test(e.message)
      ? e.message : "No se pudo procesar la solicitud de Testnet.";
    return respond(res,400,{error:message});
  } finally { queued=false; }
}
