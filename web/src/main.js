import "./style.css";
import { createHosted, showEvidence, CANDIDATE } from "./hosted.js";
import { PasskeyKit, PasskeySigner } from "passkey-kit";
import { IndexedDBStorage } from "passkey-kit/storage";
import { Contract, Networks, StrKey, Transaction, TransactionBuilder, scValToNative, xdr } from "@stellar/stellar-sdk";
import { Api } from "@stellar/stellar-sdk/rpc";
import { TESTNET_RPC, WALLET_WASM, checkAuthorizationScope, checkContract, checkHash, credentialAddress, upgradeParams } from "./scope.js";

const $ = id => document.getElementById(id);
const roles = {maintainer: "Mantenedor", reviewer: "Revisor"};
const newKit = () => new PasskeyKit({
  rpcUrl: TESTNET_RPC, networkPassphrase: Networks.TESTNET, walletWasmHash: WALLET_WASM,
  rpId: location.hostname, allowedOrigins: [location.origin], requireUserVerification: true,
  storage: new IndexedDBStorage(),
});
const wallets = Object.fromEntries(Object.keys(roles).map(role => [role, {kit: newKit()}]));
let proposal = null;
let busy = false;
const rpc = wallets.maintainer.kit.rpc;
const hosted = import.meta.env.VITE_RELEASEPROOF_HOSTED === "1" ? createHosted(rpc) : null;
let funded = !hosted;
let upgraded = false;
if (hosted) {
  showEvidence();
  $("hosted-fund").hidden = false;
  $("technical-inputs").hidden = true;
  $("roles-help").textContent = "Cada rol tendrá una billetera distinta. La demo crea el contrato con ambas.";
  $("hash").value = CANDIDATE;
  action("fund", async () => {
    status("Solicitando XLM de prueba a Friendbot…");
    $("check-funds").hidden = false;
    await hosted.fund();
    funded = true;
    status("Cuenta financiada. Crea las dos passkeys para continuar.");
  });
  action("check-funds", async () => {
    await hosted.account();
    funded = true;
    status("Cuenta financiada. Crea las dos passkeys para continuar.");
  });
}
function status(message, error = false) {
  $("status").textContent = message;
  $("status").dataset.error = String(error);
}
function reset() {
  proposal = null;
  $("summary").hidden = true;
  $("statement").textContent = "";
  $("tx").replaceChildren();
  render();
}
function count() { return proposal?.signed.size ?? 0; }
function render() {
  $("prepare").disabled = busy || upgraded || !funded || !Object.values(wallets).every(wallet => wallet.address);
  for (const role of Object.keys(roles)) {
    $(role).disabled = busy || !funded || Boolean(wallets[role].address);
    $("approve-" + role).disabled = busy || !proposal || proposal.signed.has(wallets[role].address);
  }
  $("target").disabled = $("hash").disabled = busy;
  if (hosted) $("fund").disabled = $("check-funds").disabled = busy || funded;
  $("count").textContent = count() + " de 2 aprobaciones.";
  $("verify-incomplete").disabled = busy || count() !== 1;
  $("submit").disabled = busy || count() !== 2;
}
function action(id, fn) {
  $(id).addEventListener("click", async () => {
    if (busy) return;
    busy = true; status("Procesando…"); render();
    try { await fn(); } catch(error) { status(error instanceof Error ? error.message : "No se pudo completar.", true); }
    finally { busy = false; render(); }
  });
}
async function submitRequest(path, message) {
  if (hosted) {
    if (path === "wallet") return hosted.wallet(message.xdr);
    if (path === "upgrade") return hosted.upgrade(message,makeTx);
    throw new Error("Operación no soportada en la demo.");
  }
  const response = await fetch("/api/" + path, {
    method:"POST", headers:{"content-type":"application/json"}, cache:"no-store", body:JSON.stringify(message),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || !body) throw new Error(body?.error || "Relayer local no disponible. Configura la demo Testnet.");
  return body;
}
async function source() {
  if (hosted) return hosted.account();
  const response = await fetch("/api/config", {cache:"no-store"});
  const data = await response.json().catch(() => null);
  if (!response.ok || !StrKey.isValidEd25519PublicKey(data?.source ?? "")) throw new Error("Falta configurar el relayer local de Testnet.");
  return rpc.getAccount(data.source);
}
function success(sim, message) {
  if (!Api.isSimulationSuccess(sim) || Api.isSimulationRestore(sim) || !sim.result) throw new Error(message);
  return sim.result;
}
function operation(target, name, args = []) { return new Contract(target).call(name, ...args); }
async function read(target, fn, args, account) {
  const tx = new TransactionBuilder(account, {networkPassphrase: Networks.TESTNET, fee:"100"})
    .addOperation(operation(target,fn,args)).setTimeout(60).build();
  const result = success(await rpc.simulateTransaction(tx), "No se puede leer el contrato de ReleaseProof. Revisa Testnet y el ABI.");
  return scValToNative(result.retval);
}
function makeTx(account, target, hash, nonce) {
  const op = operation(target,"upgrade_public",upgradeParams(hash,nonce));
  return new TransactionBuilder(account,{networkPassphrase: Networks.TESTNET,fee:"100"})
    .addOperation(xdr.Operation.fromXDR(op.toXDR()))
    .setTimeout(60).build();
}
function withAuth(tx, entries) {
  // Reconstruct a direct invoke from the XDR rather than treating a simulated
  // result as a trusted invocation supplied by the RPC.
  const env = tx.toEnvelope();
  env.v1().tx().operations()[0].body().invokeHostFunctionOp().auth(entries);
  return new Transaction(env, Networks.TESTNET);
}
for (const role of Object.keys(roles)) {
  const roleStorageKey = "releaseproof.testnet.v1." + role;
  const savedCredential = hosted ? null : sessionStorage.getItem(roleStorageKey);
  if (savedCredential) $(role).textContent = "Reconectar con passkey";
  action(role, async () => {
    const wallet = wallets[role];
    if (!window.isSecureContext) throw new Error("Las passkeys requieren HTTPS o localhost.");
    await source(); // fail cleanly before prompting when the relayer is off
    if (savedCredential) {
      status("Confirma la passkey de " + roles[role] + ".");
      const connected = await wallet.kit.connectWallet({keyId:savedCredential});
      const other = wallets[role === "maintainer" ? "reviewer" : "maintainer"];
      if (other.address === connected.contractId || other.keyId === connected.keyIdBase64) throw new Error("La credencial ya está conectada al otro rol.");
      wallet.address = connected.contractId;
      wallet.keyId = connected.keyIdBase64;
      $(role + "-state").textContent = wallet.address;
      $(role).textContent = "Billetera conectada";
      status("Billetera de " + roles[role] + " conectada.");
      return;
    }
    status("Creando una passkey de prueba para " + roles[role] + "…");
    const label = roles[role] + " · " + crypto.randomUUID().slice(0,8);
    const {kit} = wallet;
    const created = await kit.createWallet("ReleaseProof Testnet",label,{authenticatorSelection:{residentKey:"required",userVerification:"required"}});
    const other = wallets[role === "maintainer" ? "reviewer" : "maintainer"];
    if (other.address === created.contractId || other.keyId === created.keyIdBase64) throw new Error("Usa una credencial distinta para cada rol.");
    status("Esperando la confirmación de la billetera en Testnet…");
    const receipt = await submitRequest("wallet",{xdr:created.signedTx});
    await kit.confirmWalletCreation(created, receipt.hash);
    const connected = await kit.connectWallet({keyId:created.keyId});
    if (connected.contractId !== created.contractId) throw new Error("La billetera conectada no coincide con la creada.");
    wallet.address = connected.contractId;
    wallet.keyId = connected.keyIdBase64;
    if (!hosted) sessionStorage.setItem(roleStorageKey,wallet.keyId);
    $(role + "-state").textContent = wallet.address;
    $(role).textContent = "Billetera conectada";
    status("Billetera de " + roles[role] + " confirmada. Es una cuenta de prueba.");
  });
  action("approve-" + role, async () => {
    const wallet = wallets[role];
    if (!proposal || !wallet.address) throw new Error("Primero revisa la propuesta.");
    const {target,hash,nonce} = proposal;
    const expected = Object.values(wallets).map(x => x.address);
    checkAuthorizationScope(proposal.entries,target,hash,nonce,expected);
    const entry = proposal.entries.find(x => credentialAddress(x) === wallet.address);
    const fresh = xdr.SorobanAuthorizationEntry.fromXDR(entry.toXDR());
    status("Confirma solo este contrato y este hash con la passkey de " + roles[role] + ".");
    const signed = await wallet.kit.signAuthEntry(fresh,new PasskeySigner(wallet.keyId),{expiration:proposal.expiry});
    if (credentialAddress(signed) !== wallet.address) throw new Error("Se obtuvo otra billetera; no se anexó la firma.");
    proposal.signed.set(wallet.address,signed);
    status("Aprobación de " + roles[role] + " capturada. Todavía no se ha actualizado el contrato.");
  });
}
for (const id of ["target","hash"]) $(id).addEventListener("input",reset);
action("prepare",async () => {
  reset();
  if (hosted && !$("target").value) {
    status("Creando tu contrato ReleaseProof de prueba en Testnet…");
    $("target").value=await hosted.setup(wallets.maintainer.address,wallets.reviewer.address);
  }
  const target = checkContract($("target").value.trim());
  const hash = checkHash($("hash").value.trim());
  const account = await source();
  // Build every preliminary simulation from an unchanged account snapshot.
  const nonce = await read(target,"nonce",[],await rpc.getAccount(account.accountId()));
  if (typeof nonce !== "bigint") throw new Error("El nonce de ReleaseProof no tiene el tipo esperado.");
  const statement = await read(target,"statement",upgradeParams(hash,nonce),await rpc.getAccount(account.accountId()));
  if (!(statement instanceof Uint8Array) || statement.length !== 32) throw new Error("El contrato no entregó el digest esperado.");
  const unsigned = makeTx(account,target,hash,nonce);
  const simulation = await rpc.simulateTransaction(unsigned,undefined,"record",true);
  const {auth} = success(simulation,"La simulación preliminar no confirmó la propuesta.");
  const expected = Object.values(wallets).map(x => x.address);
  checkAuthorizationScope(auth,target,hash,nonce,expected);
  // The successful RPC simulation already carries the ledger sequence. Use it
  // directly; parsing unrelated full ledger-header XDR from a new protocol is
  // not needed to set Soroban authorization expiry.
  const seq = Number(simulation.latestLedger);
  if (!Number.isSafeInteger(seq) || seq < 1 || seq > 0xffffffff - 50)
    throw new Error("El RPC no devolvió una altura válida para la vigencia de la autorización.");
  proposal = {target,hash,nonce,entries:auth,signed:new Map(),expiry:seq+50};
  $("target-display").textContent = target;
  $("hash-display").textContent = hash;
  $("nonce-display").textContent = String(nonce);
  $("statement").textContent = "Digest de la propuesta: " + Array.from(statement,x => x.toString(16).padStart(2,"0")).join("");
  $("summary").hidden = false;
  status("Propuesta revisable. Las firmas tienen una vigencia corta; si expiran, prepara otra vez.");
});
async function simulateWithApprovals() {
  const {target,hash,nonce,signed} = proposal;
  const account = await source();
  const tx = withAuth(makeTx(account,target,hash,nonce),[...signed.values()]);
  return rpc.simulateTransaction(tx,undefined,"enforce",true);
}
action("verify-incomplete",async () => {
  if (count() !== 1) throw new Error("La prueba exige exactamente una firma.");
  const sim = await simulateWithApprovals();
  if (!Api.isSimulationError(sim)) throw new Error("La simulación no rechazó la autorización; no se enviará la actualización.");
  const authRejected = /auth|authoriz/i.test(sim.error);
  status(authRejected ? "Testnet rechazó por autorización la simulación con una aprobación." :
    "Testnet no pudo simular la ejecución. El motivo devuelto no permite atribuirlo a la firma faltante.");
  const {target,nonce} = proposal;
  const current = await read(target,"nonce",[],await source());
  $("tx").textContent = current === nonce ? "El nonce de la red sigue igual. Esta prueba es una simulación, no una transacción." : "La versión cambió por otra operación; vuelve a preparar la propuesta.";
});
action("submit",async () => {
  if (count() !== 2) throw new Error("La ejecución exige dos firmas.");
  const {target,hash,nonce,signed,entries} = proposal;
  checkAuthorizationScope(entries,target,hash,nonce,Object.values(wallets).map(x=>x.address));
  const result = await simulateWithApprovals();
  success(result,"Las dos aprobaciones no pasaron la validación de Testnet. No se envió ninguna transacción.");
  const receipt = await submitRequest("upgrade",{target,hash,nonce:String(nonce),auth:[...signed.values()].map(x => x.toXDR("base64"))});
  if (!/^[a-f0-9]{64}$/i.test(receipt.hash ?? "")) throw new Error("El relayer no devolvió una confirmación verificable.");
  const tx = await rpc.getTransaction(receipt.hash);
  if (tx.status !== Api.GetTransactionStatus.SUCCESS) throw new Error("El RPC no confirmó el éxito en Testnet.");
  const wasNonce = nonce;
  const isNonce = await read(target,"nonce",[],await source());
  if (hosted) {
    upgraded = true;
    $("pending-link").hidden = true;
  }
  reset();
  const anchor = document.createElement("a");
  anchor.href = "https://stellar.expert/explorer/testnet/tx/" + receipt.hash;
  anchor.target = "_blank"; anchor.rel = "noopener noreferrer";
  anchor.textContent = "Ver transacción confirmada en Testnet";
  $("tx").append(anchor);
  const installed = hosted ? Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",await rpc.getContractWasmByContractId(target))),x=>x.toString(16).padStart(2,"0")).join("") : hash;
  status(isNonce === wasNonce + 1n && installed === hash
    ? (hosted ? "Actualización confirmada: Soroban instaló exactamente el WASM aprobado." : "Testnet confirmó la transacción y avanzó el nonce.")
    : "La transacción existe. El estado actual requiere revisión.");
});
if (import.meta.env.VITE_RELEASEPROOF_TESTNET_CONTRACT) $("target").value = import.meta.env.VITE_RELEASEPROOF_TESTNET_CONTRACT;
if (import.meta.env.VITE_RELEASEPROOF_TARGET_WASM) $("hash").value = import.meta.env.VITE_RELEASEPROOF_TARGET_WASM;
render();
