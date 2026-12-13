#![no_std]

use soroban_sdk::{contract, contracterror, contractimpl, contracttype, Address, BytesN, Env};

#[contracttype]
#[derive(Clone)]
enum DataKey {
    Maintainer,
    Reviewer,
    ReleaseProofNonce,
}

#[contracterror]
#[derive(Copy, Clone, Debug, Eq, PartialEq)]
#[repr(u32)]
pub enum UpgradeError {
    DuplicateRole = 1,
    StaleProposal = 2,
    NonceExhausted = 3,
}

#[contract]
pub struct UpgradeableContract;

#[contractimpl]
impl UpgradeableContract {
    pub fn __constructor(e: Env, maintainer: Address, reviewer: Address) -> Result<(), UpgradeError> {
        if maintainer == reviewer {
            return Err(UpgradeError::DuplicateRole);
        }
        e.storage().instance().set(&DataKey::Maintainer, &maintainer);
        e.storage().instance().set(&DataKey::Reviewer, &reviewer);
        e.storage().instance().set(&DataKey::ReleaseProofNonce, &0u64);
        Ok(())
    }

    pub fn version() -> u32 {
        1
    }

    pub fn nonce(e: Env) -> u64 {
        e.storage().instance().get(&DataKey::ReleaseProofNonce).unwrap()
    }

    pub fn upgrade_public(e: Env, new_wasm_hash: BytesN<32>, expected_nonce: u64) -> Result<(), UpgradeError> {
        if Self::nonce(e.clone()) != expected_nonce {
            return Err(UpgradeError::StaleProposal);
        }
        let maintainer: Address = e.storage().instance().get(&DataKey::Maintainer).unwrap();
        let reviewer: Address = e.storage().instance().get(&DataKey::Reviewer).unwrap();
        maintainer.require_auth();
        reviewer.require_auth();
        let next = expected_nonce.checked_add(1).ok_or(UpgradeError::NonceExhausted)?;
        e.storage().instance().set(&DataKey::ReleaseProofNonce, &next);
        e.deployer().update_current_contract_wasm(new_wasm_hash);
        Ok(())
    }
}

#[cfg(test)]
mod releaseproof_tests {
    use super::*;
    use soroban_sdk::testutils::Address as _;

    #[test]
    fn initial_version_and_nonce() {
        let env = Env::default();
        let maintainer = Address::generate(&env);
        let reviewer = Address::generate(&env);
        let id = env.register(UpgradeableContract, (&maintainer, &reviewer));
        let client = UpgradeableContractClient::new(&env, &id);
        assert_eq!(client.version(), 1);
        assert_eq!(client.nonce(), 0);
    }
}
