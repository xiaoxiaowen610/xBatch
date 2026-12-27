import { beforeEach, describe, expect, it } from 'vitest';
import { buildAiPrompt, parseAiResult, recoverPacket, rememberPacket } from './aiDrafts';
import { clearWorkspace, getMeta, importShortPosts, loadIdeasWorkspace, loadWorkspace, savePublicationLocal } from './db';

const now = '2026-12-25T12:00:00.000Z';
const source = {
  title: '工具更新', body: '个人笔记', url: 'https://example.org/tool', source: '官网',
  author: '作者', category: 'link' as const, topicTag: 'AI 工具', assetIds: [],
};
const item = {
  ...source, key: 'internal-key', existingMaterialId: 'local-id',
  article: { title: source.title, url: source.url, markdown: '网页正文', fetchedAt: now },
  relatedSources: [{ title: '实测', author: '读者', source: 'X', url: 'https://x.com/demo/status/123' }],
};
const packet = { packetId: 'packet-1', topicTitle: '本周工具', items: [item] };
const style = { preferredTerms: ['推理'], bannedPhrases: ['颠覆'] };

describe('AI 起稿与回导格式', () => {
  it('保留多条出处、判断和用词偏好，按选择附正文，不向外传本机素材 ID', () => {
    const prompt = buildAiPrompt(packet, '需测试成本', style, false);
    for (const text of [packet.packetId, packet.topicTitle, source.url, source.body, item.relatedSources[0].url, '需测试成本', '推理', '颠覆']) {
      expect(prompt).toContain(text);
    }
    for (const text of [item.key, item.existingMaterialId, item.article.markdown]) expect(prompt).not.toContain(text);
    expect(buildAiPrompt(packet, '', style, true)).toContain(item.article.markdown);
  });

  it('单条正文限 12,000 字符，多条均分 36,000 字符并提示截断', () => {
    const long = { ...item, body: '测'.repeat(12_001) };
    const single = buildAiPrompt({ ...packet, items: [long] }, '', style, false);
    expect(single.match(/测{2,}/g)?.map(text => text.length)).toEqual([12_000]);
    const prompt = buildAiPrompt({ ...packet, items: Array(4).fill(long) }, '', style, false);
    expect(prompt.match(/测{2,}/g)?.map(text => text.length)).toEqual([9000, 9000, 9000, 9000]);
    expect(prompt.match(/已截取片段/g)).toHaveLength(4);
  });

  it('从围栏 JSON 仅提取编号、标题和正文，忽略模型指定的来源与发布状态', () => {
    const value = {
      packetId: packet.packetId, items: [{ url: 'https://other.org/' }],
      posts: [{ title: ' 标题 ', body: ' 一\n二 ', materialIds: ['forged'], status: 'ready' }],
    };
    expect(parseAiResult('```json\n' + JSON.stringify(value) + '\n```')).toEqual({
      packetId: packet.packetId, posts: [{ title: '标题', body: '一\n二' }],
    });
  });

  it('数组和单行分隔符均保留正文换行，缺标题时取首行', () => {
    const posts = [{ title: '第一条', body: '第一条\n补充' }, { title: '第二---条', body: '第二---条' }];
    expect(parseAiResult('第一条\n补充\r\n---\r\n第二---条').posts).toEqual(posts);
    expect(parseAiResult(JSON.stringify(posts.map(post => post.body))).posts).toEqual(posts);
  });

  it('接受 10 条、120 字标题和 4000 字正文的上限，超限或坏行则整批拒绝', () => {
    const row = { title: '名'.repeat(120), body: '文'.repeat(4000) };
    expect(parseAiResult(JSON.stringify(Array(10).fill(row))).posts).toHaveLength(10);
    expect(() => parseAiResult(JSON.stringify(Array(11).fill(row)))).toThrow('1～10');
    expect(() => parseAiResult(JSON.stringify([{ ...row, body: row.body + '字' }]))).toThrow('第 1 条');
    expect(() => parseAiResult(JSON.stringify([{ ...row, title: row.title + '字' }]))).toThrow('第 1 条');
    expect(() => parseAiResult('文'.repeat(64_001))).toThrow('64,000');
    expect(() => parseAiResult('["一", " "]')).toThrow('第 2 条');
    expect(() => parseAiResult('{"packetId":123,"posts":["一"]}')).toThrow('packetId');
    expect(() => parseAiResult('{"posts":[')).toThrow('JSON 格式');
  });
});

describe('本机来源恢复和批量草稿', () => {
  beforeEach(async () => { await clearWorkspace(); });

  it('仅记住最近 10 个编号和关联信息，恢复时使用本机最新笔记，来源已删时拒绝', async () => {
    await rememberPacket({ ...packet, packetId: 'old' });
    for (let i = 0; i < 10; i++) await rememberPacket({ ...packet, packetId: 'packet-' + i });
    const stored = await getMeta('aiDraftPackets');
    expect(stored).not.toContain(source.body);
    expect(stored).not.toContain(item.article.markdown);
    await expect(recoverPacket('old', [])).rejects.toThrow('最近 10 组');
    await expect(recoverPacket(packet.packetId, [])).rejects.toThrow('已移除');
    const material = {
      ...source, id: item.existingMaterialId, normalizedUrl: source.url, body: '最新笔记', createdAt: now, updatedAt: now,
    };
    const recovered = await recoverPacket(packet.packetId, [material]);
    expect(recovered.items[0]).toMatchObject({ existingMaterialId: material.id, body: material.body });
    await expect(recoverPacket(packet.packetId, [{ ...material, url: 'https://example.org/replaced' }])).rejects.toThrow('链接已变更');
    await expect(recoverPacket(packet.packetId, [{ ...material, deletedAt: now }])).rejects.toThrow('已移除');
  });

  it('按正文去重同批、已发布和已保存稿件，复用规范链接，重复导入不留空素材', async () => {
    await savePublicationLocal({
      id: 'p', intentId: 'i', draftId: 'd', draftVersion: 1, kind: 'short', title: '', body: '已发布',
      topic: '', assetIds: [], channel: 'x', publishedAt: now, postUrl: '', createdAt: now,
    });
    const { posts } = parseAiResult('["已发布","第一 条","第一  条","第二条"]');
    const sources = [source, { ...source, url: source.url + '?utm_source=x' }];
    expect(await importShortPosts(packet.topicTitle, posts, sources)).toBe(2);
    expect(await importShortPosts(packet.topicTitle, posts, [{ ...source, url: 'https://other.org/' }])).toBe(0);
    const { materials } = await loadIdeasWorkspace();
    expect(materials).toHaveLength(1);
    await expect(importShortPosts(packet.topicTitle, [{ title: '新稿', body: '换过链接的稿件' }], [
      { ...source, url: 'https://example.org/replaced', existingMaterialId: materials[0].id },
    ])).rejects.toThrow('链接已变更');
    const { drafts, outbox, publications } = await loadWorkspace();
    expect(drafts.map(d => d.body)).toEqual(['第一 条', '第二条']);
    for (const draft of drafts) {
      expect(draft).toMatchObject({ topic: packet.topicTitle, kind: 'short', status: 'draft', materialIds: [materials[0].id] });
    }
    expect(publications).toHaveLength(1);
    expect(outbox).toHaveLength(0);
  });

  it('后一个来源已失效时，先前加入的来源和整批草稿都不落盘', async () => {
    const { posts } = parseAiResult('["甲","乙"]');
    await expect(importShortPosts(packet.topicTitle, posts, [source, item])).rejects.toThrow('来源已移除');
    expect((await loadIdeasWorkspace()).materials).toHaveLength(0);
    expect((await loadWorkspace()).drafts).toHaveLength(0);
  });
});
