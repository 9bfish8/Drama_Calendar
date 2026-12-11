import { NextResponse } from "next/server";
import { auth } from "@/auth";
import { sql as ready } from "@/lib/db";
import { BY_ID } from "@/lib/schedule";

export const dynamic = "force-dynamic";

/** 좋아요 누르기/취소: { dramaId, liked } — 방영 예정작에도 누를 수 있다 */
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
  const { dramaId, liked } = (body ?? {}) as { dramaId?: unknown; liked?: unknown };
  const drama = typeof dramaId === "string" ? BY_ID.get(dramaId) : undefined;
  if (!drama) return NextResponse.json({ error: "없는 작품이에요" }, { status: 400 });
  if (typeof liked !== "boolean") return NextResponse.json({ error: "잘못된 요청이에요" }, { status: 400 });

  const sql = await ready();
  let at: string | null = null;
  if (liked) {
    await sql`insert into likes (voter, drama_id) values (${voter}, ${drama.id}) on conflict do nothing`;
    const [r] = await sql<{ at: Date }[]>`select created_at as at from likes where voter = ${voter} and drama_id = ${drama.id}`;
    at = r?.at.toISOString() ?? null;
  } else {
    await sql`delete from likes where voter = ${voter} and drama_id = ${drama.id}`;
  }
  const [{ n }] = await sql<{ n: number }[]>`select count(*)::int as n from likes where drama_id = ${drama.id}`;
  return NextResponse.json({ dramaId: drama.id, liked, n, at });
}
