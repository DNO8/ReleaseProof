//! Opt-in Testnet-compatible VM fixture; no RPC, keys or real credentials required.
use releaseproof_gate::{GateError, Policy, PrivatePolicy, ReleaseGateClient};
use soroban_sdk::{testutils::Ledger as _, Address, Bytes, BytesN, Env};
use std::{env, fs, path::PathBuf};

const LOCAL_GATE: &str = "CCJOPHR5N3JSC4M3KLSYUDN6VZKT7V5CGCLLIXJPSGBEWXFV7ZUH7N5D";

fn read(k: &str) -> Vec<u8> {
    fs::read(PathBuf::from(
        env::var_os(k).unwrap_or_else(|| panic!("missing {k}")),
    ))
    .unwrap()
}
fn hex(j: &str, field: &str) -> Vec<u8> {
    let (_, value) = j
        .split_once(&format!("\"{field}\":"))
        .unwrap_or_else(|| panic!("missing {field}"));
    let value = value
        .trim_start()
        .strip_prefix('"')
        .unwrap()
        .split('"')
        .next()
        .unwrap();
    value
        .as_bytes()
        .chunks_exact(2)
        .map(|p| u8::from_str_radix(core::str::from_utf8(p).unwrap(), 16).unwrap())
        .collect()
}
fn digest(e: &Env, b: &[u8]) -> BytesN<32> {
    BytesN::try_from(Bytes::from_slice(e, b)).unwrap()
}

#[test]
#[ignore = "requires builds and either prints challenge or exercises actual proof with verifier"]
fn private_upgrade_accepts_only_the_exact_proposal() {
    let env = Env::default();
    env.ledger().set_network_id([3; 32]);
    let local_gate = Address::from_str(&env, LOCAL_GATE);
    let fixture = env::var_os("RP_PRIVATE_FIXTURE").map(|p| fs::read_to_string(p).unwrap());
    let verifier = if let Some(j) = &fixture {
        env.register(
            read("RP_VERIFIER_WASM").as_slice(),
            (Bytes::from_slice(&env, &hex(j, "verification_key")),),
        )
    } else {
        // The verifier is not called during challenge generation.
        <Address as soroban_sdk::testutils::Address>::generate(&env)
    };
    let root = fixture
        .as_ref()
        .map(|j| digest(&env, &hex(j, "policy_root")))
        .unwrap_or_else(|| BytesN::from_array(&env, &[1; 32]));
    let base = read("RP_GATE_BASE");
    let candidate = read("RP_GATE_CANDIDATE");
    env.register_at(
        &local_gate,
        base.as_slice(),
        (Policy::Private(PrivatePolicy {
            verifier,
            policy_root: root,
        }),),
    );
    let gate = ReleaseGateClient::new(&env, &local_gate);
    let hash = env.deployer().upload_contract_wasm(candidate.as_slice());
    let statement = gate.statement(&hash, &0);
    let Some(j) = fixture else {
        print!("RP_GATE_CHALLENGE=");
        for byte in statement.to_array() {
            print!("{byte:02x}");
        }
        println!();
        return;
    };
    assert_eq!(statement, digest(&env, &hex(&j, "statement")));
    let proof = Bytes::from_slice(&env, &hex(&j, "proof"));
    assert_eq!(gate.version(), 1);
    assert_eq!(gate.nonce(), 0);
    assert_eq!(
        gate.try_upgrade_public(&hash, &0),
        Err(Ok(GateError::WrongMode))
    );
    assert_eq!(
        gate.try_upgrade_private(&hash, &1, &proof),
        Err(Ok(GateError::StaleProposal))
    );
    assert_eq!(
        gate.try_upgrade_private(&BytesN::from_array(&env, &[5; 32]), &0, &proof),
        Err(Ok(GateError::InvalidProof))
    );
    assert_eq!(gate.version(), 1);
    assert_eq!(gate.nonce(), 0);
    gate.upgrade_private(&hash, &0, &proof);
    assert_eq!(gate.version(), 2);
    assert_eq!(gate.nonce(), 1);
    assert_eq!(
        gate.try_upgrade_private(&hash, &0, &proof),
        Err(Ok(GateError::StaleProposal))
    );
}
