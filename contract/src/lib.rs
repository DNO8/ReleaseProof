#![no_std]
use soroban_sdk::{
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype, xdr::ToXdr,
    Address, Bytes, BytesN, Env, Symbol,
};

#[contracttype]
#[derive(Clone)]
pub enum Policy {
    Public(PublicPolicy),
    Private(PrivatePolicy),
}
#[contracttype]
#[derive(Clone)]
pub struct PublicPolicy {
    pub maintainer: Address,
    pub reviewer: Address,
}
#[contracttype]
#[derive(Clone)]
pub struct PrivatePolicy {
    pub verifier: Address,
    pub policy_root: BytesN<32>,
}
#[contracttype]
enum Key {
    Policy,
    Nonce,
}

#[contracterror]
#[derive(Clone, Copy, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum GateError {
    InvalidPolicy = 1,
    WrongMode = 2,
    StaleProposal = 3,
    InvalidProof = 4,
    NonceExhausted = 5,
}

#[contractevent]
pub struct Upgraded {
    #[topic]
    pub nonce: u64,
    pub wasm_hash: BytesN<32>,
    pub statement: BytesN<32>,
}

#[contractclient(name = "ApprovalVerifierClient")]
pub trait ApprovalVerifier {
    fn verify(env: Env, statement: BytesN<32>, policy_root: BytesN<32>, proof: Bytes) -> bool;
}

#[contract]
pub struct ReleaseGate;

#[contractimpl]
impl ReleaseGate {
    pub fn __constructor(env: Env, policy: Policy) -> Result<(), GateError> {
        match &policy {
            Policy::Public(p) if p.maintainer == p.reviewer => {
                return Err(GateError::InvalidPolicy)
            }
            Policy::Private(p)
                if p.policy_root.to_array() == [0; 32]
                    || p.verifier == env.current_contract_address() =>
            {
                return Err(GateError::InvalidPolicy);
            }
            _ => {}
        }
        env.storage().instance().set(&Key::Policy, &policy);
        env.storage().instance().set(&Key::Nonce, &0u64);
        Ok(())
    }

    pub fn version(_: Env) -> u32 {
        if cfg!(feature = "demo_next") {
            2
        } else {
            1
        }
    }

    pub fn nonce(env: Env) -> u64 {
        env.storage().instance().get(&Key::Nonce).unwrap()
    }

    pub fn statement(env: Env, hash: BytesN<32>, expected_nonce: u64) -> BytesN<32> {
        let canonical = (
            Symbol::new(&env, "ReleaseProof_Upgrade_1"),
            env.ledger().network_id(),
            env.current_contract_address(),
            expected_nonce,
            hash,
        )
            .to_xdr(&env);
        env.crypto().sha256(&canonical).into()
    }

    pub fn upgrade_public(
        env: Env,
        hash: BytesN<32>,
        expected_nonce: u64,
    ) -> Result<(), GateError> {
        let Some(Policy::Public(policy)) = env.storage().instance().get(&Key::Policy) else {
            return Err(GateError::WrongMode);
        };
        validate_nonce(&env, expected_nonce)?;
        policy.maintainer.require_auth();
        policy.reviewer.require_auth();
        execute(&env, hash, expected_nonce)
    }

    pub fn upgrade_private(
        env: Env,
        hash: BytesN<32>,
        expected_nonce: u64,
        proof: Bytes,
    ) -> Result<(), GateError> {
        let Some(Policy::Private(policy)) = env.storage().instance().get(&Key::Policy) else {
            return Err(GateError::WrongMode);
        };
        validate_nonce(&env, expected_nonce)?;
        let statement = Self::statement(env.clone(), hash.clone(), expected_nonce);
        if !ApprovalVerifierClient::new(&env, &policy.verifier).verify(
            &statement,
            &policy.policy_root,
            &proof,
        ) {
            return Err(GateError::InvalidProof);
        }
        execute(&env, hash, expected_nonce)
    }
}

fn validate_nonce(env: &Env, expected_nonce: u64) -> Result<(), GateError> {
    if expected_nonce != ReleaseGate::nonce(env.clone()) {
        return Err(GateError::StaleProposal);
    }
    Ok(())
}

fn execute(env: &Env, hash: BytesN<32>, expected_nonce: u64) -> Result<(), GateError> {
    let next = expected_nonce
        .checked_add(1)
        .ok_or(GateError::NonceExhausted)?;
    let statement = ReleaseGate::statement(env.clone(), hash.clone(), expected_nonce);
    env.storage().instance().set(&Key::Nonce, &next);
    env.deployer().update_current_contract_wasm(hash.clone());
    Upgraded {
        nonce: next,
        wasm_hash: hash,
        statement,
    }
    .publish(env);
    Ok(())
}
