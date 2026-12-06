import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { StrKey } from "@stellar/stellar-sdk";

const [source, policyFile, action = "--plan", ...rest] = process.argv.slice(2);
if (rest.length || !/^[a-z][a-z0-9_-]{1,31}$/.test(source ?? "") ||
    !policyFile || !["--plan", "--execute"].includes(action)) {
  throw new Error("Usage: node deploy-testnet.mjs <testnet-alias> <public-constructor-policy.json> [--plan|--execute]");
}
const policy = JSON.parse(readFileSync(policyFile, "utf8"));
const keysMatch = (value, keys) => value && Object.keys(value).sort().join(",") === keys;
const isContract = (value) => typeof value === "string" && StrKey.isValidContract(value);
if (keysMatch(policy, "Public")) {
  const { Public: p } = policy;
  if (!keysMatch(p, "maintainer,reviewer") || !isContract(p.maintainer) ||
      !isContract(p.reviewer) || p.maintainer === p.reviewer) throw new Error("Expected two distinct Smart Wallet contract IDs");
} else if (keysMatch(policy, "Private")) {
  const { Private: p } = policy;
  if (!keysMatch(p, "policy_root,verifier") || !isContract(p.verifier) ||
      typeof p.policy_root !== "string" || !/^[0-9a-f]{64}$/.test(p.policy_root) ||
      /^0+$/.test(p.policy_root)) throw new Error("Expected verifier contract ID and a nonzero bytes32 policy root");
} else {
  throw new Error("Expected a Public or Private constructor policy");
}

const cwd = fileURLToPath(new URL(".", import.meta.url));
const env = { ...process.env, RELEASEPROOF_VARIANT: "base", RELEASEPROOF_CONSTRUCTOR_POLICY_JSON: JSON.stringify(policy) };
delete env.STELLAR_NETWORK;
delete env.STELLAR_RPC_URL;
delete env.STELLAR_NETWORK_PASSPHRASE;
delete env.STELLAR_RPC_HEADERS;
delete env.STELLAR_ACCOUNT;
const args = ["deploy", "releaseproof", "--network", "testnet", "--source", source, "--no-generate", "--no-wire", "--no-sync-env"];
if (action === "--plan") args.push("--dry-run");
const child = spawnSync("./node_modules/.bin/ctg", args, { cwd, env, stdio: "inherit" });
if (child.error) throw child.error;
process.exitCode = child.status ?? 1;
