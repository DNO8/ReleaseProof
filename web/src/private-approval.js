import { PasskeySigner } from "passkey-kit";
import { startAuthentication } from "@simplewebauthn/browser";
import { Buffer } from "buffer";

// Private prover bridge only. Return the assertion to the in-memory caller;
// never log it or send it to an RPC. This does not itself prove approval.
export async function signPrivateApproval(keyId, proposalChallenge, {rpId = location.hostname, authenticate = startAuthentication} = {}) {
  if (!(proposalChallenge instanceof Uint8Array) || proposalChallenge.length !== 32 ||
      typeof keyId !== "string" || !/^[A-Za-z0-9_-]{16,}$/.test(keyId)) {
    throw new Error("La propuesta privada requiere una credencial específica y un desafío de 32 bytes.");
  }
  const prepared = await new PasskeySigner(keyId).sign(Buffer.from(proposalChallenge), {
    rpId,
    webAuthn: {startAuthentication: ({optionsJSON}) => authenticate({optionsJSON: {...optionsJSON, userVerification:"required"}})},
  });
  if (prepared.key.tag !== "Secp256r1" || prepared.value?.tag !== "Secp256r1" ||
      Buffer.from(prepared.key.values[0]).toString("base64").replace(/=/g,"").replace(/\+/g,"-").replace(/\//g,"_") !== keyId) {
    throw new Error("La credencial obtenida no coincide con la solicitada.");
  }
  const result = prepared.value.values[0];
  // Presence and verification flags also have to be verified by the prover.
  if (result.authenticator_data.length < 37 || (result.authenticator_data[32] & 5) !== 5) {
    throw new Error("La passkey no confirmó presencia y verificación de usuario.");
  }
  return result;
}
