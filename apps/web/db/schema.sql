-- patchbay hosted — Postgres schema (Neon).
-- Idempotent: safe to run on every deploy with `npm run db:migrate -w apps/web`.

create extension if not exists pgcrypto;

create table if not exists accounts (
  id                     uuid primary key default gen_random_uuid(),
  email                  text not null unique,
  -- free = signed in, nothing monitored. single = 1 endpoint, weekly.
  -- team = up to 10 endpoints, daily. enterprise = custom.
  plan                   text not null default 'free' check (plan in ('free','single','team','enterprise')),
  founding               boolean not null default false,
  -- Billing runs through Polar. Our account id is the customer's external_id there.
  polar_customer_id      text unique,
  polar_subscription_id  text,
  polar_status           text,
  created_at             timestamptz not null default now()
);

-- One-time sign-in links. Only the SHA-256 of the token is stored.
create table if not exists login_tokens (
  token_hash text primary key,
  email      text not null,
  ip         text,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  used_at    timestamptz
);
create index if not exists login_tokens_email_idx on login_tokens (email, created_at desc);

create table if not exists endpoints (
  id               uuid primary key default gen_random_uuid(),
  account_id       uuid not null references accounts(id) on delete cascade,
  url              text not null,
  -- AES-256-GCM ciphertext of the customer's bearer token (lib/hosted/crypto.ts).
  auth_token_enc   text,
  alerts_enabled   boolean not null default true,
  created_at       timestamptz not null default now(),
  last_scanned_at  timestamptz,
  last_manual_at   timestamptz,
  unique (account_id, url)
);
create index if not exists endpoints_due_idx on endpoints (last_scanned_at nulls first);

create table if not exists scans (
  id          uuid primary key default gen_random_uuid(),
  endpoint_id uuid not null references endpoints(id) on delete cascade,
  scanned_at  timestamptz not null default now(),
  trigger     text not null default 'schedule' check (trigger in ('schedule','manual','first')),
  ok          boolean not null,
  error       text,
  score       integer,
  grade       text,
  summary     jsonb,
  findings    jsonb,  -- [{id, severity, title, docsUrl, verification, fix}]
  tools       jsonb,  -- [{name, description, required[]}]
  -- What changed against the previous successful scan (lib/hosted/diff.ts).
  diff        jsonb,
  alerted     boolean not null default false
);
create index if not exists scans_endpoint_idx on scans (endpoint_id, scanned_at desc);

-- Added after the first release; `add column if not exists` keeps this idempotent.
-- Public status page and badge: off until the owner turns it on. The slug is random,
-- so the address cannot be guessed from the endpoint's URL.
alter table endpoints add column if not exists public_enabled boolean not null default false;
alter table endpoints add column if not exists public_slug    text unique;
-- Ids of the checks that ran in this scan, so a finding from a check that is new
-- since the last scan can be told apart from a regression.
alter table scans add column if not exists checks jsonb;

-- A customer says a finding is wrong. One open report per endpoint and finding.
create table if not exists finding_reports (
  id          uuid primary key default gen_random_uuid(),
  account_id  uuid not null references accounts(id) on delete cascade,
  endpoint_id uuid not null references endpoints(id) on delete cascade,
  scan_id     uuid references scans(id) on delete set null,
  finding_id  text not null,
  -- The finding as it was shown, so the report still makes sense after later scans.
  finding     jsonb not null,
  note        text not null default '',
  status      text not null default 'open' check (status in ('open','confirmed','rejected')),
  created_at  timestamptz not null default now(),
  unique (endpoint_id, finding_id)
);

-- The GitHub repository behind an endpoint (one per endpoint). We keep the
-- installation and repository ids, never an access token: tokens are minted
-- per scan and last an hour.
create table if not exists repos (
  id              uuid primary key default gen_random_uuid(),
  account_id      uuid not null references accounts(id) on delete cascade,
  endpoint_id     uuid not null unique references endpoints(id) on delete cascade,
  installation_id bigint not null,
  -- Null until the owner has picked one of the installation's repositories.
  github_repo_id  bigint,
  full_name       text,
  default_branch  text,
  is_private      boolean,
  -- A push arrived that has not been scanned yet.
  pending_sha     text,
  pending_since   timestamptz,
  last_sha        text,
  last_scanned_at timestamptz,
  last_manual_at  timestamptz,
  created_at      timestamptz not null default now()
);
create index if not exists repos_installation_idx on repos (installation_id);
create index if not exists repos_pending_idx on repos (pending_since) where pending_sha is not null;

-- One scan of the repository at one commit. No source code is stored: only
-- findings (file, line, the matching line or advisory) and counts.
create table if not exists repo_scans (
  id             uuid primary key default gen_random_uuid(),
  repo_id        uuid not null references repos(id) on delete cascade,
  scanned_at     timestamptz not null default now(),
  trigger        text not null check (trigger in ('connect','push','schedule','manual')),
  sha            text,
  commit_message text,
  ok             boolean not null,
  error          text,
  findings       jsonb,
  stats          jsonb,
  diff           jsonb,
  alerted        boolean not null default false
);
create index if not exists repo_scans_repo_idx on repo_scans (repo_id, scanned_at desc);

-- Databases created before the move from Stripe to Polar get the new columns here.
-- The old stripe_* columns and the stripe_events table are no longer used; they
-- are left in place so nothing is dropped by a migration.
alter table accounts add column if not exists polar_customer_id     text unique;
alter table accounts add column if not exists polar_subscription_id text;
alter table accounts add column if not exists polar_status          text;

-- Polar delivers webhooks at least once; remember what we already handled.
create table if not exists billing_events (
  id          text primary key,
  type        text not null,
  received_at timestamptz not null default now()
);
