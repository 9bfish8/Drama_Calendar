import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { db } from "@/lib/db";
import { BY_ID, isRateable } from "@/lib/schedule";

export const dynamic = "force-dynamic";

type Stats = Record<string, { avg: number; n: number }>;

async function allStats(): Promise<Stats> {
  const rows = await db()<{ drama_id: string; avg: number; n: number }[]>`
    select drama_id, round(avg(score)::numeric, 2)::float8 as avg, count(*)::int as n
    from ratings group by drama_id`;
  const out: Stats = {};
  for (const r of rows) out[r.drama_id] = { avg: r.avg, n: r.n };
  return out;
}

async function myRatings(voter: string): Promise<Record<string, number>> {
  const rows = await db()<{ drama_id: string; score: number }[]>`
    select drama_id, score from ratings where voter = ${voter}`;
  return Object.fromEntries(rows.map((r) => [r.drama_id, r.score]));
}

/** 전체 평균 + (로그인했다면) 내 별점 */
export async function GET() {
  const session = await auth();
  const voter = session?.voter;
  const [stats, mine] = await Promise.all([allStats(), voter ? myRatings(voter) : {}]);
  return NextResponse.json({ signedIn: !!voter, stats, mine }, { headers: { "Cache-Control": "no-store" } });
}

/** 별점 저장: { dramaId, score } — score 0이면 취소 */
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
  const { dramaId, score } = (body ?? {}) as { dramaId?: unknown; score?: unknown };
  const drama = typeof dramaId === "string" ? BY_ID.get(dramaId) : undefined;
  if (!drama) return NextResponse.json({ error: "없는 작품이에요" }, { status: 400 });
  if (!isRateable(drama)) return NextResponse.json({ error: "아직 방영 전인 작품이에요" }, { status: 400 });
  if (typeof score !== "number" || !Number.isInteger(score) || score < 0 || score > 5) {
    return NextResponse.json({ error: "별점은 1~5점이에요" }, { status: 400 });
  }

  const sql = db();
  if (score === 0) {
    await sql`delete from ratings where voter = ${voter} and drama_id = ${drama.id}`;
  } else {
    await sql`
      insert into ratings (voter, drama_id, score) values (${voter}, ${drama.id}, ${score})
      on conflict (voter, drama_id) do update set score = excluded.score, updated_at = now()`;
  }

  const [row] = await sql<{ avg: number | null; n: number }[]>`
    select round(avg(score)::numeric, 2)::float8 as avg, count(*)::int as n
    from ratings where drama_id = ${drama.id}`;
  return NextResponse.json({
    dramaId: drama.id,
    stat: row && row.n ? { avg: row.avg ?? 0, n: row.n } : null,
    mine: score || null,
  });
}
