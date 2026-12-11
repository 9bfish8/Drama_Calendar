import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { sql as ready } from "@/lib/db";
import { REVIEW_MAX, charLen, cleanReview } from "@/lib/review";
import { BY_ID, isRateable } from "@/lib/schedule";

export const dynamic = "force-dynamic";

/** avg: 평균 별점, n: 별점 수, r: 리뷰 수 */
type Stat = { avg: number; n: number; r: number };
type Stats = Record<string, Stat>;
type Sql = Awaited<ReturnType<typeof ready>>;

async function allStats(sql: Sql): Promise<Stats> {
  const rows = await sql<({ drama_id: string } & Stat)[]>`
    select drama_id, round(avg(score)::numeric, 2)::float8 as avg, count(*)::int as n, count(review)::int as r
    from ratings group by drama_id`;
  const out: Stats = {};
  for (const r of rows) out[r.drama_id] = { avg: r.avg, n: r.n, r: r.r };
  return out;
}

async function likeCounts(sql: Sql): Promise<Record<string, number>> {
  const rows = await sql<{ drama_id: string; n: number }[]>`select drama_id, count(*)::int as n from likes group by drama_id`;
  return Object.fromEntries(rows.map((r) => [r.drama_id, r.n]));
}

/** 내 기록. at: 리뷰를 쓴 시각(없으면 별점을 준 시각), likes: 작품 id → 좋아요 누른 시각 */
async function mine(sql: Sql, voter: string) {
  const [rows, lk] = await Promise.all([
    sql<{ drama_id: string; score: number; review: string | null; at: Date }[]>`
      select drama_id, score, review, coalesce(reviewed_at, updated_at) as at from ratings where voter = ${voter}`,
    sql<{ drama_id: string; at: Date }[]>`select drama_id, created_at as at from likes where voter = ${voter}`,
  ]);
  const scores: Record<string, number> = {};
  const reviews: Record<string, string> = {};
  const at: Record<string, string> = {};
  const likes: Record<string, string> = {};
  for (const r of rows) {
    scores[r.drama_id] = r.score;
    at[r.drama_id] = r.at.toISOString();
    if (r.review) reviews[r.drama_id] = r.review;
  }
  for (const r of lk) likes[r.drama_id] = r.at.toISOString();
  return { scores, reviews, at, likes };
}

/** 전체 평균 + (로그인했다면) 내 별점·리뷰 */
export async function GET() {
  const session = await auth();
  const voter = session?.voter;
  const sql = await ready();
  const [stats, likes, my] = await Promise.all([
    allStats(sql),
    likeCounts(sql),
    voter ? mine(sql, voter) : { scores: {}, reviews: {}, at: {}, likes: {} },
  ]);
  return NextResponse.json(
    { signedIn: !!voter, stats, likes, mine: my.scores, myReviews: my.reviews, myAt: my.at, myLikes: my.likes },
    { headers: { "Cache-Control": "no-store" } },
  );
}

/**
 * 별점·리뷰 저장: { dramaId, score, review? }
 * - score 0이면 별점과 리뷰를 함께 삭제
 * - review가 없으면(undefined) 기존 리뷰 유지, 빈 문자열이면 리뷰만 삭제
 */
export async function POST(req: Request) {
  const session = await auth();
  const voter = session?.voter;
  if (!voter) return NextResponse.json({ error: "로그인이 필요해요" }, { status: 401 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "잘못된 요청이에요" }, { status: 400 });
  }
  const { dramaId, score, review } = (body ?? {}) as { dramaId?: unknown; score?: unknown; review?: unknown };
  const drama = typeof dramaId === "string" ? BY_ID.get(dramaId) : undefined;
  if (!drama) return NextResponse.json({ error: "없는 작품이에요" }, { status: 400 });
  if (!isRateable(drama)) return NextResponse.json({ error: "아직 방영 전인 작품이에요" }, { status: 400 });
  if (typeof score !== "number" || !Number.isInteger(score) || score < 0 || score > 5) {
    return NextResponse.json({ error: "별점은 1~5점이에요" }, { status: 400 });
  }
  if (review !== undefined && typeof review !== "string") {
    return NextResponse.json({ error: "리뷰 형식이 잘못됐어요" }, { status: 400 });
  }
  const text = typeof review === "string" ? cleanReview(review) : undefined;
  if (text && charLen(text) > REVIEW_MAX) {
    return NextResponse.json({ error: `리뷰는 ${REVIEW_MAX}자까지 쓸 수 있어요` }, { status: 400 });
  }
  if (text && score === 0) return NextResponse.json({ error: "리뷰를 남기려면 별점을 먼저 골라 주세요" }, { status: 400 });

  const sql = await ready();
  let saved: { score: number; review: string | null; at: Date } | undefined;
  if (score === 0) {
    await sql`delete from ratings where voter = ${voter} and drama_id = ${drama.id}`;
  } else if (text === undefined) {
    [saved] = await sql<{ score: number; review: string | null; at: Date }[]>`
      insert into ratings (voter, drama_id, score) values (${voter}, ${drama.id}, ${score})
      on conflict (voter, drama_id) do update set score = excluded.score, updated_at = now()
      returning score, review, coalesce(reviewed_at, updated_at) as at`;
  } else {
    const rv = text || null;
    [saved] = await sql<{ score: number; review: string | null; at: Date }[]>`
      insert into ratings (voter, drama_id, score, review, reviewed_at)
      values (${voter}, ${drama.id}, ${score}, ${rv}, ${rv ? sql`now()` : null})
      on conflict (voter, drama_id) do update set
        score = excluded.score,
        review = excluded.review,
        reviewed_at = case
          when excluded.review is null then null
          when ratings.review is distinct from excluded.review then now()
          else ratings.reviewed_at end,
        updated_at = now()
      returning score, review, coalesce(reviewed_at, updated_at) as at`;
  }

  const [row] = await sql<{ avg: number | null; n: number; r: number }[]>`
    select round(avg(score)::numeric, 2)::float8 as avg, count(*)::int as n, count(review)::int as r
    from ratings where drama_id = ${drama.id}`;
  return NextResponse.json({
    dramaId: drama.id,
    stat: row && row.n ? { avg: row.avg ?? 0, n: row.n, r: row.r } : null,
    mine: saved?.score ?? null,
    review: saved?.review ?? null,
    at: saved ? saved.at.toISOString() : null,
  });
}
