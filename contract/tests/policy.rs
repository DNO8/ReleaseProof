use releaseproof_gate::{
    GateError, Policy, PrivatePolicy, PublicPolicy, ReleaseGate, ReleaseGateClient,
};
use soroban_sdk::{contract, contractimpl, testutils::Address as _, Address, Bytes, BytesN, Env};

#[contract]
struct DenyingVerifier;
#[contractimpl]
impl DenyingVerifier {
    pub fn verify(_env: Env, _statement: BytesN<32>, _root: BytesN<32>, _proof: Bytes) -> bool {
        false
    }
}

#[test]
fn private_policy_has_no_public_fallback_and_refusal_cannot_consume_nonce() {
    let env = Env::default();
    let verifier = env.register(DenyingVerifier, ());
    let contract = env.register(
        ReleaseGate,
        (Policy::Private(PrivatePolicy {
            verifier,
            policy_root: BytesN::from_array(&env, &[1; 32]),
        }),),
    );
    let client = ReleaseGateClient::new(&env, &contract);
    let hash = BytesN::from_array(&env, &[4; 32]);
    let proof = Bytes::from_slice(&env, b"invalid");
    assert_eq!(
        client.try_upgrade_public(&hash, &0),
        Err(Ok(GateError::WrongMode))
    );
    assert_eq!(
        client.try_upgrade_private(&hash, &1, &proof),
        Err(Ok(GateError::StaleProposal))
    );
    assert_eq!(
        client.try_upgrade_private(&hash, &0, &proof),
        Err(Ok(GateError::InvalidProof))
    );
    assert_eq!(client.nonce(), 0);
}

#[test]
fn statement_is_bound_to_nonce_bytecode_contract_and_network() {
    let env = Env::default();
    let args = (Policy::Public(PublicPolicy {
        maintainer: Address::generate(&env),
        reviewer: Address::generate(&env),
    }),);
    let a = env.register(ReleaseGate, args.clone());
    let b = env.register(ReleaseGate, args);
    let a = ReleaseGateClient::new(&env, &a);
    let b = ReleaseGateClient::new(&env, &b);
    let hash = BytesN::from_array(&env, &[4; 32]);
    let target = a.statement(&hash, &0);
    assert_ne!(target, a.statement(&hash, &1));
    assert_ne!(target, a.statement(&BytesN::from_array(&env, &[5; 32]), &0));
    assert_ne!(target, b.statement(&hash, &0));
    use soroban_sdk::testutils::Ledger as _;
    env.ledger().set_network_id([7; 32]);
    assert_ne!(target, a.statement(&hash, &0));
}
