import { Address, StrKey, nativeToScVal } from "@stellar/stellar-sdk";
import { Buffer } from "buffer";

export const TESTNET_RPC = "https://soroban-testnet.stellar.org";
export const WALLET_WASM = "97ce047884106b1c6c3bb40b8973cc48db1c4dad95c9e20462bf2c701daa764e";
export function checkContract(value) {
  if (!StrKey.isValidContract(value)) throw new Error("Dirección de contrato inválida.");
  return value;
}
export function checkHash(value) {
  if (typeof value !== "string" || !/^[0-9a-f]{64}$/i.test(value)) throw new Error("Se necesita un SHA-256 hexadecimal de 64 caracteres.");
  return value.toLowerCase();
}
export function upgradeParams(hash, nonce) {
  if (typeof nonce !== "bigint" || nonce < 0n || nonce > 0xffffffffffffffffn) throw new Error("Nonce inválido.");
  return [nativeToScVal(Buffer.from(checkHash(hash), "hex"), {type: "bytes"}), nativeToScVal(nonce, {type: "u64"})];
}
export function credentialAddress(entry) {
  const creds = entry.credentials();
  switch (creds.switch().name) {
    case "sorobanCredentialsAddress": return Address.fromScAddress(creds.address().address()).toString();
    case "sorobanCredentialsAddressV2": return Address.fromScAddress(creds.addressV2().address()).toString();
    default: throw new Error("La simulación devolvió un tipo de credencial inesperado.");
  }
}
export function checkAuthorizationScope(entries, target, hash, nonce, expectedSigners) {
  checkContract(target);
  const expected = new Set(expectedSigners.map(checkContract));
  if (entries.length !== 2 || expected.size !== 2) throw new Error("Se esperaban exactamente dos billeteras distintas.");
  const args = upgradeParams(hash, nonce).map(v => v.toXDR("base64"));
  const observed = new Set();
  for (const entry of entries) {
    const signer = credentialAddress(entry);
    const root = entry.rootInvocation();
    const fn = root.function();
    if (!expected.has(signer) || observed.has(signer) ||
        root.subInvocations().length || fn.switch().name !== "sorobanAuthorizedFunctionTypeContractFn") {
      throw new Error("La simulación solicitó una autorización fuera del alcance aprobado.");
    }
    const call = fn.contractFn();
    if (Address.fromScAddress(call.contractAddress()).toString() !== target ||
        call.functionName().toString() !== "upgrade_public" ||
        call.args().length !== args.length || call.args().some((v, i) => v.toXDR("base64") !== args[i])) {
      throw new Error("El contrato, función o argumentos no coinciden con la propuesta.");
    }
    observed.add(signer);
  }
}
