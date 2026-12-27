-- 稿件来源和正文必须在同一次保存中落库。兼容此前无来源的客户端。
alter table public.drafts add column material_ids uuid[] not null default '{}';

create function public.save_sourced_draft(
  p_operation_id uuid, p_draft_id uuid, p_base_version bigint,
  p_title text, p_body text, p_topic text, p_kind text, p_status text,
  p_asset_ids uuid[], p_updated_at timestamptz, p_material_ids uuid[]
) returns public.drafts language plpgsql security invoker set search_path = ''
as $$
declare
  saved public.drafts;
  v_material_ids uuid[] := coalesce(p_material_ids, '{}');
begin
  saved := public.save_draft(p_operation_id, p_draft_id, p_base_version, p_title,
    p_body, p_topic, p_kind, p_status, p_asset_ids, p_updated_at);
  if saved.material_ids is distinct from v_material_ids then
    update public.drafts set material_ids = v_material_ids
      where id = saved.id and owner_id = auth.uid() returning * into saved;
  end if;
  return saved;
end;
$$;

-- 一条排期表整体提交，每个日期和单帖单独保存。旧版本提交返回当前行，由用户选择。
create table public.creator_entries (
  owner_id uuid not null references auth.users(id) on delete cascade,
  entry_key text not null check (entry_key ~ '^(plan|day:[0-9]{4}-[0-9]{2}-[0-9]{2}|post:[a-f0-9-]{36})$'),
  change_id uuid not null,
  value jsonb not null check (jsonb_typeof(value) = 'object'),
  primary key (owner_id, entry_key)
);
alter table public.creator_entries enable row level security;
create policy creator_entries_owner on public.creator_entries for all to authenticated
  using (owner_id = (select auth.uid())) with check (owner_id = (select auth.uid()));

create function public.save_creator_entry(
  p_key text, p_base uuid, p_change uuid, p_value jsonb
) returns public.creator_entries language plpgsql security invoker set search_path = ''
as $$
declare
  saved public.creator_entries;
begin
  if auth.uid() is null then raise exception 'AUTH_REQUIRED'; end if;
  insert into public.creator_entries (owner_id, entry_key, change_id, value)
    values (auth.uid(), p_key, p_change, p_value)
    on conflict (owner_id, entry_key) do update
      set change_id = excluded.change_id, value = excluded.value
      where creator_entries.change_id = p_base
    returning * into saved;
  if not found then
    select * into saved from public.creator_entries
      where owner_id = auth.uid() and entry_key = p_key;
  end if;
  return saved;
end;
$$;

grant select, insert, update on public.creator_entries to authenticated;
revoke execute on function public.save_creator_entry from public, anon;
grant execute on function public.save_creator_entry to authenticated;
revoke execute on function public.save_sourced_draft from public, anon;
grant execute on function public.save_sourced_draft to authenticated;
