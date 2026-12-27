import { Readable } from 'node:stream';
import { gzipSync } from 'node:zlib';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readPublicArticle } from '../../server/publicArticle';

const { lookup, get } = vi.hoisted(() => ({ lookup: vi.fn(), get: vi.fn() }));
vi.mock('node:dns/promises', () => ({ lookup }));
vi.mock('node:https', () => ({ get }));

const url = 'https://news.example/post?lang=zh#title';
const publicIp = { address: '93.184.216.34', family: 4 };

function respond(statusCode: number, headers: Record<string, string>, body = Buffer.alloc(0)) {
  const stream = Object.assign(Readable.from([body]), { statusCode, headers });
  get.mockImplementationOnce((_, callback) => {
    callback(stream);
    return { on: vi.fn() };
  });
  return stream;
}

describe('公开网页读取边界', () => {
  beforeEach(() => {
    lookup.mockReset().mockResolvedValue([publicIp]);
    get.mockReset();
  });

  it('在 DNS 查询之前拒绝不安全协议、凭据、非标准端口、内网域名和 IP 字面量', async () => {
    for (const raw of [
      'file:///etc/passwd', 'http://news.example', 'https://user:pass@news.example',
      'https://news.example:8443', 'https://localhost', 'https://wiki.internal',
      'https://127.1', 'https://[::1]', 'https://198.18.0.9',
    ]) {
      await expect(readPublicArticle(raw)).rejects.toThrow('公开的 HTTPS');
    }
    expect(lookup).not.toHaveBeenCalled();
    expect(get).not.toHaveBeenCalled();
  });

  it('同一域名的任意解析结果指向内网时均停止请求', async () => {
    for (const address of ['10.0.0.1', '169.254.169.254', '::1', '::ffff:127.0.0.1', 'fd00::1']) {
      lookup.mockResolvedValueOnce([publicIp, { address, family: address.includes(':') ? 6 : 4 }]);
      await expect(readPublicArticle(url)).rejects.toThrow('内网地址');
    }
    expect(get).not.toHaveBeenCalled();
  });

  it('仅在独立示例域名也解析至代理地址段时接受合成地址', async () => {
    const synthetic = { address: '198.18.0.9', family: 4 };
    lookup.mockResolvedValueOnce([synthetic]).mockResolvedValueOnce(publicIp);
    await expect(readPublicArticle(url)).rejects.toThrow('内网地址');
    expect(get).not.toHaveBeenCalled();
    lookup.mockResolvedValueOnce([synthetic]).mockResolvedValueOnce({ address: '198.19.0.10', family: 4 });
    respond(200, { 'content-type': 'text/html' }, Buffer.from('<p>正文</p>'));
    await expect(readPublicArticle(url)).resolves.toEqual({ html: '<p>正文</p>', url: url.split('#')[0] });
    expect(lookup).toHaveBeenCalledWith('example.org', { family: 4 });
    expect(get.mock.calls[0][0]).toMatchObject({
      hostname: synthetic.address, servername: 'news.example', port: 443,
      headers: { Host: 'news.example' }, path: '/post?lang=zh',
    });
  });

  it('网页跳转后重新校验 DNS，禁止连接被重定向到的内网地址', async () => {
    lookup.mockResolvedValueOnce([publicIp]).mockResolvedValueOnce([{ address: '192.168.1.1', family: 4 }]);
    const redirect = respond(302, { location: 'https://other.example/doc' });
    await expect(readPublicArticle(url)).rejects.toThrow('内网地址');
    expect(lookup).toHaveBeenLastCalledWith('other.example', { all: true });
    expect(get).toHaveBeenCalledTimes(1);
    expect(redirect.destroyed).toBe(true);
  });

  it('最多跟随三次重定向', async () => {
    for (let i = 0; i < 4; i++) respond(307, { location: '/next' });
    await expect(readPublicArticle(url)).rejects.toThrow('跳转次数过多');
    expect(get).toHaveBeenCalledTimes(4);
  });

  it('拒绝二进制附件，并按解压后的正文大小限制 gzip 网页', async () => {
    respond(200, { 'content-type': 'application/pdf' });
    await expect(readPublicArticle(url)).rejects.toThrow('HTML 或纯文本');
    const compressed = gzipSync(Buffer.alloc(3 * 1024 * 1024 + 1));
    respond(200, { 'content-type': 'text/html', 'content-encoding': 'gzip' }, compressed);
    await expect(readPublicArticle(url)).rejects.toThrow('超过 3 MiB');
  });
});
