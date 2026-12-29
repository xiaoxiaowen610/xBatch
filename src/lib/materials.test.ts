import { describe, expect, it } from 'vitest';
import {
  buildHotRankList,
  SEED_DISCOVER_CANDIDATES,
} from './discover';
import { defaultSubscriptionSettings, rankForYouCandidates } from './subscription';
import {
  benefitStatusLabel,
  buildDraftFromMaterials,
  extractUrlsFromText,
  getBenefitStatus,
  isBenefitExpired,
  normalizeMaterialUrl,
  parseXResearchUrls,
  stripGenericAngleLines,
} from './materials';
import type { Material } from '../types';

describe('P1 链接规范化与素材解析', () => {
  it('剥离常见追踪与分享参数，统一 X 域名并保留有效业务参数', () => {
    expect(normalizeMaterialUrl('https://www.x.com/bcherny/status/2135821797371326959?s=46&t=abc')).toBe(
      'https://x.com/bcherny/status/2135821797371326959',
    );
    expect(normalizeMaterialUrl('https://twitter.com/bcherny/status/2135821797371326959?utm_source=share')).toBe(
      'https://x.com/bcherny/status/2135821797371326959',
    );
    expect(normalizeMaterialUrl('https://aihot.news/items?category=tip&utm_medium=social&window=24h#top')).toBe(
      'https://aihot.news/items?category=tip&window=24h',
    );
    expect(normalizeMaterialUrl('失效或非标准地址')).toBe('');
  });

  it('从混合输入中提取多条链接与手填笔记', () => {
    const parsed = extractUrlsFromText(
      '对比两个转换工具的表格准确度\nhttps://github.com/microsoft/markitdown\nhttps://github.com/ollama/ollama\n重点看错行情况',
    );
    expect(parsed.urls).toEqual([
      'https://github.com/microsoft/markitdown',
      'https://github.com/ollama/ollama',
    ]);
    expect(parsed.noteLines).toEqual(['对比两个转换工具的表格准确度', '重点看错行情况']);
  });

  it('校验并去重去 X 研究中的多条帖子链接', () => {
    const good = parseXResearchUrls(
      'https://x.com/a/status/111111?s=46\nhttps://www.x.com/a/status/111111\nhttps://x.com/b/status/222222',
    );
    expect(good.invalid).toEqual([]);
    expect(good.urls).toHaveLength(2);

    const bad = parseXResearchUrls('https://evil.example/a/status/111111');
    expect(bad.invalid).toEqual(['https://evil.example/a/status/111111']);
  });

  it('起草时剥离泛化的创作角度模板句，保留真实摘要与个人研究笔记', () => {
    const cleaned = stripGenericAngleLines(
      'HN 飙升讨论 · 33 赞 / 16 评论\n创作角度：提炼文章核心观点，结合 HN 评论区的高赞反例写出自己的工程判断。\n我的判断：品味来自真实取舍',
    );
    expect(cleaned).toBe('HN 飙升讨论 · 33 赞 / 16 评论\n我的判断：品味来自真实取舍');

    const draft = buildDraftFromMaterials([
      {
        id: 'm-clean',
        title: 'You Had No Taste Before AI',
        body: 'HN 飙升讨论 · 33 赞 / 16 评论\n建议角度：写一套模板',
        url: 'https://example.com/taste',
        normalizedUrl: 'https://example.com/taste',
        source: 'HN',
        author: 'karakoram',
        category: 'idea',
        topicTag: '效率工具',
        assetIds: [],
        createdAt: '2026-12-27T00:00:00.000Z',
        updatedAt: '2026-12-27T00:00:00.000Z',
      },
    ]);
    expect(draft.body).toContain('HN 飙升讨论 · 33 赞 / 16 评论');
    expect(draft.body).not.toContain('建议角度：');
    expect(draft.body).toContain('https://example.com/taste');
  });
});

describe('P1 福利核验与发现页配比规则', () => {
  const now = new Date('2026-12-26T12:00:00');

  it('区分福利待核实、到期未知、临期、有效与已过期状态', () => {
    expect(
      getBenefitStatus(
        { officialUrl: 'https://example.com', regionAccount: '全球', costRenewal: '免费', claimLimit: '1次', verifiedAt: '', expiresAt: '' },
        now,
      ),
    ).toBe('unverified');

    expect(
      getBenefitStatus(
        { officialUrl: 'https://example.com', regionAccount: '全球', costRenewal: '免费', claimLimit: '1次', verifiedAt: '2026-12-26T10:00:00Z', expiresAt: '' },
        now,
      ),
    ).toBe('unknown_expiry');

    expect(
      getBenefitStatus(
        { officialUrl: 'https://example.com', regionAccount: '全球', costRenewal: '免费', claimLimit: '1次', verifiedAt: '2026-12-26T10:00:00Z', expiresAt: '2026-12-28' },
        now,
      ),
    ).toBe('expiring_soon');

    const expiredMaterial: Pick<Material, 'category' | 'benefit'> = {
      category: 'benefit',
      benefit: {
        officialUrl: 'https://example.com',
        regionAccount: '全球',
        costRenewal: '免费',
        claimLimit: '1次',
        verifiedAt: '2026-12-20T10:00:00Z',
        expiresAt: '2026-12-25',
      },
    };
    expect(isBenefitExpired(expiredMaterial, now)).toBe(true);
    expect(benefitStatusLabel(expiredMaterial, now)).toContain('已过期');
  });

  it('为你推荐严格执行 12 条配比与单事件单名额，已忽略和已过期福利不补位', () => {
    const recommend = (materials: Material[], mutedIds: string[]) => rankForYouCandidates(SEED_DISCOVER_CANDIDATES, {
      materials, mutedIds: new Set(mutedIds), settings: defaultSubscriptionSettings(), now,
      drafts: [], publications: [], entries: {},
    }).items;
    const recommended = recommend([], []);
    expect(recommended).toHaveLength(12);
    expect(new Set(recommended.map((item) => item.eventId)).size).toBe(12);

    const afterIgnore = recommend([], [recommended[0].id]);
    expect(afterIgnore).toHaveLength(11);

    const expiredSaved: Material = {
      id: 'mat-expired',
      discoverId: 'hot-github-edu',
      title: '已过期的学生包',
      body: '',
      url: 'https://education.github.com/pack',
      normalizedUrl: normalizeMaterialUrl('https://education.github.com/pack'),
      source: '官方',
      author: 'GitHub Education',
      category: 'benefit',
      topicTag: '建站',
      assetIds: [],
      benefit: {
        officialUrl: 'https://education.github.com/pack',
        regionAccount: '学生',
        costRenewal: '免费',
        claimLimit: '1次',
        verifiedAt: '2026-12-01T00:00:00Z',
        expiresAt: '2026-12-20',
      },
      createdAt: '2026-12-01T00:00:00Z',
      updatedAt: '2026-12-20T00:00:00Z',
    };

    const afterExpiry = recommend([expiredSaved], []);
    expect(afterExpiry.some((item) => item.id === 'hot-github-edu')).toBe(false);
    expect(afterExpiry).toHaveLength(11);
    expect(buildHotRankList(SEED_DISCOVER_CANDIDATES)).toHaveLength(10);
  });
});
