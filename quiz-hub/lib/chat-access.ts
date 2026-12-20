import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

// In-process signing key; no credentials to configure and no chat data to store.
const signingKey = randomBytes(32);

export function issueChatProof(id: number, snapshot: unknown) {
  return createHmac("sha256", signingKey).update(JSON.stringify([id, snapshot])).digest("hex");
}

export function hasChatProof(proof: string, id: number, snapshot: unknown) {
  if (proof.length !== 64 || !/^[a-f0-9]+$/u.test(proof)) return false;
  const expected = issueChatProof(id, snapshot);
  return timingSafeEqual(Buffer.from(proof, "hex"), Buffer.from(expected, "hex"));
}
