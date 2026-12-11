/** 리뷰 최대 글자 수 (이모지 포함 글자 단위) */
export const REVIEW_MAX = 500;

/** 글자 수: 이모지 같은 서로게이트 쌍도 한 글자로 센다 (Postgres char_length와 같은 기준) */
export const charLen = (s: string) => Array.from(s).length;

/** 앞에서부터 max 글자까지만 남긴다 */
export const clip = (s: string, max = REVIEW_MAX) => (charLen(s) > max ? Array.from(s).slice(0, max).join("") : s);

/** 저장 전 정리: 줄바꿈 통일, 제어·방향 제어 문자 제거, 빈 줄 3개 이상은 2개로, 앞뒤 공백 제거 */
export function cleanReview(s: string): string {
  return s
    .normalize("NFC")
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000B-\u001F\u007F​-‏‪-‮⁦-⁩﻿]/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
