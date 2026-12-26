create table public.drafts (
  id uuid primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  title text not null default '',
  body text not null default '',
  topic text not null default '',
  kind text not null check (kind in ('short', 'long')),
  status text not null check (status in ('draft', 'ready')),
  asset_ids uuid[] not null default '{}',
  version bigint not null check (version > 0),
  last_operation_id uuid not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null,
  unique (owner_id, id)
);

create table public.assets (
  id uuid primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  draft_id uuid not null references public.drafts(id) on delete cascade,
  storage_path text not null unique,
  mime_type text not null check (mime_type in ('image/png', 'image/jpeg', 'image/webp', 'image/gif')),
  name text not null,
  created_at timestamptz not null default now()
);

create or replace function public.extract_x_post_id(p_url text)
returns text
language sql
immutable
strict
set search_path = ''
as $$
  select coalesce(
    (regexp_match(
      trim(p_url),
      '^https://(?:[a-zA-Z0-9-]+\.)*x\.com(?:/[^?#]*)?/status/([0-9]+)(?:[/?#]|$)'
    ))[1],
    ''
  );
$$;

create table public.publications (
  id uuid primary key,
  owner_id uuid not null references auth.users(id) on delete cascade,
  intent_id uuid not null,
  draft_id uuid not null,
  draft_version bigint not null,
  title text not null,
  body text not null,
  topic text not null default '',
  kind text not null check (kind in ('short', 'long')),
  asset_ids uuid[] not null default '{}',
  channel text not null default 'x' check (channel = 'x'),
  published_at timestamptz not null,
  post_url text not null default '' check (trim(post_url) = '' or public.extract_x_post_id(post_url) <> ''),
  created_at timestamptz not null default now(),
  foreign key (owner_id, draft_id) references public.drafts(owner_id, id),
  unique (owner_id, intent_id),
  unique (owner_id, draft_id)
);

create unique index publications_owner_post_id_idx
  on public.publications (owner_id, public.extract_x_post_id(post_url))
  where public.extract_x_post_id(post_url) <> '';

alter table public.drafts enable row level security;
alter table public.assets enable row level security;
alter table public.publications enable row level security;

create policy "drafts_owner_all" on public.drafts for all to authenticated
  using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);
create policy "assets_owner_all" on public.assets for all to authenticated
  using ((select auth.uid()) = owner_id)
  with check (
    (select auth.uid()) = owner_id
    and exists (select 1 from public.drafts where id = draft_id and owner_id = (select auth.uid()))
  );
create policy "publications_owner_select" on public.publications for select to authenticated
  using ((select auth.uid()) = owner_id);
create policy "publications_owner_insert" on public.publications for insert to authenticated
  with check ((select auth.uid()) = owner_id);
create policy "publications_owner_update" on public.publications for update to authenticated
  using ((select auth.uid()) = owner_id) with check ((select auth.uid()) = owner_id);

create or replace function public.save_draft(
  p_operation_id uuid,
  p_draft_id uuid,
  p_base_version bigint,
  p_title text,
  p_body text,
  p_topic text,
  p_kind text,
  p_status text,
  p_asset_ids uuid[],
  p_updated_at timestamptz
) returns public.drafts
language plpgsql
security invoker
set search_path = ''
as $$
declare
  saved public.drafts;
begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED'; end if;
  select * into saved from public.drafts where id = p_draft_id and owner_id = auth.uid() for update;
  if found and saved.last_operation_id = p_operation_id then return saved; end if;
  if not found then
    if p_base_version <> 0 then raise exception 'VERSION_CONFLICT'; end if;
    insert into public.drafts (
      id, owner_id, title, body, topic, kind, status, asset_ids, version, last_operation_id, created_at, updated_at
    ) values (
      p_draft_id, auth.uid(), p_title, p_body, p_topic, p_kind, p_status, p_asset_ids, 1, p_operation_id, now(), p_updated_at
    ) returning * into saved;
    return saved;
  end if;
  if saved.version <> p_base_version then raise exception 'VERSION_CONFLICT'; end if;
  update public.drafts set
    title = p_title, body = p_body, topic = p_topic, kind = p_kind, status = p_status, asset_ids = p_asset_ids,
    version = saved.version + 1, last_operation_id = p_operation_id, updated_at = p_updated_at
  where id = p_draft_id returning * into saved;
  return saved;
end;
$$;

create or replace function public.record_publication(
  p_id uuid,
  p_intent_id uuid,
  p_draft_id uuid,
  p_draft_version bigint,
  p_title text,
  p_body text,
  p_topic text,
  p_kind text,
  p_asset_ids uuid[],
  p_published_at timestamptz,
  p_post_url text,
  p_created_at timestamptz
) returns public.publications
language plpgsql
security invoker
set search_path = ''
as $$
declare
  saved public.publications;
  owned_draft public.drafts;
  v_post_id text;
begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED'; end if;
  v_post_id := public.extract_x_post_id(coalesce(p_post_url, ''));
  if trim(coalesce(p_post_url, '')) <> '' and v_post_id = '' then
    raise exception 'INVALID_POST_URL';
  end if;
  select * into owned_draft from public.drafts where id = p_draft_id and owner_id = auth.uid() for update;
  if not found then raise exception 'DRAFT_NOT_OWNED'; end if;
  select * into saved from public.publications where owner_id = auth.uid() and intent_id = p_intent_id for update;
  if found and saved.draft_id <> p_draft_id then raise exception 'PUBLICATION_INTENT_REUSED'; end if;
  if not found then
    select * into saved from public.publications where owner_id = auth.uid() and draft_id = p_draft_id for update;
  end if;
  if not found and v_post_id <> '' then
    select * into saved from public.publications where owner_id = auth.uid() and public.extract_x_post_id(post_url) = v_post_id for update;
    if found then return saved; end if;
  end if;
  if found then
    if v_post_id <> '' and exists (
      select 1 from public.publications
      where owner_id = auth.uid() and id <> saved.id and public.extract_x_post_id(post_url) = v_post_id
    ) then
      raise exception 'POST_URL_ALREADY_RECORDED';
    end if;
    if saved.intent_id = p_intent_id and saved.post_url is distinct from p_post_url then
      update public.publications set post_url = p_post_url where id = saved.id returning * into saved;
    elsif saved.post_url = '' and p_post_url <> '' then
      update public.publications set post_url = p_post_url where id = saved.id returning * into saved;
    end if;
    return saved;
  end if;
  insert into public.publications (
    id, owner_id, intent_id, draft_id, draft_version, title, body, topic, kind,
    asset_ids, published_at, post_url, created_at
  ) values (
    p_id, auth.uid(), p_intent_id, p_draft_id, p_draft_version, p_title, p_body, p_topic, p_kind,
    p_asset_ids, p_published_at, p_post_url, p_created_at
  ) returning * into saved;
  return saved;
end;
$$;

create or replace function public.protect_publication_snapshot() returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.id <> old.id or new.owner_id <> old.owner_id or new.intent_id <> old.intent_id
    or new.draft_id <> old.draft_id or new.draft_version <> old.draft_version
    or new.title <> old.title or new.body <> old.body or new.topic <> old.topic
    or new.kind <> old.kind or new.asset_ids <> old.asset_ids or new.channel <> old.channel
    or new.published_at <> old.published_at or new.created_at <> old.created_at then
    raise exception 'PUBLICATION_SNAPSHOT_IMMUTABLE';
  end if;
  return new;
end;
$$;

create trigger publications_protect_snapshot before update on public.publications
  for each row execute function public.protect_publication_snapshot();

insert into storage.buckets (id, name, public) values ('x-batch-assets', 'x-batch-assets', false)
  on conflict (id) do update set public = false;

create policy "assets_owner_select_storage" on storage.objects for select to authenticated
  using (bucket_id = 'x-batch-assets' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "assets_owner_insert_storage" on storage.objects for insert to authenticated
  with check (bucket_id = 'x-batch-assets' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "assets_owner_update_storage" on storage.objects for update to authenticated
  using (bucket_id = 'x-batch-assets' and (storage.foldername(name))[1] = (select auth.uid())::text)
  with check (bucket_id = 'x-batch-assets' and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy "assets_owner_delete_storage" on storage.objects for delete to authenticated
  using (bucket_id = 'x-batch-assets' and (storage.foldername(name))[1] = (select auth.uid())::text);
