import {execFileSync} from "node:child_process";
import {round} from "../src/team-protocol.js";

const slug = /^[a-z\d](?:[a-z\d-]{0,37}[a-z\d])?$/i;
const repository = /^[a-z\d-]+\/[a-z\d_.-]+$/i;
const hex64 = /^[a-f0-9]{64}$/i;
const gh = (args, input) => execFileSync("gh", args, {
  encoding:"utf8", input, stdio:["pipe","pipe","pipe"], timeout:15000, windowsHide:true,
  env:{...process.env, GH_HOST:"github.com", GH_PROMPT_DISABLED:"1", GH_NO_UPDATE_NOTIFIER:"1"},
}).trim();

export function draftNotice(signing, origin, repo, reviewer) {
  if (!repository.test(repo) || !slug.test(reviewer)) throw new Error("Use owner/repo and a single GitHub login (without @).");
  const host = new URL(origin);
  if (host.protocol !== "https:" || host.origin !== origin || /^(localhost|127\.|\[::1\])/.test(host.hostname)) {
    throw new Error("A shared HTTPS signer origin is required for GitHub notices.");
  }
  const {profile,network,kind,source,target,hash,nonce,roles,entries,expiry,walletReceipts,mode,activeHash} = signing;
  if (![walletReceipts?.maintainer,walletReceipts?.reviewer].every(value=>typeof value==="string"&&hex64.test(value))) {
    throw new Error("Both wallet creation receipts are required.");
  }
  const payload = {profile,network,kind,source,target,hash,nonce,roles,entries,expiry,
    mode,activeHash,walletReceipts:{maintainer:walletReceipts.maintainer,reviewer:walletReceipts.reviewer},role:"reviewer"};
  const parsed = round(payload);
  for (const entry of parsed.entries) {
    const credentials = entry.credentials();
    const address = credentials.switch().name === "sorobanCredentialsAddress" ? credentials.address() : credentials.addressV2();
    if (address.signature().switch().name !== "scvVoid") throw new Error("Refusing to include a signed authorization in GitHub.");
  }
  const link = origin + "/review.html#" + encodeURIComponent(JSON.stringify(payload));
  return {
    repo, reviewer,
    title:"ReleaseProof: review a Stellar Testnet upgrade",
    body:[
      `@${reviewer} Please review this Testnet upgrade.`, "",
      `- Contract: \`${target}\``, `- Candidate SHA-256: \`${hash}\``, `- Signing window expires at ledger ${expiry}.`, "",
      `[Review the exact WASM and approve with your passkey](${link})`, "",
      "GitHub only delivers this notice. Comments and PR approvals do not authorize the upgrade. If you approve, return the signed JSON privately to the maintainer, not in this issue.",
      "If the signing window expired, ask the maintainer for a fresh link."
    ].join("\n")
  };
}

export function sendNotice(draft, run=gh) {
  let info;
  try {
    info = JSON.parse(run(["repo","view",draft.repo,"--json","nameWithOwner,url,visibility,hasIssuesEnabled,isArchived"]));
  } catch { throw new Error("Could not verify the repository. Check GitHub CLI login and repo access. No issue was requested."); }
  if (info.visibility !== "PRIVATE" || !info.hasIssuesEnabled || info.isArchived ||
      info.nameWithOwner?.toLowerCase() !== draft.repo.toLowerCase() ||
      info.url?.toLowerCase() !== `https://github.com/${draft.repo.toLowerCase()}`) {
    throw new Error("Notice not sent. Use a private GitHub.com repository with Issues enabled.");
  }
  let result;
  try {
    result = run(["issue","create","--repo",draft.repo,"--title",draft.title,"--body-file","-"],draft.body);
  } catch { throw new Error("Could not confirm issue creation. Check GitHub before retrying to avoid duplicates."); }
  if (!/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/issues\/[1-9]\d*$/.test(result) ||
      !result.toLowerCase().startsWith(`https://github.com/${draft.repo.toLowerCase()}/issues/`)) {
    throw new Error("Unexpected issue response. Check GitHub before retrying.");
  }
  return result;
}
