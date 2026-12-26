import { describe, expect, it } from 'vitest';
import { draftTitle, fullText, plainText, postIdFromUrl, validatePostUrl } from './drafts';
import { makeDraft } from '../test/fixtures';

describe('稿件文本', () => {
  it('使用标题、首行和未命名兜底', () => {
    expect(draftTitle({ title: '  标题  ', body: '正文' })).toBe('标题');
    expect(draftTitle({ title: '', body: '\n第一行\n第二行' })).toBe('第一行');
    expect(draftTitle({ title: '', body: '' })).toBe('未命名草稿');
  });

  it('长文复制包含标题，短帖不重复添加标题', () => {
    expect(fullText(makeDraft({ kind: 'long', title: '长文标题', body: '正文' }))).toBe('# 长文标题\n\n正文');
    expect(fullText(makeDraft({ kind: 'short', title: '短帖标题', body: '正文' }))).toBe('正文');
  });

  it('把首版支持的 Markdown 转成纯文本', () => {
    expect(plainText('## 标题\n**加粗** `代码`\n[原文](https://example.com/a)')).toBe('标题\n加粗 代码\n原文 https://example.com/a');
  });
});

describe('X 原帖链接', () => {
  it.each([
    '',
    'https://x.com/example/status/123456',
    'https://x.com/example/status/123456/photo/1',
    'https://www.x.com/example/status/123456?ref=1',
  ])('接受空链接或有效的 X 数字状态链接：%s', (value) => {
    expect(validatePostUrl(value)).toBe(true);
  });

  it.each([
    'https://example.com/example/status/123456',
    'http://x.com/example/status/123456',
    'https://x.com.evil.example/example/status/123456',
    'https://x.com@evil.example/example/status/123456',
    'https://evil.example/?next=x.com/example/status/123456',
    'https://x.com/example/status/123abc',
    'https://x.com/example/status/',
    'javascript:alert(1)',
    'not a url',
  ])('拒绝伪造、非 HTTPS 或非数字状态链接：%s', (value) => {
    expect(validatePostUrl(value)).toBe(false);
  });

  it('从有效链接提取平台帖子 ID，并忽略不同分享参数识别同一帖子', () => {
    const url = 'https://x.com/example/status/123456?ref=1';
    expect(validatePostUrl(url)).toBe(true);
    expect(postIdFromUrl(url)).toBe('123456');
    expect(postIdFromUrl('https://www.x.com/other/status/123456/photo/1?s=46')).toBe('123456');
    expect(postIdFromUrl('https://evil.example/?next=https://x.com/example/status/123456')).toBe('');
  });
});
