const fs = require('node:fs');
const { createHash } = require('node:crypto');
const { buildPoseidon, buildEddsa } = require('circomlibjs');

// All keys/salts here are intentionally deterministic, public and unsafe for any deployment.
async function main() {
  const H = await buildPoseidon();
  const ed = await buildEddsa();
  const p = xs => H.F.toObject(H(xs.map(BigInt)));
  const key = label => createHash('sha256').update('releaseproof disposable fixture ' + label).digest();
  const identity = (role, id, name = role + '/' + id) => {
    const sk = key(name);
    const [Ax, Ay] = ed.prv2pub(sk).map(x => ed.F.toObject(x));
    const salt = BigInt('0x' + key('salt/' + role + '/' + id).toString('hex')) >> 8n;
    return { sk, Ax, Ay, salt };
  };
  const policy = overlap => {
    const roles = [1, 2].map(role => Array.from({length: 4}, (_, i) => identity(role, i, overlap && (i === 0) ? 'both-roles' : undefined)));
    const trees = roles.map((ids, j) => {
      const leaf = ids.map(a => p([17001, j + 1, a.Ax, a.Ay, a.salt]));
      const parents = [p([17002, leaf[0], leaf[1]]), p([17002, leaf[2], leaf[3]])];
      return { leaf, parents, root: p([17002, ...parents]) };
    });
    return { roles, trees, root: p([17004, ...trees.map(t => t.root)]) };
  };
  const dig = createHash('sha256').update('synthetic release proposal bound by the gate').digest('hex');
  const input = (overlap, active) => {
    const {roles, trees, root} = policy(overlap);
    const digest_hi = BigInt('0x' + dig.slice(0,32)), digest_lo = BigInt('0x' + dig.slice(32));
    const data = {digest_hi, digest_lo, root, Ax:[], Ay:[], salt:[], S:[], R8x:[], R8y:[], sibling:[], direction:[]};
    active.forEach((id,j) => {
      const k = roles[j][id], t = trees[j];
      const m = p([17003, j + 1, digest_hi, digest_lo, root]);
      const sig = ed.signPoseidon(k.sk, ed.F.e(m));
      for (const f of ['Ax','Ay','salt']) data[f].push(k[f]);
      data.S.push(sig.S);
      data.R8x.push(ed.F.toObject(sig.R8[0]));
      data.R8y.push(ed.F.toObject(sig.R8[1]));
      data.sibling.push([t.leaf[id ^ 1], t.parents[(id >> 1) ^ 1]]);
      data.direction.push([id & 1, id >> 1]);
    });
    return data;
  };
  const valid = input(false,[1,2]);
  const cases = {
    valid,
    wrong_digest: {...valid,digest_lo:valid.digest_lo ^ 1n},
    wrong_root: {...valid,root:valid.root + 1n},
    one_signature: {...valid,S:[valid.S[0],0n],R8x:[valid.R8x[0],0n],R8y:[valid.R8y[0],1n]},
    same_key_two_roles: input(true,[0,0]),
    wrong_membership: {...valid,sibling:[[valid.sibling[0][0]^1n,valid.sibling[0][1]], valid.sibling[1]]},
  };
  const dir = process.argv[2] || 'out';
  fs.mkdirSync(dir,{recursive:true});
  for (const [name,data] of Object.entries(cases)) fs.writeFileSync(dir+'/'+name+'.json', JSON.stringify(data, (_,v)=>typeof v==='bigint'?String(v):v));
  process.exit(0);
}
main().catch(e => { console.error(e); process.exit(1); });
