"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { signIn, signOut } from "next-auth/react";
import { DRAMAS } from "@/data/dramas";
import type { Channel, Drama } from "@/data/types";
import { REVIEW_MAX, charLen, cleanReview, clip } from "@/lib/review";
import { isRateable, todayKST } from "@/lib/schedule";

/* ---------- 날짜 도우미 (UTC로 계산해서 서버·브라우저 결과를 맞춤) ---------- */
const W = "일월화수목금토";
const DAY = 864e5;
const pd = (s: string) => {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1));
};
const ky = (d: Date) => d.toISOString().slice(0, 10);
const fmt = (s: string) => {
  const d = pd(s);
  return `${d.getUTCFullYear()}.${d.getUTCMonth() + 1}.${d.getUTCDate()} (${W[d.getUTCDay()]})`;
};

const CH: Record<Channel, string> = { tvN: "tvN", SBS: "SBS", MBC: "MBC", KBS: "KBS2", JTBC: "JTBC" };
const CHS = Object.keys(CH) as Channel[];
const ORD: Record<Channel, number> = { tvN: 0, SBS: 1, MBC: 2, KBS: 3, JTBC: 4 };
/** 달력에 보여 줄 연도 (2025년은 아직 자료가 없어 건너뜀) */
const YEARS = [2024, 2026, 2027];
const Y0 = pd(`${YEARS[0]}-01-01`);
const Y1 = pd(`${YEARS[YEARS.length - 1]}-12-31`);
const cv = (c: Channel) => ({ "--c": `var(--${c})` }) as React.CSSProperties;

/** "토·일 밤 9:10" → "21:10" (시간이 없으면 null) */
function clock(tm: string): string | null {
  const m = tm.match(/(\d{1,2}):(\d{2})/);
  if (!m) return null;
  let h = Number(m[1]);
  if (/밤|저녁/.test(tm) && h < 12) h += 12;
  return `${String(h).padStart(2, "0")}:${m[2]}`;
}
/** 편성 블록 이름 */
function slot(d: Drama): string {
  const w = (d.w ?? []).join();
  if (d.c === "KBS" && d.g.includes("주말극")) return "주말드라마";
  if (w === "6,0") return "토일드라마";
  if (w === "5,6") return "금토드라마";
  if (w === "1,2") return "월화드라마";
  if (w === "3,4") return "수목드라마";
  if (w === "4") return "목요드라마";
  if (w === "5") return "금요드라마";
  if (w === "3") return "수요드라마";
  return "드라마";
}

type Entry = { d: Drama; f: boolean; l: boolean; time: string | null };

/* 날짜별 방송 목록: 정규 방송 요일 + 첫방·종영일. 2027 신작은 첫방일만 */
const IDX: Record<string, Entry[]> = (() => {
  const idx: Record<string, Entry[]> = {};
  const push = (k: string, e: Omit<Entry, "time">) => (idx[k] ??= []).push({ ...e, time: clock(e.d.tm) });
  for (const d of DRAMAS) {
    if (d.q === "m" || d.q === "n") continue;
    if (d.u) {
      push(d.s, { d, f: true, l: false });
      continue;
    }
    const E = d.e ? pd(d.e) : Y1;
    const end = E > Y1 ? Y1 : E;
    for (let t = Math.max(+pd(d.s), +Y0); t <= +end; t += DAY) {
      const day = new Date(t);
      const k = ky(day);
      const f = k === d.s;
      const l = !d.x && k === d.e;
      if (d.w?.includes(day.getUTCDay()) || f || l) push(k, { d, f, l });
    }
  }
  for (const a of Object.values(idx))
    a.sort((p, q) => (p.time ?? "99").localeCompare(q.time ?? "99") || ORD[p.d.c] - ORD[q.d.c]);
  return idx;
})();

const BYID = new Map(DRAMAS.map((d) => [d.id, d]));
const AIRED = DRAMAS.filter((d) => !d.u);
const UPCOMING = DRAMAS.filter((d) => d.u);
const startYm = (d: Drama): [number, number] | null => {
  if (d.q === "n") return null;
  const [y, m] = d.s.split("-").map(Number);
  return [y, m - 1];
};
/* ---------- 검색 ---------- */
const CHO = "ㄱㄲㄴㄷㄸㄹㅁㅂㅃㅅㅆㅇㅈㅉㅊㅋㅌㅍㅎ";
const norm = (s: string) => s.toLowerCase().replace(/[\s·,.!?:'"()\-]/g, "");
/** 한글 초성만 뽑기: "눈물의 여왕" → "ㄴㅁㅇㅇㅇ" */
const chosung = (s: string) =>
  [...norm(s)].map((ch) => {
    const c = ch.charCodeAt(0) - 0xac00;
    return c >= 0 && c < 11172 ? CHO[Math.floor(c / 588)] : ch;
  }).join("");
const SEARCH = DRAMAS.map((d) => ({
  d,
  t: norm(d.t),
  cho: chosung(d.t),
  a: norm(d.a),
  etc: norm(`${d.g} ${d.c === "KBS" ? "KBS2 KBS" : d.c} ${d.s.slice(0, 4)} ${d.e?.slice(0, 4) ?? ""}`),
}));
/** 제목 > 초성 > 출연 > 장르·방송사·연도 순으로 점수를 매겨 최대 40개 */
function searchDramas(q: string): Drama[] {
  const n = norm(q);
  if (!n) return [];
  const onlyCho = /^[ㄱ-ㅎ]+$/.test(n);
  const scored: { d: Drama; sc: number }[] = [];
  for (const x of SEARCH) {
    let sc = 0;
    if (x.t === n) sc = 100;
    else if (x.t.startsWith(n)) sc = 80;
    else if (x.t.includes(n)) sc = 60;
    else if (onlyCho && x.cho.includes(n)) sc = 50;
    else if (x.a.includes(n)) sc = 40;
    else if (x.etc.includes(n)) sc = 20;
    if (sc) scored.push({ d: x.d, sc });
  }
  return scored.sort((p, q2) => q2.sc - p.sc || q2.d.s.localeCompare(p.d.s)).slice(0, 40).map((x) => x.d);
}

/** 그해에 방영했거나 방영 예정인 작품 (시작·종영 연도로 판단) */
const inYear = (d: Drama, y: number) => Number(d.s.slice(0, 4)) <= y && Number((d.e ?? d.s).slice(0, 4)) >= y;
const ymd = (s: string, withYear = true) => {
  const d = pd(s);
  return `${withYear ? d.getUTCFullYear() + "." : ""}${d.getUTCMonth() + 1}.${d.getUTCDate()}`;
};
/** 목록용 방영 기간: "2024.3.9 – 4.28", 신작은 "1.15 첫방" 등 */
const period = (d: Drama) => {
  if (d.q === "n") return "시기 미정";
  if (d.q === "m") return `${Number(d.s.slice(5, 7))}월 예정`;
  if (d.u) return `${ymd(d.s)} 첫방${d.q === "w" ? " 예정" : ""}`;
  if (!d.e) return `${ymd(d.s)} –`;
  return `${ymd(d.s)} – ${ymd(d.e, d.e.slice(0, 4) !== d.s.slice(0, 4))}${d.x ? " 예정" : ""}`;
};
const status = (d: Drama, today: string) => (d.u || today < d.s ? "방영 예정" : d.e && today > d.e ? "종영" : "방영 중");

type Stats = Record<string, { avg: number; n: number; r?: number }>;
type Review = { score: number; text: string; at: string; mine: boolean };
type ReviewList = { id: string; items: Review[]; next: number | null; loading: boolean; failed: boolean };
const EMPTY_LIST: ReviewList = { id: "", items: [], next: null, loading: false, failed: false };
const rdate = (iso: string) =>
  new Intl.DateTimeFormat("ko-KR", { timeZone: "Asia/Seoul", year: "numeric", month: "numeric", day: "numeric" }).format(new Date(iso));
type AuthState = "load" | "in" | "out" | "err";

export default function Calendar() {
  const today = useMemo(() => todayKST(), []);
  const inRange = YEARS.includes(Number(today.slice(0, 4)));
  const T = pd(today);

  const [on, setOn] = useState<Set<Channel>>(() => new Set(CHS));
  const [keyOnly, setKeyOnly] = useState(false);
  const [view, setView] = useState<"cal" | "list">("cal");
  const [lch, setLch] = useState<Channel | "all">("all");
  const [ym, setYm] = useState<[number, number]>(() => (inRange ? [T.getUTCFullYear(), T.getUTCMonth()] : [2026, 0]));
  const [sel, setSel] = useState(inRange ? today : "2026-01-01");
  const [openId, setOpenId] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);

  const [stats, setStats] = useState<Stats>({});
  const [mine, setMine] = useState<Record<string, number>>({});
  const [myReviews, setMyReviews] = useState<Record<string, string>>({});
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState(false);
  const [myAt, setMyAt] = useState<Record<string, string>>({});
  const [likes, setLikes] = useState<Record<string, number>>({});
  const [myLikes, setMyLikes] = useState<Record<string, string>>({});
  const [likeBusy, setLikeBusy] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [ptab, setPtab] = useState<"review" | "rating" | "like">("review");
  const [list, setList] = useState<ReviewList>(EMPTY_LIST);
  const [authState, setAuthState] = useState<AuthState>("load");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");

  const dlg = useRef<HTMLDialogElement>(null);
  const pdlg = useRef<HTMLDialogElement>(null);
  const sdlg = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    let alive = true;
    fetch("/api/ratings", { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then(
        (j: {
          signedIn: boolean;
          stats: Stats;
          likes?: Record<string, number>;
          mine: Record<string, number>;
          myReviews?: Record<string, string>;
          myAt?: Record<string, string>;
          myLikes?: Record<string, string>;
        }) => {
        if (!alive) return;
        setStats(j.stats);
        setLikes(j.likes ?? {});
        setMine(j.mine);
        setMyReviews(j.myReviews ?? {});
        setMyAt(j.myAt ?? {});
        setMyLikes(j.myLikes ?? {});
        setAuthState(j.signedIn ? "in" : "out");
        },
      )
      .catch(() => alive && setAuthState("err"));
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    const el = dlg.current;
    if (!el) return;
    if (openId && !el.open) el.showModal();
    if (!openId && el.open) el.close();
    setErr("");
  }, [openId]);

  useEffect(() => {
    const el = sdlg.current;
    if (!el) return;
    if (searchOpen && !el.open) el.showModal();
    if (!searchOpen && el.open) el.close();
  }, [searchOpen]);

  useEffect(() => {
    const el = pdlg.current;
    if (!el) return;
    if (profileOpen && !el.open) el.showModal();
    if (!profileOpen && el.open) el.close();
  }, [profileOpen]);

  /* 상세 창을 열면 그 작품 리뷰를 불러온다 */
  const openRef = useRef<string | null>(null);
  openRef.current = openId;
  async function loadReviews(id: string, offset = 0) {
    setList((l) => (l.id === id && offset ? { ...l, loading: true } : { ...EMPTY_LIST, id, loading: true }));
    try {
      const r = await fetch(`/api/reviews?dramaId=${encodeURIComponent(id)}&offset=${offset}`, { cache: "no-store" });
      if (!r.ok) throw new Error();
      const j: { items: Review[]; next: number | null } = await r.json();
      if (openRef.current !== id) return;
      setList((l) => ({ id, items: offset && l.id === id ? [...l.items, ...j.items] : j.items, next: j.next, loading: false, failed: false }));
    } catch {
      if (openRef.current === id) setList((l) => ({ ...l, id, loading: false, failed: true }));
    }
  }
  const openDrama = openId ? DRAMAS.find((d) => d.id === openId) : undefined;
  const canReview = !!openDrama && isRateable(openDrama, today);
  useEffect(() => {
    if (openId && canReview) loadReviews(openId);
    else setList(EMPTY_LIST);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openId, canReview]);
  const savedReview = openId ? myReviews[openId] ?? "" : "";
  useEffect(() => {
    setDraft(savedReview);
    setEditing(false);
  }, [openId, savedReview]);

  const go = (y: number, m: number) => {
    let v = Math.max(YEARS[0] * 12, Math.min(YEARS[YEARS.length - 1] * 12 + 11, y * 12 + m));
    let ny = Math.floor(v / 12);
    if (!YEARS.includes(ny)) {
      /* 자료가 없는 해는 건너뛰기: 앞으로 가면 다음 해 1월, 뒤로 가면 이전 해 12월 */
      const fwd = v > ym[0] * 12 + ym[1];
      ny = fwd ? YEARS.find((x) => x > ny)! : [...YEARS].reverse().find((x) => x < ny)!;
      v = ny * 12 + (fwd ? 0 : 11);
    }
    const nm = v % 12;
    setYm([ny, nm]);
    const first = ky(new Date(Date.UTC(ny, nm, 1)));
    setSel(today.startsWith(first.slice(0, 7)) ? today : first);
  };

  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (dlg.current?.open) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA") return;
      if (e.key === "ArrowLeft") go(ym[0], ym[1] - 1);
      if (e.key === "ArrowRight") go(ym[0], ym[1] + 1);
    };
    window.addEventListener("keydown", h);
    return () => window.removeEventListener("keydown", h);
  });

  const login = () => signIn("twitter", { redirectTo: window.location.href });

  async function rate(d: Drama, n: number) {
    if (authState !== "in") return login();
    if (busy) return;
    const score = mine[d.id] === n ? 0 : n;
    if (score === 0 && myReviews[d.id] && !window.confirm("별점을 취소하면 내 리뷰도 함께 지워져요. 취소할까요?")) return;
    await save(d, { score });
  }

  async function saveReview(d: Drama, text: string) {
    if (authState !== "in") return login();
    if (!mine[d.id]) return setErr("리뷰를 남기려면 별점을 먼저 골라 주세요.");
    if (!cleanReview(text)) {
      if (!window.confirm("리뷰를 삭제하면 별점도 함께 지워져요. 삭제할까요?")) return;
      return save(d, { score: 0 });
    }
    await save(d, { score: mine[d.id], review: cleanReview(text) });
  }

  async function save(d: Drama, payload: { score: number; review?: string }) {
    if (busy) return;
    const hadReview = !!myReviews[d.id];
    setBusy(true);
    setErr("");
    try {
      const r = await fetch("/api/ratings", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dramaId: d.id, ...payload }),
      });
      const j = await r.json();
      if (r.status === 401) {
        setAuthState("out");
        throw new Error("로그인이 만료됐어요. 다시 로그인해 주세요.");
      }
      if (!r.ok) throw new Error(j.error || "저장하지 못했어요");
      setStats((s) => {
        const c = { ...s };
        if (j.stat) c[d.id] = j.stat;
        else delete c[d.id];
        return c;
      });
      setMine((m) => {
        const c = { ...m };
        if (j.mine) c[d.id] = j.mine;
        else delete c[d.id];
        return c;
      });
      setMyReviews((m) => {
        const c = { ...m };
        if (j.review) c[d.id] = j.review;
        else delete c[d.id];
        return c;
      });
      setMyAt((m) => {
        const c = { ...m };
        if (j.at) c[d.id] = j.at;
        else delete c[d.id];
        return c;
      });
      if (payload.review !== undefined || hadReview || j.review) loadReviews(d.id);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "저장하지 못했어요");
    } finally {
      setBusy(false);
    }
  }

  async function toggleLike(d: Drama) {
    if (authState !== "in") return login();
    if (likeBusy) return;
    const liked = !myLikes[d.id];
    setLikeBusy(true);
    setErr("");
    try {
      const r = await fetch("/api/likes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ dramaId: d.id, liked }),
      });
      const j = await r.json();
      if (r.status === 401) {
        setAuthState("out");
        throw new Error("로그인이 만료됐어요. 다시 로그인해 주세요.");
      }
      if (!r.ok) throw new Error(j.error || "저장하지 못했어요");
      setLikes((m) => ({ ...m, [d.id]: j.n }));
      setMyLikes((m) => {
        const c = { ...m };
        if (j.liked && j.at) c[d.id] = j.at;
        else delete c[d.id];
        return c;
      });
    } catch (e) {
      setErr(e instanceof Error ? e.message : "저장하지 못했어요");
    } finally {
      setLikeBusy(false);
    }
  }

  /* ---------- 화면 데이터 ---------- */
  const vis = (a?: Entry[]) => (a ?? []).filter((o) => on.has(o.d.c) && (!keyOnly || o.f || o.l));
  const avg = (id: string) => stats[id]?.avg ?? 0;

  const tonight = (IDX[today] ?? []).filter((o) => on.has(o.d.c) && !o.d.u);
  const [y, m] = ym;
  const first = new Date(Date.UTC(y, m, 1));
  const lastDate = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const cells = Math.ceil((first.getUTCDay() + lastDate) / 7) * 7;
  const start = +first - first.getUTCDay() * DAY;
  const monthOnly = UPCOMING.filter((d) => d.q === "m" && on.has(d.c) && startYm(d)?.[0] === y && startYm(d)?.[1] === m);
  const dayList = vis(IDX[sel]);
  const selD = pd(sel);
  const open = openId ? DRAMAS.find((d) => d.id === openId) ?? null : null;

  const byTime = (at: Record<string, string>) => (ids: string[]) =>
    ids
      .map((id) => BYID.get(id))
      .filter((d): d is Drama => !!d)
      .sort((p, q) => (at[q.id] ?? "").localeCompare(at[p.id] ?? ""));
  const pReviews = byTime(myAt)(Object.keys(myReviews));
  const pRatings = byTime(myAt)(Object.keys(mine));
  const pLikes = byTime(myLikes)(Object.keys(myLikes));
  const pList = ptab === "review" ? pReviews : ptab === "rating" ? pRatings : pLikes;
  const pItem = (d: Drama) => {
    const at = ptab === "like" ? myLikes[d.id] : myAt[d.id];
    return (
      <li key={d.id}>
        <button className="pitem" style={cv(d.c)} onClick={() => setOpenId(d.id)}>
          <span className="pr1">
            <b>{d.t}</b>
            {at && <time dateTime={at}>{rdate(at)}</time>}
          </span>
          <span className="pm">
            {CH[d.c]} · {d.u ? "2027 신작" : `${d.s.slice(0, 4)} ${slot(d)}`}
            {ptab === "like" ? ` · ${status(d, today)}` : ""}
          </span>
          {ptab !== "like" && mine[d.id] ? (
            <span className="rs" role="img" aria-label={`${mine[d.id]}점`}>
              {"★".repeat(mine[d.id])}
              <i>{"★".repeat(5 - mine[d.id])}</i>
            </span>
          ) : null}
          {ptab === "review" && <span className="ptxt">{myReviews[d.id]}</span>}
        </button>
      </li>
    );
  };

  /* 방송사별 목록 */
  const yearList = DRAMAS.filter((d) => inYear(d, y)).sort((p, q) => p.s.localeCompare(q.s) || p.t.localeCompare(q.t));
  const listGroups = (lch === "all" ? CHS : [lch])
    .map((c) => ({ c, a: yearList.filter((d) => d.c === c) }))
    .filter((g) => g.a.length);
  const lItem = (d: Drama) => {
    const st = status(d, today);
    return (
      <li key={d.id}>
        <button className="litem" style={cv(d.c)} onClick={() => setOpenId(d.id)}>
          <span className="lt">
            <b>{d.t}</b>
            <span className={`st${st === "방영 중" ? " on" : st === "방영 예정" ? " up" : ""}`}>{st}</span>
          </span>
          <span className="lm">
            {d.u ? "2027 신작" : slot(d)} · {period(d)}
            {d.ep ? ` · ${d.ep}부작` : ""}
          </span>
          <span className="lg">
            {d.g} · {d.a}
          </span>
          <span className="lf">
            {avg(d.id) ? (
              <span className="sc">
                ★ {avg(d.id).toFixed(1)} <small>({stats[d.id].n}명)</small>
              </span>
            ) : (
              <small>{isRateable(d, today) ? "아직 별점 없음" : "방영 전"}</small>
            )}
            {stats[d.id]?.r ? <small>리뷰 {stats[d.id].r}</small> : null}
            {likes[d.id] ? (
              <span className={`lk2${myLikes[d.id] ? " me" : ""}`}>
                <HeartIcon on={!!myLikes[d.id]} />
                {likes[d.id]}
              </span>
            ) : null}
          </span>
        </button>
      </li>
    );
  };

  const results = searchOpen ? searchDramas(query) : [];

  const ranked = DRAMAS.filter((d) => on.has(d.c) && avg(d.id))
    .sort((p, q) => avg(q.id) - avg(p.id) || stats[q.id].n - stats[p.id].n)
    .slice(0, 8);

  const soonList = UPCOMING.filter((d) => on.has(d.c) && d.q !== "m" && d.q !== "n" && d.s >= today)
    .sort((p, q) => p.s.localeCompare(q.s))
    .slice(0, 6);
  const allGroups = [
    ...Array.from({ length: 12 }, (_, i) => ({ h: `${i + 1}월`, a: UPCOMING.filter((d) => on.has(d.c) && startYm(d)?.[1] === i) })),
    { h: "시기 미정", a: UPCOMING.filter((d) => on.has(d.c) && d.q === "n") },
  ].filter((g) => g.a.length);
  const shortDate = (d: Drama) => {
    if (d.q === "n") return "미정";
    if (d.q === "m") return `${Number(d.s.slice(5, 7))}월`;
    const s = pd(d.s);
    return `${s.getUTCMonth() + 1}.${s.getUTCDate()} ${W[s.getUTCDay()]}`;
  };

  const SCard = ({ d }: { d: Drama }) => (
    <button className="scard" style={cv(d.c)} onClick={() => setOpenId(d.id)}>
      <span className="row1">
        <span className="chtag">{CH[d.c]}</span>
        <span className={`q${d.q === "c" ? " ok" : ""}`}>{d.q === "c" ? "첫방 확정" : d.q === "w" ? "예정" : "시기만 공개"}</span>
      </span>
      <span className="date">{shortDate(d)}</span>
      <b>{d.t}</b>
      <span className="a">{d.a}</span>
    </button>
  );

  return (
    <>
      <header className="top">
        <div className="wrap">
          <nav className="nav">
            <div className="logo">
              <span className="tv" aria-hidden="true">
                <i />
              </span>
              드라마 달력
            </div>
            <div className="navr" role="group" aria-label="방송사 필터와 로그인">
              {CHS.map((c) => (
                <button
                  key={c}
                  className="fch"
                  style={cv(c)}
                  aria-pressed={on.has(c)}
                  onClick={() =>
                    setOn((s) => {
                      const n = new Set(s);
                      if (n.has(c)) n.delete(c);
                      else n.add(c);
                      return n.size ? n : s;
                    })
                  }
                >
                  {CH[c]}
                </button>
              ))}
              <button className="sbtn" aria-label="드라마 검색" onClick={() => setSearchOpen(true)}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
                  <circle cx="11" cy="11" r="7" />
                  <path d="M20 20l-4-4" />
                </svg>
              </button>
              {authState === "in" ? (
                <button className="xbtn" onClick={() => setProfileOpen(true)}>
                  <PersonIcon />내 프로필
                </button>
              ) : authState === "out" ? (
                <button className="xbtn" onClick={login}>
                  <XLogo />
                  X로 로그인
                </button>
              ) : null}
            </div>
          </nav>

          <div className="hero">
            <div className="hero-l">
              <p className="eyebrow">
                {T.getUTCMonth() + 1}월 {T.getUTCDate()}일 {W[T.getUTCDay()]}요일 · 오늘 밤{tonight.length ? ` ${tonight.length}편` : ""}
              </p>
              <h1 className="disp">
                오늘 밤엔
                <br />
                뭐 보지?
              </h1>
              <p className="lede">
                SBS · KBS2 · MBC · tvN · JTBC 미니시리즈와 주말극 {AIRED.length}편(2024 · 2026년), 2027년 공개 예정작 {UPCOMING.length}편을 한 달력에 모았어요.
              </p>
            </div>
            {tonight.length ? (
              <div className="tonight">
                {tonight.map((o) => (
                  <button key={o.d.id} className="tcard" style={cv(o.d.c)} onClick={() => setOpenId(o.d.id)}>
                    <span className="bar">
                      <span>{CH[o.d.c]}</span>
                      <span>{slot(o.d)}</span>
                    </span>
                    <span className="body" data-ch={CH[o.d.c]}>
                      <span className="time">{o.time ?? "밤"}</span>
                      <span className="t">{o.d.t}</span>
                      <span className="g">{o.d.g}</span>
                    </span>
                  </button>
                ))}
              </div>
            ) : (
              <p className="tonight-empty">오늘은 선택한 방송사의 미니시리즈·주말극 방송이 없어요. 달력에서 다른 날을 골라 보세요.</p>
            )}
          </div>
        </div>
      </header>

      <main className="main">
        <div className="wrap">
          <section className="calcard" aria-label={view === "cal" ? "달력" : "방송사별 드라마 목록"}>
            <div className="vtabs" role="group" aria-label="보기 방식">
              <button aria-pressed={view === "cal"} onClick={() => setView("cal")}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
                  <rect x="3.5" y="5" width="17" height="15" rx="2.5" />
                  <path d="M3.5 10h17M8 3v4M16 3v4" />
                </svg>
                달력
              </button>
              <button aria-pressed={view === "list"} onClick={() => setView("list")}>
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
                  <path d="M9 6h11M9 12h11M9 18h11" />
                  <circle cx="4.5" cy="6" r="1" fill="currentColor" />
                  <circle cx="4.5" cy="12" r="1" fill="currentColor" />
                  <circle cx="4.5" cy="18" r="1" fill="currentColor" />
                </svg>
                방송사별 목록
              </button>
            </div>
            {view === "list" ? (
              <div className="lview">
                <div className="mhead">
                  <h2 className="disp">{y}년 드라마</h2>
                  <div className="seg yrs" role="group" aria-label="연도">
                    {YEARS.map((yr) => (
                      <button key={yr} aria-pressed={y === yr} onClick={() => go(yr, m)}>
                        {yr}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="ltabs" role="group" aria-label="방송사">
                  <button aria-pressed={lch === "all"} onClick={() => setLch("all")}>
                    전체 <span>{yearList.length}</span>
                  </button>
                  {CHS.map((c) => (
                    <button key={c} style={cv(c)} aria-pressed={lch === c} onClick={() => setLch(c)}>
                      {CH[c]} <span>{yearList.filter((d) => d.c === c).length}</span>
                    </button>
                  ))}
                </div>
                {listGroups.length ? (
                  listGroups.map((g) => (
                    <div key={g.c} className="lgroup">
                      {lch === "all" && (
                        <h3 style={cv(g.c)}>
                          {CH[g.c]} <span>{g.a.length}편</span>
                        </h3>
                      )}
                      <ul className="lgrid">{g.a.map(lItem)}</ul>
                    </div>
                  ))
                ) : (
                  <p className="empty">이 해에는 이 방송사 작품이 없어요.</p>
                )}
                <p className="mnote">시작이나 종영이 그해에 걸친 작품을 모두 넣었어요. 일일드라마는 빠져 있어요.</p>
              </div>
            ) : (
              <>
            <div className="mhead">
              <button className="circ" aria-label="이전 달" disabled={y === YEARS[0] && m === 0} onClick={() => go(y, m - 1)}>
                ‹
              </button>
              <h2 className="disp">
                {y}년 {m + 1}월
              </h2>
              <div className="seg yrs" role="group" aria-label="연도">
                {YEARS.map((yr) => (
                  <button key={yr} aria-pressed={y === yr} onClick={() => go(yr, m)}>
                    {yr}
                  </button>
                ))}
              </div>
              <div className="seg" role="group" aria-label="표시 방식">
                <button aria-pressed={!keyOnly} onClick={() => setKeyOnly(false)}>
                  방송일 전체
                </button>
                <button aria-pressed={keyOnly} onClick={() => setKeyOnly(true)}>
                  첫방·종영만
                </button>
              </div>
              <button className="circ" aria-label="다음 달" disabled={y === YEARS[YEARS.length - 1] && m === 11} onClick={() => go(y, m + 1)}>
                ›
              </button>
            </div>
            <div className="wk">
              {[...W].map((w) => (
                <div key={w}>{w}</div>
              ))}
            </div>
            <div className="grid">
              {Array.from({ length: cells }, (_, i) => {
                const d = new Date(start + i * DAY);
                const k = ky(d);
                const a = vis(IDX[k]);
                const dow = d.getUTCDay();
                const cls = ["d", d.getUTCMonth() !== m && "out", dow === 0 && "sun", dow === 6 && "sat", k === today && "today", k === sel && "sel"]
                  .filter(Boolean)
                  .join(" ");
                const pick = () => {
                  if (d.getUTCMonth() !== m || d.getUTCFullYear() !== y) setYm([d.getUTCFullYear(), d.getUTCMonth()]);
                  setSel(k);
                };
                return (
                  <div
                    key={k}
                    className={cls}
                    role="button"
                    tabIndex={0}
                    aria-label={`${d.getUTCMonth() + 1}월 ${d.getUTCDate()}일, ${a.length}편`}
                    aria-pressed={k === sel}
                    onClick={() => {
                      pick();
                      if (window.innerWidth <= 760) document.getElementById("day")?.scrollIntoView({ block: "nearest", behavior: "smooth" });
                    }}
                    onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), pick())}
                  >
                    <span className="n">{d.getUTCDate()}</span>
                    <span className="dots" aria-hidden="true">
                      {a.map((o) => (
                        <i key={o.d.id} className={o.f || o.l ? "f" : ""} style={cv(o.d.c)} />
                      ))}
                    </span>
                    <span className="chips">
                      {a.slice(0, 4).map((o) => (
                        <span
                          key={o.d.id}
                          className={`chip${o.d.u ? " up" : ""}`}
                          style={cv(o.d.c)}
                          onClick={(e) => {
                            e.stopPropagation();
                            pick();
                            setOpenId(o.d.id);
                          }}
                        >
                          {o.f ? <span className="tag">첫</span> : o.l ? <span className="tag">끝</span> : null}
                          {o.d.t}
                        </span>
                      ))}
                      {a.length > 4 && <span className="more">+{a.length - 4}편</span>}
                    </span>
                  </div>
                );
              })}
            </div>
            {monthOnly.length > 0 && (
              <p className="mnote">
                이달 공개 예정(날짜 미정):{" "}
                {monthOnly.map((d, i) => (
                  <span key={d.id}>
                    {i > 0 && ", "}
                    <button className="lk" onClick={() => setOpenId(d.id)}>
                      {d.t}
                    </button>
                  </span>
                ))}
              </p>
            )}
            <div className="legend">
              <span>
                <span className="tag">첫</span>첫 방송
              </span>
              <span>
                <span className="tag">끝</span>최종회
              </span>
              <span>테두리 칸 = 2027 첫방 예정</span>
              <span>정규 방송 요일 기준 · 결방 미반영</span>
            </div>
              </>
            )}
          </section>

          <aside className="side">
            {view === "cal" && (
            <section className="daycard" id="day" aria-live="polite">
              <p className="eyebrow">
                {sel === today ? "오늘 · " : ""}방송 {dayList.length}편
              </p>
              <h3 className="disp">
                {selD.getUTCFullYear() !== T.getUTCFullYear() ? `${selD.getUTCFullYear()}년 ` : ""}
                {selD.getUTCMonth() + 1}월 {selD.getUTCDate()}일 {W[selD.getUTCDay()]}요일
              </h3>
              {dayList.length ? (
                <div className="dlist">
                  {dayList.map((o) => (
                    <button key={o.d.id} className="ditem" style={cv(o.d.c)} onClick={() => setOpenId(o.d.id)}>
                      <span className="time">{o.time ?? "밤"}</span>
                      <span className="tx">
                        <b>
                          {o.d.t}
                          {o.f ? <span className="badge">{o.d.u && o.d.q === "w" ? "첫방 예정" : "첫 방송"}</span> : o.l ? <span className="badge">최종회</span> : null}
                        </b>
                        <span className="g">
                          {CH[o.d.c]} · {o.d.g}
                          {avg(o.d.id) ? ` · ★${avg(o.d.id).toFixed(1)}` : ""}
                        </span>
                      </span>
                      <span className="dot" />
                    </button>
                  ))}
                </div>
              ) : (
                <p className="empty">이날은 선택한 방송사의 방송이 없어요.</p>
              )}
            </section>
            )}

            <section className="rankcard" aria-label="시청자 별점">
              <h3 className="disp">시청자 별점</h3>
              <p>X 계정당 한 표, 이름 없이 평균만 공개돼요.</p>
              {authState === "load" ? (
                <p className="empty">별점을 불러오는 중…</p>
              ) : authState === "err" ? (
                <p className="empty">별점 서버에 연결하지 못했어요.</p>
              ) : ranked.length ? (
                <ol className="rank">
                  {ranked.map((d, i) => (
                    <li key={d.id}>
                      <button style={cv(d.c)} onClick={() => setOpenId(d.id)}>
                        <span className="no">{i + 1}</span>
                        <span className="bar" />
                        <span className="tx">
                          <b>{d.t}</b>
                          <span className="g">
                            {CH[d.c]} · {stats[d.id].n}명
                          </span>
                        </span>
                        <span className="sc">★ {avg(d.id).toFixed(1)}</span>
                      </button>
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="empty">아직 별점이 없어요. 본 드라마를 눌러 첫 별점을 남겨 보세요.</p>
              )}
            </section>
          </aside>
        </div>
      </main>

      <section className="soon" aria-label="2027 공개 예정작">
        <div className="wrap">
          <div className="soon-h">
            <h2 className="disp">{y >= 2027 || today >= "2027-01-01" ? "곧 시작해요" : "2027년, 곧 시작해요"}</h2>
            <button className="textbtn" aria-expanded={showAll} onClick={() => setShowAll((v) => !v)}>
              {showAll ? "접기" : `공개 예정작 ${UPCOMING.length}편 전체 보기 →`}
            </button>
          </div>
          {soonList.length > 0 && (
            <div className="sgrid">
              {soonList.map((d) => (
                <SCard key={d.id} d={d} />
              ))}
            </div>
          )}
          {showAll && (
            <div className="sall">
              {allGroups.map((g) => (
                <div key={g.h}>
                  <h3>{g.h}</h3>
                  <div className="sgrid">
                    {g.a.map((d) => (
                      <SCard key={d.id} d={d} />
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      <footer className="foot">
        <div className="wrap">
          <p>
            <b>제외한 일일드라마</b> — KBS1 마리와 별난 아빠들 · 기쁜 우리 좋은 날 · 엄마가 미쳤어요 / KBS2 친밀한 리플리 · 붉은 진주 · 욕망의 덫 ·
            금지된 여자(2027) / MBC 첫 번째 남자 · 가족관계증명서
          </p>
          <p>
            <b>2024년 제외작</b> — 일일드라마 KBS2 우아한 제국 · 피도 눈물도 없이 · 스캔들 · 신데렐라 게임 / MBC 세 번째 결혼 · 용감무쌍 용수정 · 친절한 선주씨,
            그리고 1~2회짜리 단막극. 2025년 방영작은 아직 넣지 않았어요.
          </p>
          <p>
            <b>JTBC</b> — 새로 만든 미니시리즈만 넣었어요. 예전 작품을 다시 편성한 경우(2026년 조선혼담공작소 꽃파당)는 뺐어요.
          </p>
          <p>
            <b>표시 기준</b> — 정규 방송 요일로 날짜를 채웠어요(결방·연속 편성 미반영). 방영 중인 작품의 종영일은 예정일이고, 2027년 신작은 첫 방송일만
            표시해요. &apos;확정&apos;이 아닌 날짜는 DramaWiki 예정 목록 기준이라 바뀔 수 있어요.
          </p>
          <p>
            <b>별점과 개인정보</b> — X 로그인은 1인 1표 확인에만 써요. 계정 ID는 되돌릴 수 없는 해시로 바꿔 저장하고, 아이디·이름·프로필 사진은 저장하지 않아요. 리뷰(최대 500자)도 작성자 표시 없이 공개돼요.
          </p>
          <p>2026년 12월 12일 기준 · 자료: 방송사 보도자료, 연예 매체, DramaWiki 편성 목록</p>
        </div>
      </footer>

      <dialog ref={dlg} aria-labelledby="dt" onClose={() => setOpenId(null)} onClick={(e) => e.target === dlg.current && setOpenId(null)}>
        {open && (
          <div>
            <div className="dh" style={cv(open.c)}>
              <small>
                {CH[open.c]} · {open.u ? "2027 신작" : slot(open)} · {open.g}
              </small>
              <h3 id="dt" className="disp">
                {open.t}
              </h3>
              <div className="pills">
                <span className="pill">{status(open, today)}</span>
                {open.ep ? <span className="pill dim">{open.ep}부작</span> : null}
                {authState !== "err" && (
                  <button
                    className="likebtn"
                    aria-pressed={!!myLikes[open.id]}
                    aria-label={myLikes[open.id] ? "좋아요 취소" : "좋아요"}
                    disabled={likeBusy || authState === "load"}
                    onClick={() => toggleLike(open)}
                  >
                    <HeartIcon on={!!myLikes[open.id]} />
                    좋아요 {likes[open.id] ?? 0}
                  </button>
                )}
              </div>
              <button className="close" aria-label="닫기" onClick={() => setOpenId(null)}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            </div>
            <div className="db">
              <dl>
                <dt>{open.u ? "방송 시기" : "방영 기간"}</dt>
                <dd>
                  {open.u
                    ? open.q === "c"
                      ? `${fmt(open.s)} 첫 방송`
                      : open.q === "w"
                        ? `${fmt(open.s)} 첫 방송 예정`
                        : open.q === "m"
                          ? `${open.s.slice(0, 4)}년 ${Number(open.s.slice(5, 7))}월 중 예정`
                          : "2027년 방송 예정 · 시기 미정"
                    : `${fmt(open.s)} – ${open.e ? fmt(open.e) + (open.x ? " 예정" : "") : "미정"}`}
                </dd>
                <dt>편성</dt>
                <dd>{open.tm}</dd>
                <dt>출연</dt>
                <dd>{open.a}</dd>
              </dl>
              <p>{open.d}</p>
              {open.n && <p className="nt">{open.n}</p>}
              {open.q === "w" && <p className="nt">첫 방송일은 DramaWiki 예정 목록 기준이라 공식 발표 전에 바뀔 수 있어요.</p>}

              <div className="rate">
                <div className="avgrow">
                  <div>
                    <div className="lbl">시청자 평균</div>
                    {avg(open.id) ? <div className="avg">★ {avg(open.id).toFixed(1)}</div> : <div className="none">아직 별점이 없어요</div>}
                  </div>
                  {avg(open.id) ? <span className="cnt">{stats[open.id].n}명 참여</span> : null}
                </div>
                {!isRateable(open, today) ? (
                  <>
                    <span className="hint">방영이 시작되면 별점을 남길 수 있어요. 기대되면 좋아요를 눌러 두세요.</span>
                    {err && <p className="err">{err}</p>}
                  </>
                ) : authState === "err" ? (
                  <span className="hint">별점 서버에 연결하지 못했어요.</span>
                ) : (
                  <>
                    <div>
                      <div className="lbl" style={{ color: "#fff", fontSize: 14, marginBottom: 8 }}>
                        내 별점
                      </div>
                      <div className="stars" role="group" aria-label="내 별점">
                        {[1, 2, 3, 4, 5].map((n) => (
                          <button
                            key={n}
                            aria-label={`${n}점`}
                            aria-pressed={mine[open.id] === n}
                            disabled={busy || authState === "load"}
                            onClick={() => rate(open, n)}
                          >
                            <svg viewBox="0 0 24 24" aria-hidden="true">
                              <path
                                fill={n <= (mine[open.id] ?? 0) ? "#FFD60A" : "#3A3A44"}
                                d="M12 2.8l2.8 5.9 6.4.8-4.7 4.4 1.2 6.3L12 17.1l-5.7 3.1 1.2-6.3L2.8 9.5l6.4-.8z"
                              />
                            </svg>
                          </button>
                        ))}
                      </div>
                    </div>
                    <span className="hint">
                      {authState === "in"
                        ? mine[open.id]
                          ? `내 별점 ${mine[open.id]}점 · 같은 별을 다시 누르면 취소돼요`
                          : "별을 눌러 평가해 주세요"
                        : "별을 누르면 X 로그인으로 이동해요 · 로그인하면 리뷰도 쓸 수 있어요"}
                    </span>
                    {authState === "in" &&
                      (myReviews[open.id] && !editing ? (
                        /* 이미 리뷰를 남겼으면 입력칸 대신 내 리뷰와 수정·삭제 버튼만 */
                        <div className="rv">
                          <div className="lbl">내 리뷰</div>
                          <p className="myrv">{myReviews[open.id]}</p>
                          <div className="rvbar">
                            <span className="cnt" />
                            <button className="ghostbtn" disabled={busy} onClick={() => saveReview(open, "")}>
                              삭제
                            </button>
                            <button className="savebtn" disabled={busy} onClick={() => setEditing(true)}>
                              수정
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="rv">
                          <label className="lbl" htmlFor="rvt">
                            {editing ? "리뷰 수정" : "리뷰 쓰기"} <span>(최대 {REVIEW_MAX}자)</span>
                          </label>
                          <textarea
                            id="rvt"
                            rows={4}
                            value={draft}
                            autoFocus={editing}
                            disabled={busy || !mine[open.id]}
                            placeholder={mine[open.id] ? "이 드라마 어땠어요? 스포일러는 조심해 주세요." : "별점을 먼저 고르면 리뷰를 쓸 수 있어요."}
                            onChange={(e) => setDraft(clip(e.target.value))}
                          />
                          <div className="rvbar">
                            <span className="cnt">
                              {charLen(draft)} / {REVIEW_MAX}
                            </span>
                            {editing && (
                              <button
                                className="ghostbtn"
                                disabled={busy}
                                onClick={() => {
                                  setDraft(myReviews[open.id] ?? "");
                                  setEditing(false);
                                }}
                              >
                                취소
                              </button>
                            )}
                            <button
                              className="savebtn"
                              disabled={busy || !mine[open.id] || !cleanReview(draft) || cleanReview(draft) === (myReviews[open.id] ?? "")}
                              onClick={() => saveReview(open, draft)}
                            >
                              {editing ? "저장" : "리뷰 등록"}
                            </button>
                          </div>
                        </div>
                      ))}
                    {err && <p className="err">{err}</p>}
                  </>
                )}
                <div className="foot2">
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
                    <rect x="4" y="10" width="16" height="11" rx="2" />
                    <path d="M8 10V7a4 4 0 0 1 8 0v3" />
                  </svg>
                  {authState === "in" ? "X로 로그인됨 · 별점과 리뷰는 이름 없이 공개돼요 · 리뷰를 지우면 별점도 지워져요" : "X 계정당 한 표 · 이름은 저장하지 않아요"}
                </div>
              </div>

              {canReview && authState !== "err" && (
                <section className="rvlist" aria-label="시청자 리뷰">
                  <h4>
                    시청자 리뷰 <span>{stats[open.id]?.r ?? list.items.length}</span>
                  </h4>
                  {list.items.length ? (
                    <ul>
                      {list.items.map((r, i) => (
                        <li key={`${r.at}-${i}`} className={r.mine ? "me" : undefined}>
                          <div className="rh">
                            <span className="rs" role="img" aria-label={`${r.score}점`}>
                              {"★".repeat(r.score)}
                              <i>{"★".repeat(5 - r.score)}</i>
                            </span>
                            {r.mine && <span className="metag">내 리뷰</span>}
                            <time dateTime={r.at}>{rdate(r.at)}</time>
                          </div>
                          <p>{r.text}</p>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="empty">
                      {list.loading ? "불러오는 중…" : list.failed ? "리뷰를 불러오지 못했어요." : "아직 리뷰가 없어요. 첫 리뷰를 남겨 보세요."}
                    </p>
                  )}
                  {list.next !== null && (
                    <button className="more" disabled={list.loading} onClick={() => loadReviews(open.id, list.next ?? 0)}>
                      {list.loading ? "불러오는 중…" : "리뷰 더 보기"}
                    </button>
                  )}
                </section>
              )}
            </div>
          </div>
        )}
      </dialog>

      <dialog
        ref={sdlg}
        className="sdlg"
        aria-label="드라마 검색"
        onClose={() => setSearchOpen(false)}
        onClick={(e) => e.target === sdlg.current && setSearchOpen(false)}
      >
        {searchOpen && (
          <div>
            <div className="sh">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
                <circle cx="11" cy="11" r="7" />
                <path d="M20 20l-4-4" />
              </svg>
              <input
                type="search"
                autoFocus
                value={query}
                maxLength={40}
                aria-label="제목, 배우, 장르로 검색"
                placeholder="제목, 배우, 장르 (초성도 돼요)"
                onChange={(e) => setQuery(e.target.value)}
              />
              <button className="close" aria-label="닫기" onClick={() => setSearchOpen(false)}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
            </div>
            <div className="sb">
              {!norm(query) ? (
                <div className="shint">
                  <p>예: 눈물의 여왕 · ㄴㅁㅇㅇㅇ · 박서준 · 사극 · JTBC 2026</p>
                  <div className="schips">
                    {["로맨틱 코미디", "사극", "스릴러", "JTBC", "2027"].map((w) => (
                      <button key={w} onClick={() => setQuery(w)}>
                        {w}
                      </button>
                    ))}
                  </div>
                </div>
              ) : results.length ? (
                <>
                  <p className="scount" aria-live="polite">
                    {results.length === 40 ? "40편 이상" : `${results.length}편`} 찾았어요
                  </p>
                  <ul className="slist">
                    {results.map((d) => (
                      <li key={d.id}>
                        <button className="sitem" style={cv(d.c)} onClick={() => setOpenId(d.id)}>
                          <span className="lt">
                            <b>{d.t}</b>
                            <span className="st">{status(d, today)}</span>
                          </span>
                          <span className="lm">
                            {CH[d.c]} · {d.u ? "2027 신작" : slot(d)} · {period(d)}
                          </span>
                          <span className="lg">
                            {d.g} · {d.a}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </>
              ) : (
                <p className="sempty" aria-live="polite">
                  &lsquo;{query}&rsquo;에 맞는 드라마가 없어요. 다른 제목이나 배우 이름으로 찾아보세요.
                </p>
              )}
            </div>
          </div>
        )}
      </dialog>

      <dialog
        ref={pdlg}
        className="pdlg"
        aria-labelledby="pt"
        onClose={() => setProfileOpen(false)}
        onClick={(e) => e.target === pdlg.current && setProfileOpen(false)}
      >
        {profileOpen && (
          <div>
            <div className="ph">
              <div className="pid">
                <span className="avatar" aria-hidden="true">
                  <PersonIcon />
                </span>
                <div>
                  <small>익명 시청자 · X로 로그인됨</small>
                  <h3 id="pt" className="disp">
                    내 프로필
                  </h3>
                </div>
              </div>
              <button className="close" aria-label="닫기" onClick={() => setProfileOpen(false)}>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" aria-hidden="true">
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </button>
              <div className="ptabs" role="group" aria-label="내 기록">
                {(
                  [
                    ["review", "리뷰", pReviews.length],
                    ["rating", "별점", pRatings.length],
                    ["like", "좋아요", pLikes.length],
                  ] as const
                ).map(([k, label, n]) => (
                  <button key={k} aria-pressed={ptab === k} onClick={() => setPtab(k)}>
                    <b>{n}</b>
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div className="pb">
              {pList.length ? (
                <ul className="plist">{pList.map(pItem)}</ul>
              ) : (
                <p className="empty">
                  {ptab === "review"
                    ? "아직 남긴 리뷰가 없어요. 본 드라마를 눌러 별점과 리뷰를 남겨 보세요."
                    : ptab === "rating"
                      ? "아직 별점을 준 드라마가 없어요."
                      : "하트를 누른 드라마가 여기에 모여요. 방영 예정작에도 누를 수 있어요."}
                </p>
              )}
              <div className="pfoot">
                <span>다른 사람에게는 이름 없이 보여요.</span>
                <button className="ghostbtn" onClick={() => signOut({ redirectTo: "/" })}>
                  로그아웃
                </button>
              </div>
            </div>
          </div>
        )}
      </dialog>
    </>
  );
}

function PersonIcon() {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true">
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21c0-4.4 3.6-7 8-7s8 2.6 8 7" />
    </svg>
  );
}

function HeartIcon({ on }: { on: boolean }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path
        d="M12 20.5s-7.5-4.6-9.3-9.2C1.5 8 3.6 4.5 7.1 4.5c2 0 3.5 1.1 4.9 2.9 1.4-1.8 2.9-2.9 4.9-2.9 3.5 0 5.6 3.5 4.4 6.8-1.8 4.6-9.3 9.2-9.3 9.2z"
        fill={on ? "currentColor" : "none"}
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function XLogo() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path fill="currentColor" d="M18.2 2.3h3.3l-7.2 8.2 8.5 11.2h-6.6l-5.2-6.8-6 6.8H1.7l7.7-8.8L1.3 2.3H8l4.7 6.2zm-1.1 17.5h1.8L7.1 4.1h-2z" />
    </svg>
  );
}
