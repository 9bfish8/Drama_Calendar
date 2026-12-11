-- 별점·리뷰·좋아요 테이블: X 계정 ID는 저장하지 않고, 서버 비밀값으로 만든 해시(voter)만 저장한다.
-- (voter, drama_id)가 기본키라서 한 계정은 작품마다 별점 하나, 리뷰 하나만 가진다.
-- 앱이 처음 DB에 접속할 때 이 내용을 자동으로 실행하므로 따로 돌리지 않아도 된다(npm run db:init으로 수동 실행 가능).
create table if not exists ratings (
  voter      char(64)    not null,
  drama_id   text        not null,
  score      smallint    not null check (score between 1 and 5),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (voter, drama_id)
);

create index if not exists ratings_drama_idx on ratings (drama_id);

-- 리뷰 (최대 500자, 별점에 딸려 있음)
alter table ratings add column if not exists review text check (review is null or char_length(review) between 1 and 500);
alter table ratings add column if not exists reviewed_at timestamptz;
create index if not exists ratings_review_idx on ratings (drama_id, reviewed_at desc) where review is not null;

-- 좋아요 (방영 예정작 포함 모든 작품, 계정당 작품마다 하나)
create table if not exists likes (
  voter      char(64)    not null,
  drama_id   text        not null,
  created_at timestamptz not null default now(),
  primary key (voter, drama_id)
);
create index if not exists likes_drama_idx on likes (drama_id);
