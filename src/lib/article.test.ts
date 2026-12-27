import { describe, expect, it, vi } from 'vitest';
import { extractArticle, parseArticle } from './article';

const url = 'https://example.org/blog/guide';

describe('网页正文 → Markdown', () => {
  it('提取正文标题、段落、链接、代码与列表，排除站点导航、评论、推荐和脚本', () => {
    const result = parseArticle(`
      <title>站点标题</title><nav>导航</nav><main>
        <article>
          <header><h1>本地写作</h1>作者菜单</header>
          <p>这是一份<strong>教程</strong>，见<a href="../post?test=1&amp;id=2">原帖</a>。</p>
          <h2>快速开始</h2><ol><li>安装</li><li>启动<ul><li>命令行</li></ul></li></ol>
          <pre><code>function go() {
  return a &lt; b;
}</code></pre>
          <blockquote>用自己熟悉的工具</blockquote>
          <p hidden>隐藏</p><footer>版权声明</footer><aside>推广</aside>
          <script>fetch('https://example.org/track')</script>
          <section class="comments">评论</section>
        </article>
        <div>下一篇</div>
      </main>`, url);
    expect(result.title).toBe('本地写作');
    expect(result.url).toBe(url);
    expect(Date.parse(result.fetchedAt)).toBeGreaterThan(0);
    expect(result.markdown).toContain('这是一份**教程**，见[原帖](https://example.org/post?test=1&id=2)。');
    expect(result.markdown).toContain('## 快速开始');
    expect(result.markdown).toContain('1. 安装\n2. 启动\n   - 命令行');
    expect(result.markdown).toContain('```\nfunction go() {\n  return a < b;\n}\n```');
    expect(result.markdown).toContain('> 用自己熟悉的工具');
    expect(result.markdown).not.toMatch(/站点标题|作者菜单|导航|隐藏|评论|下一篇|版权声明|推广|fetch/);
  });

  it('忽略页面 base 和危险链接，将文本形式的 HTML 和 Markdown 图片保留为普通文字', () => {
    const result = parseArticle(`<title>备选标题</title><base href="https://other.example/">
      <a href="/public">正确地址</a><img src="https://other.example/pixel">
      <p><a href="javascript:alert(1)">无效地址</a> <a href="data:text/html,bad">无效数据</a></p>
      <p>&lt;script&gt; ![image](https://other.example/pixel)</p>`, url);
    expect(result.title).toBe('备选标题');
    expect(result.markdown).toContain('[正确地址](https://example.org/public)');
    expect(result.markdown).toContain('无效地址');
    expect(result.markdown).not.toMatch(/javascript:|data:text|<script>|!\[image\]/);
  });

  it('网页标题只有空白时用域名作为可备份的标题', () => {
    expect(parseArticle('<title> </title><p>有正文</p>', url).title).toBe('example.org');
  });

  it('拒绝脚本空壳及过长正文，保留手动补充入口', () => {
    expect(() => parseArticle('<main><h1>标题</h1><script>init()</script></main>', url)).toThrow('手动粘贴');
    expect(() => parseArticle('<p>' + '长'.repeat(100001) + '</p>', url)).toThrow('摘录');
  });

  it('只调用本机提取入口，重定向后的最终地址用于解析相对链接', async () => {
    const fetchPage = vi.fn(async () => Response.json({ url: 'https://final.example/item', html: '<p><a href="/doc">文档</a></p>' }));
    vi.stubGlobal('fetch', fetchPage);
    const result = await extractArticle(url);
    expect(fetchPage).toHaveBeenCalledWith('/__xbatch_article?url=' + encodeURIComponent(url), { headers: { 'X-XBatch-Local': '1' } });
    expect(result.markdown).toBe('[文档](https://final.example/doc)');
  });

  it('无效链接不发请求，服务异常提供明确原因', async () => {
    const fetchPage = vi.fn(async () => Response.json({ error: '无法读取该网站' }, { status: 403 }));
    vi.stubGlobal('fetch', fetchPage);
    await expect(extractArticle('file:///etc/hosts')).rejects.toThrow('HTTPS');
    await expect(extractArticle('https://example.org:8443')).rejects.toThrow('HTTPS');
    expect(fetchPage).not.toHaveBeenCalled();
    await expect(extractArticle(url)).rejects.toThrow('无法读取该网站');
  });
});
