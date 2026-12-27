import { it, expect } from 'vitest';
import { localEntry, postKey, readiness } from './routine';
import { makeDraft, makePublication } from '../test/fixtures';
import { summarizeExperimentGroups } from './experiments';
import { buildDraftFromMaterials } from './materials';
import { collectTopicLongformItems, synthesizeEmpiricalLongform } from './longform';
import type { Material } from '../types';

it('24 小时比较只取满 24～26 小时的首条真实快照，排除新帖、未来及迟到记录', () => {
  const now = Date.now();
  const ago = (hours: number) => new Date(now - hours * 3_600_000).toISOString();
  const older = makePublication(makeDraft(), { publishedAt: ago(30) });
  const fresh = makePublication(makeDraft(), { publishedAt: ago(1) });
  const entries = {
    [postKey(older.draftId)]: localEntry(postKey(older.draftId), {
      samples: [
        { measured: ago(7), views: 50 },
        { measured: ago(4), views: 200 },
        { measured: ago(6), views: 100 },
      ],
    }),
    [postKey(fresh.draftId)]: localEntry(postKey(fresh.draftId), {
      samples: [{ measured: ago(0), views: 900 }, { measured: ago(-23), views: 1000 }],
    }),
  };
  const row = summarizeExperimentGroups([older, fresh], entries).find((r) => r.id === 'kind:short');
  expect(row).toMatchObject({ sampledCount: 1, medianViews: 100, maxDelayMinutes: 0 });
  expect(row?.hint).not.toContain('普通曝光较高');

  const key = postKey(older.draftId);
  const compare = (hours: number) => summarizeExperimentGroups([older], {
    [key]: localEntry(key, { samples: [{ measured: ago(hours), views: 200 }] }),
  })[0];
  expect(compare(4)).toMatchObject({ sampledCount: 1, medianViews: 200, maxDelayMinutes: 120 });
  expect(compare(3.99)).toMatchObject({ sampledCount: 0, medianViews: undefined });
  expect(compare(6.01)).toMatchObject({ sampledCount: 0, medianViews: undefined });
});

it('过期福利短稿汇成长文时继承各项来源及官方条款，按发布日重新拦截', () => {
  const old = '2025-01-01T01:00:00.000Z';
  const topic = { id: crypto.randomUUID(), title: '建站', summary: '', createdAt: old, updatedAt: old };
  const benefit: Material = {
    id: crypto.randomUUID(), title: '建站优惠', body: '新用户领取额度', url: 'https://example.org/promo',
    normalizedUrl: 'https://example.org/promo', source: '官方', author: '平台', category: 'benefit',
    topicTag: topic.title, assetIds: [], createdAt: old, updatedAt: old,
    benefit: {
      officialUrl: 'https://example.org/terms', regionAccount: '新用户', costRenewal: '',
      claimLimit: '', verifiedAt: old, expiresAt: '2025-01-02',
    },
  };
  const extra: Material = {
    ...benefit, id: crypto.randomUUID(), title: '流程', body: '手动建站', category: 'tutorial',
    url: 'https://example.org/start', normalizedUrl: 'https://example.org/start', benefit: undefined,
  };
  const materials = [benefit, extra];
  const draft = makeDraft({
    ...buildDraftFromMaterials(materials, { topicTitle: topic.title, now: new Date(old) }),
    materialIds: [benefit.id, extra.id], updatedAt: old,
  });
  const pub = makePublication(draft, { postUrl: 'https://x.com/creator/status/123123' });
  for (const publications of [[], [pub]]) {
    const items = collectTopicLongformItems({ topic, drafts: [draft], materials, topicMaterials: [], publications });
    expect(items.some((item) => item.sourceKind === (publications.length ? 'publication' : 'draft'))).toBe(true);
    const generated = synthesizeEmpiricalLongform({ topicTitle: topic.title, items });
    expect(new Set(generated.materialIds)).toEqual(new Set([benefit.id, extra.id]));
    expect(generated.materialIds).toHaveLength(2);
    expect(generated.body).toContain(benefit.url);
    expect(generated.body).toContain(benefit.benefit!.officialUrl);
    expect(generated.body.split(extra.url)).toHaveLength(2);
    if (publications.length) expect(generated.body).toContain(pub.postUrl);
    const long = makeDraft({ ...generated, body: generated.body.replaceAll('[待补]', '补充'), kind: 'long' });
    expect(readiness([long], materials, [], '2025-01-01').blockReasons[long.id]).toBeUndefined();
    expect(readiness([long], materials, [], '2025-01-03').blockReasons[long.id]).toMatch(/过期/);
  }
});
