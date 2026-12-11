import { DRAMAS } from "@/data/dramas";
import type { Drama } from "@/data/types";

export const BY_ID = new Map(DRAMAS.map((d) => [d.id, d]));

/** 한국 시간 기준 오늘 (YYYY-MM-DD). 서버와 브라우저가 같은 값을 쓰도록 항상 KST로 계산 */
export function todayKST(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Seoul",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

/** 첫 방송이 지난 작품만 별점을 받는다 */
export function isRateable(d: Drama, today = todayKST()): boolean {
  if (d.q === "m" || d.q === "n") return false;
  return d.s <= today;
}
