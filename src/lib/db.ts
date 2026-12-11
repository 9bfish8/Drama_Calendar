import postgres from "postgres";

type Sql = ReturnType<typeof postgres>;
const g = globalThis as unknown as { __sql?: Sql };

/** 서버리스 환경에서 연결을 재사용하도록 지연 생성 */
export function db(): Sql {
  if (!g.__sql) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set");
    // prepare:false — Supabase·Neon 풀러(pgbouncer) 호환
    g.__sql = postgres(url, { prepare: false, max: 3, idle_timeout: 20 });
  }
  return g.__sql;
}
