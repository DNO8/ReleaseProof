#![no_std]

use soroban_sdk::{
    contract, contractimpl, contracttype,
    crypto::bn254::{Bn254G1Affine, Bn254G2Affine, Fr},
    vec, Bytes, BytesN, Env,
};

#[contracttype]
#[derive(Clone)]
enum Key {
    Vk,
}

#[contract]
pub struct ReleaseProofVerifier;

#[contractimpl]
impl ReleaseProofVerifier {
    // Circuit setup policy is pinned to this constructor's immutable key.
    // The decision to trust this key and verified reproducible setup is external.
    pub fn __constructor(env: Env, verification_key: Bytes) {
        assert!(verification_key.len() == 704 || verification_key.len() == 1025);
        env.storage().instance().set(&Key::Vk, &verification_key);
    }

    pub fn verify(env: Env, statement: BytesN<32>, policy_root: BytesN<32>, proof: Bytes) -> bool {
        let Some(key) = env.storage().instance().get::<_, Bytes>(&Key::Vk) else {
            return false;
        };
        let committed = key.len() == 1025;
        if (committed && proof.len() != 384) || (!committed && proof.len() != 256) {
            return false;
        }
        // Refuse alternate non-canonical encodings of the policy field.
        let root = policy_root.to_array();
        const MODULUS: [u8; 32] = [
            0x30, 0x64, 0x4e, 0x72, 0xe1, 0x31, 0xa0, 0x29, 0xb8, 0x50, 0x45, 0xb6, 0x81, 0x81,
            0x58, 0x5d, 0x28, 0x33, 0xe8, 0x48, 0x79, 0xb9, 0x70, 0x91, 0x43, 0xe1, 0xf5, 0x93,
            0xf0, 0x00, 0x00, 0x01,
        ];
        if root >= MODULUS {
            return false;
        }
        let digest = statement.to_array();
        let mut hi = [0; 32];
        let mut lo = [0; 32];
        hi[16..].copy_from_slice(&digest[..16]);
        lo[16..].copy_from_slice(&digest[16..]);
        let signals = [hi, lo, root];
        let key_buf = key.to_buffer::<1025>();
        let k = key_buf.as_slice();
        let a = g1(&env, proof.slice(0..64).to_buffer::<64>().as_slice());
        let b = g2(&env, proof.slice(64..192).to_buffer::<128>().as_slice());
        let c = g1(&env, proof.slice(192..256).to_buffer::<64>().as_slice());
        let crypto = env.crypto().bn254();
        let mut sum = g1(&env, &k[448..512]);
        for (index, signal) in signals.into_iter().enumerate() {
            let start = 512 + index * 64;
            let vk_point = g1(&env, &k[start..start + 64]);
            let term = crypto.g1_mul(
                &vk_point,
                &Fr::from_bytes(BytesN::from_array(&env, &signal)),
            );
            sum = crypto.g1_add(&sum, &term);
        }
        if committed {
            // Gnark Groth16 profile: exactly one masked auxiliary commitment;
            // SHA256-to-Fr transcript, selected public fields in original order.
            let mask = k[1024];
            if mask > 7 {
                return false;
            }
            let proof_bytes = proof.slice(256..320);
            let commitment = g1(&env, proof_bytes.to_buffer::<64>().as_slice());
            let pok = g1(&env, proof.slice(320..384).to_buffer::<64>().as_slice());
            if !crypto.pairing_check(
                vec![&env, commitment.clone(), pok],
                vec![&env, g2(&env, &k[768..896]), g2(&env, &k[896..1024])],
            ) {
                return false;
            }
            let mut transcript = proof_bytes;
            for (i, field) in signals.iter().enumerate() {
                if (mask & (1 << i)) != 0 {
                    transcript.append(&Bytes::from_array(&env, field));
                }
            }
            let commitment_hash = Fr::from_bytes(env.crypto().sha256(&transcript).to_bytes());
            let term = crypto.g1_mul(&g1(&env, &k[704..768]), &commitment_hash);
            sum = crypto.g1_add(&sum, &term);
            sum = crypto.g1_add(&sum, &commitment);
        }
        crypto.pairing_check(
            vec![&env, -a, g1(&env, &k[..64]), sum, c],
            vec![
                &env,
                b,
                g2(&env, &k[64..192]),
                g2(&env, &k[192..320]),
                g2(&env, &k[320..448]),
            ],
        )
    }
}

fn g1(env: &Env, v: &[u8]) -> Bn254G1Affine {
    Bn254G1Affine::from_array(env, v.try_into().unwrap())
}
fn g2(env: &Env, v: &[u8]) -> Bn254G2Affine {
    Bn254G2Affine::from_array(env, v.try_into().unwrap())
}
