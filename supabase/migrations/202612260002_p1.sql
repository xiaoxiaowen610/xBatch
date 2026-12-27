create table public.materials (
  id uuid primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  discover_id text not null default '',
  title text not null default '',
  body text not null default '',
  url text not null default '',
  normalized_url text not null default '',
  source text not null default '随手记',
  author text not null default '',
  category text not null check (category in ('idea', 'tutorial', 'opensource', 'benefit', 'prompt', 'link')),
  topic_tag text not null default '',
  asset_ids uuid[] not null default '{}',
  benefit jsonb,
  x_research jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null,
  deleted_at timestamptz,
  unique (owner_id, id)
);

create unique index materials_owner_normalized_url_idx
  on public.materials (owner_id, normalized_url)
  where normalized_url <> '' and deleted_at is null;

create table public.topics (
  id uuid primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  summary text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null,
  deleted_at timestamptz,
  unique (owner_id, id)
);

create table public.topic_materials (
  id text primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  topic_id uuid not null,
  material_id uuid not null,
  section text not null check (section in ('viewpoint', 'hypothesis', 'evidence', 'question')),
  note text not null default '',
  position integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null,
  deleted_at timestamptz,
  foreign key (owner_id, topic_id) references public.topics(owner_id, id) on delete cascade,
  foreign key (owner_id, material_id) references public.materials(owner_id, id) on delete cascade,
  unique (owner_id, topic_id, material_id)
);

alter table public.assets alter column draft_id drop not null;
alter table public.assets add column if not exists material_id uuid references public.materials(id) on delete set null;

drop policy if exists "assets_owner_all" on public.assets;
create policy "assets_owner_all" on public.assets for all to authenticated
  using ((select auth.uid()) = owner_id)
  with check (
    (select auth.uid()) = owner_id
    and (
      (draft_id is not null and exists (select 1 from public.drafts where id = draft_id and owner_id = (select auth.uid())))
      or (material_id is not null and exists (select 1 from public.materials where id = material_id and owner_id = (select auth.uid())))
    )
  );

alter table public.materials enable row level security;
alter table public.topics enable row level security;
alter table public.topic_materials enable row level security;

create policy "materials_owner_all" on public.materials for all to authenticated
  using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);

create policy "topics_owner_all" on public.topics for all to authenticated
  using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);

create policy "topic_materials_owner_all" on public.topic_materials for all to authenticated
  using ((select auth.uid()) = owner_id)
  with check ((select auth.uid()) = owner_id);
