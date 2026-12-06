import { defineConfig } from "@caatinga/core";

const variant = process.env.RELEASEPROOF_VARIANT ?? "base";
if (variant !== "base" && variant !== "candidate") throw new Error("Invalid ReleaseProof build variant");
const policy = process.env.RELEASEPROOF_CONSTRUCTOR_POLICY_JSON;
if (policy && variant !== "base") throw new Error("Only the baseline may be deployed with Caatinga");

export default defineConfig({
  project: "releaseproof-v1",
  defaultNetwork: "testnet",
  contracts: {
    releaseproof: {
      path: "../contract",
      wasm: `./build/${variant}/wasm32v1-none/release/releaseproof_gate.wasm`,
      buildFeatures: ["--locked", ...(variant === "candidate" ? ["--features", "demo_next"] : [])],
      ...(policy ? { deployArgs: { policy } } : {}),
    },
  },
  networks: {
    testnet: {
      rpcUrl: "https://soroban-testnet.stellar.org",
      networkPassphrase: "Test SDF Network ; September 2015",
    },
  },
});
