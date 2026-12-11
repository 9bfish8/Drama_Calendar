import { createHmac } from "node:crypto";

/**
 * X 계정 ID → 되돌릴 수 없는 투표자 해시.
 * DB에는 이 값만 저장되어, DB를 봐도 어떤 X 계정인지 알 수 없다.
 */
export function voterHash(providerAccountId: string): string {
  const secret = process.env.VOTER_HASH_SECRET;
  if (!secret) throw new Error("VOTER_HASH_SECRET is not set");
  return createHmac("sha256", secret).update(`x:${providerAccountId}`).digest("hex");
}
