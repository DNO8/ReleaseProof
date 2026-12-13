use releaseproof_gate::UpgradeableContractClient;
use soroban_sdk::{testutils::{Address as _, MockAuth, MockAuthInvoke}, Address, Env, IntoVal};
use std::{env,fs};
#[test]
fn same_generated_client_and_state_survive_a_two_role_upgrade() {
    let e = Env::default();
    let m = Address::generate(&e);
    let r = Address::generate(&e);
    let a = fs::read(env::var("RP_BASE_WASM").unwrap()).unwrap();
    let b = fs::read(env::var("RP_NEXT_WASM").unwrap()).unwrap();
    let id = e.register(a.as_slice(), (&m, &r));
    let c = UpgradeableContractClient::new(&e,&id);
    c.set_total(&42);
    assert_eq!(c.version(),1);
    assert_eq!(c.total(),42);
    let candidate = e.deployer().upload_contract_wasm(b.as_slice());
    let exact = MockAuthInvoke{contract:&id,fn_name:"upgrade_public",args:(candidate.clone(),0u64).into_val(&e),sub_invokes:&[]};
    let maintainer = MockAuth{address:&m,invoke:&exact};
    let reviewer = MockAuth{address:&r,invoke:&exact};
    assert!(c.mock_auths(&[maintainer.clone()]).try_upgrade_public(&candidate,&0).is_err());
    assert_eq!((c.version(),c.total(),c.nonce()),(1,42,0));
    c.mock_auths(&[maintainer,reviewer]).upgrade_public(&candidate,&0);
    assert_eq!((c.version(),c.total(),c.nonce()),(2,42,1));
    c.set_total(&43);
    assert_eq!(c.total(),43);
}
