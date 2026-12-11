import postgres from "postgres";

type Sql = ReturnType<typeof postgres>;
const g = globalThis as unknown as { __sql?: Sql; __schema?: Promise<void> };

/** 서버리스 환경에서 연결을 재사용하도록 지연 생성 */
export function db(): Sql {
  if (!g.__sql) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error("DATABASE_URL is not set");
    // prepare:false — Supabase·Neon 풀러(pgbouncer) 호환
    g.__sql = postgres(url, { prepare: false, max: 3, idle_timeout: 20, onnotice: () => {} });
  }
  return g.__sql;
}

/* scripts/schema.sql과 같은 내용. 모두 if not exists라서 여러 번 실행해도 안전하다 */
const SCHEMA = `
create table if not exists ratings (
  voter char(64) not null, drama_id text not null,
  score smallint not null check (score between 1 and 5),
  created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
  primary key (voter, drama_id));
create index if not exists ratings_drama_idx on ratings (drama_id);
alter table ratings add column if not exists review text check (review is null or char_length(review) between 1 and 500);
alter table ratings add column if not exists reviewed_at timestamptz;
create index if not exists ratings_review_idx on ratings (drama_id, reviewed_at desc) where review is not null;
create table if not exists likes (
  voter char(64) not null, drama_id text not null,
  created_at timestamptz not null default now(),
  primary key (voter, drama_id));
create index if not exists likes_drama_idx on likes (drama_id);
`;

/** 테이블·컬럼이 없으면 만든 뒤 연결을 돌려준다 (서버 인스턴스마다 한 번만 실행) */
export async function sql(): Promise<Sql> {
  const s = db();
  g.__schema ??= s.unsafe(SCHEMA).then(
    () => undefined,
    (e) => {
      g.__schema = undefined; // 실패하면 다음 요청에서 다시 시도
      throw e;
    },
  );
  await g.__schema;
  return s;
}
