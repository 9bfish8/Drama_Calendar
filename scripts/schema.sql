-- 별점 테이블: X 계정 ID는 저장하지 않고, 서버 비밀값으로 만든 해시(voter)만 저장한다.
-- (voter, drama_id)가 기본키라서 한 계정은 작품마다 한 표만 가진다.
create table if not exists ratings (
  voter      char(64)    not null,
  drama_id   text        not null,
  score      smallint    not null check (score between 1 and 5),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (voter, drama_id)
);

create index if not exists ratings_drama_idx on ratings (drama_id);
