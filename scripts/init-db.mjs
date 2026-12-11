import { readFileSync } from "node:fs";
import postgres from "postgres";

if (!process.env.DATABASE_URL) {
  console.error("DATABASE_URL이 없어요. .env.local을 확인하세요.");
  process.exit(1);
}
const sql = postgres(process.env.DATABASE_URL, { prepare: false, max: 1 });
const ddl = readFileSync(new URL("./schema.sql", import.meta.url), "utf8");
await sql.unsafe(ddl);
console.log("ratings·likes 테이블(별점·리뷰·좋아요) 준비 완료");
await sql.end();
