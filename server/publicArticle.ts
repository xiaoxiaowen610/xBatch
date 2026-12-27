import { lookup } from 'node:dns/promises';
import { get } from 'node:https';
import { isIP } from 'node:net';
import type { IncomingMessage } from 'node:http';
import { createBrotliDecompress, createGunzip } from 'node:zlib';
import ipaddr from 'ipaddr.js';

const MAX_BYTES = 3 * 1024 * 1024;
const blocked = '仅支持公开的 HTTPS 网页，无法读取本机或内网地址。';

export function articleTarget(raw: string) {
  let url: URL;
  try { url = new URL(raw); } catch { throw new Error(blocked); }
  const host = url.hostname;
  if (url.protocol !== 'https:' || url.port || url.username || url.password || isIP(host)
    || !/^[a-z0-9.-]+\.[a-z][a-z0-9-]+$/i.test(host)
    || /\.(localhost|local|internal|lan|home|arpa|onion|test|invalid)$/i.test(host)) throw new Error(blocked);
  url.hash = '';
  return url;
}

// Some desktop network proxies assign synthetic IPv4 addresses to public HTTPS hosts.
// Accept this range only on such a resolver, never as a user-supplied address.
const synthetic = (ip: string) => /^198\.1[89]\./.test(ip);
async function publicAddress(host: string) {
  const addresses = await lookup(host, { all: true });
  const mapped = addresses.some(({ address }) => synthetic(address))
    && synthetic((await lookup('example.org', { family: 4 })).address);
  for (const { address } of addresses) {
    if (mapped && synthetic(address)) continue;
    const ip = ipaddr.parse(address);
    if (ip.range() !== 'unicast' || (ip.kind() === 'ipv6' && !/^[23]/.test(address))) throw new Error(blocked);
  }
  const chosen = addresses.find(item => item.family === 4) || addresses[0];
  if (!chosen) throw new Error('找不到网页服务器。');
  return chosen.address;
}

async function requestPage(target: URL, signal: AbortSignal) {
  const address = await publicAddress(target.hostname);
  signal.throwIfAborted();
  // Connect to the validated address, preserving TLS certificate checks for the original host.
  return new Promise<IncomingMessage>((resolve, reject) => {
    const req = get({
      hostname: address, servername: target.hostname, port: 443, agent: false, signal,
      path: target.pathname + target.search,
      headers: { Host: target.hostname, Accept: 'text/html,application/xhtml+xml,text/plain',
        'Accept-Encoding': 'gzip, br', 'User-Agent': 'XBatch/0.5 (personal article reader)' },
    }, resolve);
    req.on('error', reject);
  });
}

export async function readPublicArticle(raw: string) {
  const signal = AbortSignal.timeout(12_000);
  let target = articleTarget(raw);
  for (let hop = 0; hop <= 3; hop++) {
    const response = await requestPage(target, signal);
    const code = response.statusCode || 0;
    const type = response.headers['content-type'] || '';
    try {
      if ([301, 302, 303, 307, 308].includes(code) && response.headers.location) {
        target = articleTarget(new URL(response.headers.location, target).href);
        continue;
      }
      if (code !== 200) throw new Error(`网页返回 HTTP ${code}，请打开原文后手动摘录。`);
      if (!/^(?:text\/html|text\/plain|application\/xhtml\+xml)(?:;|$)/i.test(type)) {
        throw new Error('只支持 HTML 或纯文本网页，请手动粘贴正文。');
      }
      const encoding = response.headers['content-encoding'];
      const decoder = encoding === 'gzip' ? createGunzip() : encoding === 'br' ? createBrotliDecompress() : null;
      if (decoder) response.on('error', error => decoder.destroy(error));
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of decoder ? response.pipe(decoder) : response) {
        size += chunk.length;
        if (size > MAX_BYTES) throw new Error('网页超过 3 MiB，请手动摘录需要的段落。');
        chunks.push(chunk);
      }
      const charset = type.match(/charset\s*=\s*["']?([\w-]+)/i)?.[1] || 'utf-8';
      const text = new TextDecoder(charset).decode(Buffer.concat(chunks));
      const html = type.startsWith('text/plain')
        ? '<article>' + text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('\n', '<br>') + '</article>'
        : text;
      return { html, url: target.href };
    } finally {
      response.destroy();
    }
  }
  throw new Error('网页跳转次数过多，请手动粘贴正文。');
}
