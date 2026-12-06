pragma circom 2.2.2;

include "circomlib/circuits/eddsaposeidon.circom";
include "circomlib/circuits/babyjub.circom";

template Member(depth, role) {
    signal input Ax;
    signal input Ay;
    signal input salt;
    signal input sibling[depth];
    signal input direction[depth];
    signal output root;
    component leaf = Poseidon(5);
    leaf.inputs <== [17001, role, Ax, Ay, salt];
    signal level[depth + 1];
    level[0] <== leaf.out;
    component branch[depth];
    signal swap[depth];
    for (var i = 0; i < depth; i++) {
        direction[i] * (direction[i] - 1) === 0;
        swap[i] <== direction[i] * (sibling[i] - level[i]);
        branch[i] = Poseidon(3);
        branch[i].inputs <== [17002, level[i] + swap[i], sibling[i] - swap[i]];
        level[i + 1] <== branch[i].out;
    }
    root <== level[depth];
}

template Approvals(depth) {
    // Public field order is part of the verifier ABI.
    signal input digest_hi;
    signal input digest_lo;
    signal input root;
    // All other inputs are private.
    signal input Ax[2];
    signal input Ay[2];
    signal input salt[2];
    signal input sibling[2][depth];
    signal input direction[2][depth];
    signal input S[2];
    signal input R8x[2];
    signal input R8y[2];

    component hi = Num2Bits(128);
    component lo = Num2Bits(128);
    hi.in <== digest_hi;
    lo.in <== digest_lo;

    component same_x = IsEqual();
    component same_y = IsEqual();
    same_x.in <== [Ax[0], Ax[1]];
    same_y.in <== [Ay[0], Ay[1]];
    same_x.out * same_y.out === 0;
    component members[2];
    component approvals[2];
    component messages[2];
    component key_on_curve[2];
    component r_on_curve[2];

    for (var i = 0; i < 2; i++) {
        key_on_curve[i] = BabyCheck();
        key_on_curve[i].x <== Ax[i];
        key_on_curve[i].y <== Ay[i];
        r_on_curve[i] = BabyCheck();
        r_on_curve[i].x <== R8x[i];
        r_on_curve[i].y <== R8y[i];
        members[i] = Member(depth, i + 1);
        members[i].Ax <== Ax[i];
        members[i].Ay <== Ay[i];
        members[i].salt <== salt[i];
        members[i].sibling <== sibling[i];
        members[i].direction <== direction[i];

        messages[i] = Poseidon(5);
        messages[i].inputs <== [17003, i + 1, digest_hi, digest_lo, root];
        approvals[i] = EdDSAPoseidonVerifier();
        approvals[i].enabled <== 1;
        approvals[i].Ax <== Ax[i];
        approvals[i].Ay <== Ay[i];
        approvals[i].S <== S[i];
        approvals[i].R8x <== R8x[i];
        approvals[i].R8y <== R8y[i];
        approvals[i].M <== messages[i].out;
    }
    component policy = Poseidon(3);
    policy.inputs <== [17004, members[0].root, members[1].root];
    policy.out === root;
}

component main {public [digest_hi, digest_lo, root]} = Approvals(2);
