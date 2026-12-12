# 2026–2027 드라마 달력

SBS · KBS2 · MBC · tvN · JTBC 드라마(일일드라마 제외)를 달력으로 보여주고, **X 계정으로 로그인해 익명으로 별점·리뷰(최대 500자)·좋아요**를 남기고 내 프로필에서 모아 보는 Next.js 앱입니다.

- Next.js 16 (App Router, TypeScript) · Auth.js v5 (X OAuth 2.0) · Postgres (`postgres` 드라이버, ORM 없음)
- 1인 1표: X 계정마다 작품당 한 표만 저장됩니다. 다시 누르면 덮어쓰고, 같은 별을 누르면 취소돼요.
- 익명: DB에는 X 계정 ID를 서버 비밀값으로 HMAC한 해시만 저장합니다. 아이디·이름·프로필 사진은 세션에도 DB에도 남기지 않아요.

## 폴더 구조

```
src/
  app/
    page.tsx                    달력 페이지
    api/auth/[...nextauth]/     X 로그인 (Auth.js)
    api/ratings/route.ts        GET 평균·내 별점·내 리뷰 / POST 별점·리뷰 저장·취소
    api/reviews/route.ts        GET 작품별 리뷰 목록 (최신순, 20개씩, 작성자 정보 없음)
    api/likes/route.ts          POST 좋아요 누르기·취소 (방영 예정작 포함)
  auth.ts                       Auth.js 설정 — 로그인 시 X ID → 해시로 바꾸고 원본은 버림
  components/Calendar.tsx       달력·라인업·별점 순위·타임라인 UI
  data/dramas.ts                드라마 데이터 (id는 별점 키라서 바꾸면 안 됨)
  lib/db.ts · voter.ts · schedule.ts
scripts/
  schema.sql                    ratings(별점·리뷰), likes(좋아요) 테이블
  init-db.mjs                   테이블 생성 스크립트
```

## 1. X 앱 만들기

1. [X Developer Portal](https://developer.x.com)에서 Project와 App을 만듭니다.
2. App 설정 → **User authentication settings** → Set up
   - OAuth 2.0 켜기 · App 유형 **Web App**
   - App permissions: **Read**
   - Callback URI:
     - `http://localhost:3000/api/auth/callback/twitter` (로컬)
     - `https://<내 도메인>/api/auth/callback/twitter` (배포)
   - Website URL: 배포 주소
3. **Keys and tokens**에서 **OAuth 2.0 Client ID / Client Secret**을 복사합니다. API Key·Secret(OAuth 1.0a)이 아니에요.

> X 앱은 처음에 개발 모드로 시작해서, 공개 서비스로 쓰려면 접근 권한을 올려야 할 수 있어요. 개발자 포털의 안내를 확인하세요.

## 2. 데이터베이스

무료 Postgres(Neon, Supabase, Vercel Postgres 등)를 하나 만들고 연결 주소를 `DATABASE_URL`에 넣은 뒤:

```bash
npm run db:init        # 생략해도 돼요: 앱이 처음 DB에 접속할 때 테이블·컬럼을 자동으로 만들어요
```

## 3. 로컬 실행

```bash
cp .env.example .env.local   # 값 채우기
npm install
npm run dev                  # http://localhost:3000
```

| 변수 | 설명 |
|---|---|
| `AUTH_SECRET` | 세션 암호화 키. `npx auth secret` 또는 `openssl rand -base64 32` |
| `AUTH_TWITTER_ID` / `AUTH_TWITTER_SECRET` | X OAuth 2.0 Client ID / Secret |
| `DATABASE_URL` | Postgres 연결 주소 |
| `VOTER_HASH_SECRET` | 투표자 해시용 비밀값. **한 번 정하면 절대 바꾸지 마세요.** 바꾸면 기존 표와 연결이 끊겨 같은 사람이 다시 투표할 수 있어요. |

## 4. Vercel 배포

1. 이 폴더를 GitHub 저장소로 올리고 Vercel에서 Import
2. Environment Variables에 위 5개 값을 등록 (Vercel에서는 `AUTH_TRUST_HOST`를 따로 안 넣어도 됩니다. 다른 호스팅이면 `AUTH_TRUST_HOST=true` 추가)
3. 배포 후 받은 도메인으로 X 앱의 Callback URI · Website URL을 갱신

## 데이터 수정

`src/data/dramas.ts`를 고치면 됩니다. 필드 설명은 `src/data/types.ts`에 있어요.

- 새 작품은 겹치지 않는 `id`를 새로 붙이세요. **기존 `id`는 바꾸지 마세요** — 별점이 id로 저장돼 있어요.
- 2027 신작(`u: true`)은 첫 방송일이 지나면 자동으로 별점을 받기 시작해요. 방영이 확정되면 `u`를 지우고 `w`(방송 요일)와 `e`(종영일)를 채우면 달력에 매주 표시돼요.
- `q: "w"` 날짜는 DramaWiki 예정 목록 기준이라, 공식 발표가 나오면 `q: "c"`로 바꿔 주세요.

## 알아둘 한계

- **부계정**: 1표는 X 계정 단위라서, 한 사람이 X 계정을 여러 개 가지고 있으면 계정 수만큼 투표할 수 있어요. 막으려면 가입한 지 얼마 안 된 계정을 거르는 식의 추가 조건이 필요해요(X API 사용 등급에 따라 가능 여부가 달라요).
- **리뷰 관리 기능 없음**: 신고·숨김 기능이 없어요. 문제 리뷰는 DB에서 `update ratings set review = null, reviewed_at = null where drama_id = '...' and review like '...';`처럼 직접 지워야 해요.
- **요청 제한 없음**: 별점·리뷰 API에 rate limit이 없어요. 트래픽이 생기면 Vercel Firewall이나 Upstash Ratelimit 같은 것을 붙이는 걸 권장해요.
- **달력 날짜**: 정규 방송 요일로 채운 값이라 결방·연속 방송은 반영되지 않아요.
