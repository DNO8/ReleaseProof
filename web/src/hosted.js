import { setCopy } from "./i18n.js";
import { Address, Keypair, Networks, Operation, TransactionBuilder, scValToNative, xdr } from "@stellar/stellar-sdk";
import { Api, assembleTransaction } from "@stellar/stellar-sdk/rpc";
import { Buffer } from "buffer";
import { WALLET_WASM, TESTNET_RPC, checkAuthorizationScope } from "./scope.js";
import evidence from "../evidence/testnet-public.json";
import demo from "../evidence/vercel-testnet.json";
import privateEvidence from "../../evidence/private-soroban-vm.json";

export const BASE = evidence.baseHash;
export const CANDIDATE = evidence.candidateHash;
const $ = id => document.getElementById(id);
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

export function showEvidence() {
  $("release-workspace").hidden = false;
  $("previous-receipt").href = "https://stellar.expert/explorer/testnet/tx/" + demo.twoApprovals.transaction;
  $("previous-contract").href = "https://stellar.expert/explorer/testnet/contract/" + demo.twoApprovals.contract;
  $("build-digest").textContent = CANDIDATE;
  $("preview-digest").textContent = CANDIDATE;
  $("preview-contract").textContent = demo.twoApprovals.contract;
  $("workspace-tx").href = $("previous-receipt").href;
  const stages = [...document.querySelectorAll("[data-release-stage]")];
  const panels = [...document.querySelectorAll("[data-release-panel]")];
  let activeStage = 0;
  let timer;
  function showStage(index) {
    activeStage = index;
    const active = stages[index].dataset.releaseStage;
    stages.forEach((stage, i) => stage.setAttribute("aria-pressed", String(i === index)));
    for (const panel of panels) panel.hidden = panel.dataset.releasePanel !== active;
    $("workspace-tx").hidden = active !== "verified";
  }
  function stopPlayback() {
    clearTimeout(timer);
    timer = undefined;
    $("play-release-label").hidden = false;
    $("pause-release-label").hidden = true;
  }
  function queueNext() {
    timer = setTimeout(() => {
      showStage(activeStage + 1);
      if (activeStage === stages.length - 1) stopPlayback();
      else queueNext();
    }, 3500);
  }
  stages.forEach((button, index) => button.addEventListener("click", () => {
    stopPlayback();
    showStage(index);
  }));
  $("play-release").addEventListener("click", () => {
    if (timer !== undefined) return stopPlayback();
    if (activeStage === stages.length - 1) showStage(0);
    $("play-release-label").hidden = true;
    $("pause-release-label").hidden = false;
    queueNext();
  });
  setCopy($("private-result"), "Soroban local verificó una prueba ZK de {bytes} bytes y actualizó el contrato de v1 a v2. Rechazó cambiar el WASM y reutilizar la prueba. Este recorrido todavía no está disponible en Testnet.", {bytes:privateEvidence.proof_bytes});
}

export function createHosted(rpc) {
  let payer;
  let pendingHash;
  let approved;
  function showAddress() {
    payer ??= Keypair.random();
    const address = payer.publicKey();
    $("payer-address").textContent = address;
    $("fund-manual").href = "https://friendbot.stellar.org/?addr=" + address;
    return address;
  }
  async function checkNetwork() {
    if (TESTNET_RPC !== "https://soroban-testnet.stellar.org" || (await rpc.getNetwork()).passphrase !== Networks.TESTNET) {
      throw new Error("No se puede verificar Stellar Testnet. No se firmó nada.");
    }
  }
  async function account() {
    if (!payer) throw new Error("Primero inicia una prueba en Testnet.");
    return rpc.getAccount(payer.publicKey()).catch(() => {throw new Error("La cuenta temporal todavía no está financiada. Usa el faucet y vuelve a comprobar.");});
  }
  async function fund() {
    await checkNetwork();
    const address = showAddress();
    try { await account(); return; } catch {}
    try {
      await fetch("https://friendbot.stellar.org/?addr=" + address, {
        signal: AbortSignal.timeout(18000), credentials: "omit", referrerPolicy: "no-referrer",
      });
    } catch {}
    for (let i = 0; i < 4; i++) {
      try { await account(); return; } catch {}
      await pause(1200);
    }
    throw new Error("El faucet aún no financia la cuenta. Abre el enlace al faucet y pulsa «Comprobar saldo».");
  }
  async function send(operation, maxFee = 50_000_000n, authorizeSourceDeployment = false) {
    await checkNetwork();
    if (pendingHash) {
      const prior = await rpc.getTransaction(pendingHash).catch(() => null);
      if (![Api.GetTransactionStatus.SUCCESS, Api.GetTransactionStatus.FAILED].includes(prior?.status))
        throw new Error("La transacción anterior sigue pendiente. Revisa su hash: " + pendingHash);
      const prevHash = pendingHash;
      pendingHash = undefined;
      throw new Error("La transacción anterior ya tiene resultado. Revisa primero: " + prevHash);
    }
    const tx = new TransactionBuilder(await account(),{networkPassphrase:Networks.TESTNET,fee:"100"})
      .addOperation(operation).setTimeout(90).build();
    const sim = await rpc.simulateTransaction(tx,undefined,authorizeSourceDeployment ? "record" : "enforce",true);
    if (!Api.isSimulationSuccess(sim) || Api.isSimulationRestore(sim) || !sim.result) throw new Error("Testnet rechazó la simulación. No se envió la transacción.");
    if (authorizeSourceDeployment) {
      const fn = operation.body().invokeHostFunctionOp().hostFunction();
      const [entry] = sim.result.auth;
      const root = entry?.rootInvocation();
      if (sim.result.auth.length !== 1 || entry.credentials().switch().name !== "sorobanCredentialsSourceAccount" ||
          root.subInvocations().length ||
          fn.switch().name !== "hostFunctionTypeCreateContractV2" ||
          root.function().switch().name !== "sorobanAuthorizedFunctionTypeCreateContractV2HostFn" ||
          !root.function().createContractV2HostFn().toXDR().equals(fn.createContractV2().toXDR())) {
        throw new Error("Testnet devolvió una autorización de creación inesperada.");
      }
    }
    const assembled = assembleTransaction(tx,sim).build();
    if (BigInt(assembled.fee) > maxFee) throw new Error("La comisión supera el límite de la demo.");
    assembled.sign(payer);
    const hash = assembled.hash().toString("hex");
    pendingHash = hash;
    $("pending-link").href = "https://stellar.expert/explorer/testnet/tx/" + hash;
    $("pending-link").hidden = false;
    const submitted = await rpc.sendTransaction(assembled).catch(() => null);
    if (submitted?.status === "ERROR") {
      pendingHash = undefined;
      throw new Error("Testnet rechazó el envío. Revisa el enlace de la transacción.");
    }
    for (let i = 0; i < 20; i++) {
      const result = await rpc.getTransaction(hash).catch(() => null);
      if (result?.status === Api.GetTransactionStatus.SUCCESS) { pendingHash = undefined; return {hash,retval:sim.result.retval}; }
      if (result?.status === Api.GetTransactionStatus.FAILED) { pendingHash = undefined; throw new Error("La transacción falló en Testnet."); }
      await pause(1700);
    }
    throw new Error("No se pudo confirmar a tiempo. Revisa el enlace antes de reintentar.");
  }
  async function uploadIfMissing(digest, name) {
    const bytes = Buffer.from(digest,"hex");
    let present;
    try { present = await rpc.getContractWasmByHash(bytes); } catch {}
    if (present && Buffer.from(await crypto.subtle.digest("SHA-256",present)).equals(bytes)) return;
    const response = await fetch("/wasm/" + name + ".wasm");
    if (!response.ok) throw new Error("No se pudo obtener el build de la demo.");
    const wasm = new Uint8Array(await response.arrayBuffer());
    if (!Buffer.from(await crypto.subtle.digest("SHA-256",wasm)).equals(bytes))
      throw new Error("El WASM descargado no coincide con el build aprobado.");
    await send(Operation.uploadContractWasm({wasm:Buffer.from(wasm)}));
  }
  async function setup(maintainer,reviewer) {
    await uploadIfMissing(BASE,"base");
    await uploadIfMissing(CANDIDATE,"candidate");
    const policy=xdr.ScVal.scvVec([
      xdr.ScVal.scvSymbol("Public"),
      xdr.ScVal.scvMap(Object.entries({maintainer,reviewer}).map(([key,value])=>new xdr.ScMapEntry({
        key:xdr.ScVal.scvSymbol(key),val:new Address(value).toScVal(),
      }))),
    ]);
    const result=await send(Operation.createCustomContract({
      address:new Address(payer.publicKey()), wasmHash:Buffer.from(BASE,"hex"),
      salt:Buffer.from(crypto.getRandomValues(new Uint8Array(32))), constructorArgs:[policy],
    }),50_000_000n,true);
    const target=scValToNative(result.retval);
    approved={target,maintainer,reviewer};
    return target;
  }
  async function wallet(carrierXdr) {
    const carrier=TransactionBuilder.fromXDR(carrierXdr,Networks.TESTNET);
    const [op] = carrier.operations;
    const auth = op?.auth?.[0];
    if (carrier.operations.length !== 1 || op.type !== "invokeHostFunction" ||
        op.func.switch().name !== "hostFunctionTypeCreateContractV2" ||
        op.func.createContractV2().executable().switch().name !== "contractExecutableWasm" ||
        op.func.createContractV2().executable().wasmHash().toString("hex") !== WALLET_WASM ||
        op.auth.length !== 1 || auth.rootInvocation().subInvocations().length ||
        auth.rootInvocation().function().switch().name !== "sorobanAuthorizedFunctionTypeCreateContractV2HostFn" ||
        !auth.rootInvocation().function().createContractV2HostFn().toXDR().equals(op.func.createContractV2().toXDR())) {
      throw new Error("La creación de billetera está fuera del alcance de la demo.");
    }
    return send(Operation.invokeHostFunction({func:op.func,auth:op.auth}));
  }
  async function upgrade({target,hash,nonce,auth}, makeTx) {
    if (target !== approved?.target || hash !== CANDIDATE) throw new Error("Contrato o build fuera del alcance de la demo.");
    const entries=auth.map(value=>xdr.SorobanAuthorizationEntry.fromXDR(value,"base64"));
    checkAuthorizationScope(entries,target,hash,BigInt(nonce),[approved.maintainer,approved.reviewer]);
    const transaction=makeTx(await account(),target,hash,BigInt(nonce));
    const data=transaction.toEnvelope().v1().tx().operations()[0].body().invokeHostFunctionOp();
    return send(Operation.invokeHostFunction({func:data.hostFunction(),auth:entries}),5_000_000n);
  }
  return {fund,account,setup,wallet,upgrade};
}
