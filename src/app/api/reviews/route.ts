import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { sql as ready } from "@/lib/db";
import { BY_ID } from "@/lib/schedule";

export const dynamic = "force-dynamic";

const PAGE = 20;

/**
 * 작품 리뷰 목록 (최신순): GET /api/reviews?dramaId=...&offset=0
 * 작성자 정보는 내보내지 않고, 내가 쓴 리뷰인지만 알려 준다.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const drama = BY_ID.get(url.searchParams.get("dramaId") ?? "");
  if (!drama) return NextResponse.json({ error: "없는 작품이에요" }, { status: 400 });
  const offset = Math.min(Math.max(Number.parseInt(url.searchParams.get("offset") ?? "0", 10) || 0, 0), 10_000);

  const session = await auth();
  const voter = session?.voter ?? "";
  const sql = await ready();
  const rows = await sql<{ score: number; review: string; at: Date; mine: boolean }[]>`
    select score, review, reviewed_at as at, voter = ${voter} as mine
    from ratings
    where drama_id = ${drama.id} and review is not null
    order by reviewed_at desc, voter
    limit ${PAGE + 1} offset ${offset}`;

  const items = rows.slice(0, PAGE).map((r) => ({ score: r.score, text: r.review, at: r.at.toISOString(), mine: r.mine }));
  return NextResponse.json(
    { items, next: rows.length > PAGE ? offset + PAGE : null },
    { headers: { "Cache-Control": "no-store" } },
  );
}
