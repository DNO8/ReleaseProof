import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { Address, StrKey, xdr } from "@stellar/stellar-sdk";

const [contract, expected, ...extra] = process.argv.slice(2);
if (extra.length || !contract || !StrKey.isValidContract(contract) || !/^[0-9a-f]{64}$/.test(expected ?? "")) {
  throw new Error("Usage: node verify-live-testnet.mjs <contract ID> <expected sha256>");
}

const rpcUrl = "https://soroban-testnet.stellar.org";
const call = (method, params) => {
  const raw = execFileSync("curl", [
    "--disable", "--fail", "--silent", "--show-error", "--connect-timeout", "10",
    "--max-time", "30", "-H", "Content-Type: application/json", "--data-binary", "@-", rpcUrl,
  ], { input: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }), encoding: "utf8", maxBuffer: 1024 * 1024 });
  const result = JSON.parse(raw);
  if (result.id !== 1 || !result.result || result.error) throw new Error(`Invalid RPC response: ${method}`);
  return result.result;
};
const instanceKey = xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({
  contract: Address.fromString(contract).toScAddress(),
  key: xdr.ScVal.scvLedgerKeyContractInstance(),
  durability: xdr.ContractDataDurability.persistent(),
})).toXDR("base64");
const expectedCodeKey = xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({
  hash: Buffer.from(expected, "hex"),
})).toXDR("base64");
// Read both records from the same RPC result to prevent comparing two ledger snapshots.
const { entries, latestLedger } = call("getLedgerEntries", { keys: [instanceKey, expectedCodeKey] });
if (!Number.isInteger(latestLedger) || !Array.isArray(entries)) throw new Error("Unrecognized ledger response");
const rawInstance = entries.find((row) => row.key === instanceKey);
if (!rawInstance) throw new Error("Contract instance missing, archived or reset");
const instance = xdr.LedgerEntryData.fromXDR(rawInstance.xdr, "base64").contractData().val().instance();
if (instance.executable().switch().name !== "contractExecutableWasm") throw new Error("Unexpected contract kind");
const deployed = instance.executable().wasmHash().toString("hex");
if (deployed !== expected) throw new Error(`Ledger ${latestLedger}: observed ${deployed}, expected ${expected}`);
const rawCode = entries.find((row) => row.key === expectedCodeKey);
if (!rawCode) throw new Error("Matching WASM code entry missing, archived or reset");
const code = xdr.LedgerEntryData.fromXDR(rawCode.xdr, "base64").contractCode().code();
const computed = createHash("sha256").update(code).digest("hex");
if (computed !== expected) throw new Error("WASM byte hash does not match the ledger key");
console.log(JSON.stringify({ network: "stellar:testnet", contract, latestLedger, deployed, recomputedFromWasm: computed }, null, 2));
