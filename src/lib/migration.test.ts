import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const migration = readFileSync('supabase/migrations/202612250001_p0.sql', 'utf8');

describe('Supabase 迁移静态防线（不代替真实 RLS 验收）', () => {
  it.each(['drafts', 'assets', 'publications'])('%s 启用行级权限', (table) => {
    expect(migration).toContain(`alter table public.${table} enable row level security;`);
    expect(migration).toContain(`on public.${table}`);
  });

  it('云端写入函数使用调用者权限并检查登录身份', () => {
    for (const name of ['save_draft', 'record_publication']) {
      const definition = migration.split(`create or replace function public.${name}(`)[1].split('$$;')[0];
      expect(definition).toContain('security invoker');
      expect(definition).toContain("set search_path = ''");
      expect(definition).toContain("if auth.uid() is null then raise exception 'AUTH_REQUIRED'; end if;");
    }
  });

  it('发布写入锁定本人稿件，同账号同意图和同稿均唯一', () => {
    const normalized = migration.replace(/\s+/g, ' ');
    const definition = normalized.split('create or replace function public.record_publication(')[1].split('$$;')[0];
    expect(normalized).toContain('unique (owner_id, id)');
    expect(normalized).toContain('foreign key (owner_id, draft_id) references public.drafts(owner_id, id)');
    expect(normalized).toContain('unique (owner_id, intent_id)');
    expect(normalized).toContain('unique (owner_id, draft_id)');
    expect(definition).toContain('from public.drafts where id = p_draft_id and owner_id = auth.uid() for update');
    expect(definition).toContain("raise exception 'DRAFT_NOT_OWNED'");
    expect(definition).toContain('from public.publications where owner_id = auth.uid() and intent_id = p_intent_id for update');
    expect(definition).toContain('from public.publications where owner_id = auth.uid() and draft_id = p_draft_id for update');
    expect(definition).toContain("raise exception 'PUBLICATION_INTENT_REUSED'");
  });

  it('发布触发器保护正文、附件、渠道和时间快照', () => {
    const trigger = migration.split('create or replace function public.protect_publication_snapshot()')[1].split('$$;')[0];
    for (const column of ['id', 'owner_id', 'intent_id', 'draft_id', 'draft_version', 'title', 'body', 'topic', 'kind', 'asset_ids', 'channel', 'published_at', 'created_at']) {
      expect(trigger).toContain(`new.${column} <> old.${column}`);
    }
    expect(trigger).not.toContain('new.post_url <> old.post_url');
  });

  it('按账号与非空 X 帖子编号防重，拦截重复确认与重复补链', () => {
    const normalized = migration.replace(/\s+/g, ' ');
    const definition = normalized.split('create or replace function public.record_publication(')[1].split('$$;')[0];
    expect(normalized).toContain('create or replace function public.extract_x_post_id(p_url text)');
    expect(normalized).toContain('create unique index publications_owner_post_id_idx on public.publications (owner_id, public.extract_x_post_id(post_url)) where public.extract_x_post_id(post_url) <> \'\'');
    expect(definition).toContain('public.extract_x_post_id(post_url) = v_post_id for update');
    expect(definition).toContain("raise exception 'POST_URL_ALREADY_RECORDED'");
  });

  it('Storage 桶保持私有，策略同时限定桶和所有者目录', () => {
    expect(migration).toContain("values ('x-batch-assets', 'x-batch-assets', false)");
    for (const action of ['select', 'insert', 'update', 'delete']) {
      expect(migration).toContain(`assets_owner_${action}_storage`);
    }
    expect(migration).toContain("(storage.foldername(name))[1] = (select auth.uid())::text");
  });
});
