use releaseproof_zk_verifier::ReleaseProofVerifierClient;
use soroban_sdk::{Bytes, BytesN, Env};
use std::fs;

// Separate ignored integration test so no fixture is needed for ordinary cargo checks.
fn read_hex(json: &str, field: &str) -> Vec<u8> {
    let match_str = format!("\"{}\": \"", field);
    let value = json
        .split_once(&match_str)
        .unwrap()
        .1
        .split_once('"')
        .unwrap()
        .0;
    value
        .as_bytes()
        .chunks_exact(2)
        .map(|c| u8::from_str_radix(core::str::from_utf8(c).unwrap(), 16).unwrap())
        .collect()
}

#[test]
#[ignore = "set RP_ZK_WASM and RP_ZK_FIXTURE to the local synthetic files"]
fn pairing_verifies_real_groth16_proof_for_exact_digest_and_policy_in_wasm() {
    let env = Env::default();
    let wasm = fs::read(std::env::var("RP_ZK_WASM").unwrap()).unwrap();
    let j = fs::read_to_string(std::env::var("RP_ZK_FIXTURE").unwrap()).unwrap();
    let key = Bytes::from_slice(&env, &read_hex(&j, "verification_key"));
    let id = env.register(wasm.as_slice(), (key,));
    let client = ReleaseProofVerifierClient::new(&env, &id);
    let mut raw: [u8; 32] = read_hex(&j, "statement").try_into().unwrap();
    let statement = BytesN::from_array(&env, &raw);
    let mut raw_root: [u8; 32] = read_hex(&j, "policy_root").try_into().unwrap();
    let root = BytesN::from_array(&env, &raw_root);
    let p = read_hex(&j, "proof");
    let proof = Bytes::from_slice(&env, &p);
    env.cost_estimate().budget().reset_default();
    assert!(
        client.verify(&statement, &root, &proof),
        "valid proof rejected"
    );
    let budget = env.cost_estimate().budget();
    println!(
        "valid proof accepted; cpu={} mem={}",
        budget.cpu_instruction_cost(),
        budget.memory_bytes_cost()
    );
    env.cost_estimate().budget().reset_unlimited();
    raw[0] ^= 1;
    assert!(!client.verify(&BytesN::from_array(&env, &raw), &root, &proof));
    raw[0] ^= 1;
    raw[31] ^= 1;
    assert!(!client.verify(&BytesN::from_array(&env, &raw), &root, &proof));
    println!("modified statement rejected (both limbs)");
    raw_root[31] ^= 1;
    assert!(!client.verify(&statement, &BytesN::from_array(&env, &raw_root), &proof));
    println!("wrong policy root rejected");
    assert!(!client.verify(
        &statement,
        &root,
        &Bytes::from_slice(&env, &p[..p.len() - 1])
    ));
    println!("truncated proof rejected");
    let mut corrupt = p;
    let last = corrupt.len() - 1;
    corrupt[last] ^= 1;
    assert_ne!(
        client.try_verify(&statement, &root, &Bytes::from_slice(&env, &corrupt)),
        Ok(Ok(true))
    );
    println!("tampered proof not accepted");
}
