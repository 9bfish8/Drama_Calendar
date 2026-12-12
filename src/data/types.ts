export type Channel = "tvN" | "SBS" | "MBC" | "KBS" | "JTBC";

export interface Drama {
  /** 고정 ID — 별점이 이 값으로 저장되므로 바꾸지 말 것 */
  id: string;
  t: string;
  c: Channel;
  /** 방송 요일 (0=일요일) */
  w?: number[];
  tm: string;
  /** 첫 방송일 YYYY-MM-DD (q가 m이면 YYYY-MM, n이면 YYYY) */
  s: string;
  e?: string;
  /** 1이면 종영일이 추정치 */
  x?: number;
  ep?: number;
  g: string;
  a: string;
  d: string;
  n?: string;
  /** 2027 신작 */
  u?: boolean;
  /** c=방송사 발표 날짜, w=DramaWiki 예정일, m=월만 공개, n=시기 미정 */
  q?: "c" | "w" | "m" | "n";
}
