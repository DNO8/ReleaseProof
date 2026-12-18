// Review links contain scoped public authorization envelopes, never signer secrets.
const roles = ["maintainer","reviewer"];
export function reviewOrigin(value) {
  const u = new URL(value);
  const loopback = ["localhost","127.0.0.1"].includes(u.hostname);
  if ((u.protocol !== "https:" && !(u.protocol === "http:" && loopback)) ||
      u.href !== u.origin + "/" || u.username || u.password) {
    throw new Error("Use the exact protected HTTPS pilot origin (or loopback for QA).");
  }
  return u.origin;
}
export function reviewLinks(signingRound, origin) {
  const base = reviewOrigin(origin);
  // Allowlist the public fields instead of spreading private state into the link.
  const {profile,network,kind,action,target,hash,mode,activeHash,nonce,roles:wallets,walletReceipts,source,entries,expiry} = signingRound;
  const envelope={profile,network,kind,action,target,hash,mode,activeHash,nonce,roles:wallets,walletReceipts:walletReceipts && {
    maintainer:walletReceipts.maintainer,reviewer:walletReceipts.reviewer
  },source,entries,expiry};
  if(profile!=="releaseproof-team-testnet-v1" || network!=="stellar:testnet" || kind!=="signing-round" ||
     !Number.isSafeInteger(expiry) || expiry<=0 || !Array.isArray(wallets) || wallets.length!==2 ||
     wallets[0]===wallets[1] || !entries || entries.length!==2) throw new Error("No valid two-role Testnet round.");
  return Object.fromEntries(roles.map(role=>[role,base+"/review.html#"+encodeURIComponent(JSON.stringify({...envelope,role}))]));
}
