// Only for idempotent public reads. A site's refusal, request limit or
// Retry-After must take effect immediately, even if another attempt is cheap.
export async function publicGet(
  url: string,
  init: Omit<RequestInit, 'method' | 'body'>,
  { request = fetch, retryNetwork = false } = {},
): Promise<Response> {
  const signal = init.signal;
  signal?.throwIfAborted();
  try {
    const response = await request(url, init);
    if (![408, 500, 502, 503, 504].includes(response.status) || response.headers.has('retry-after')) return response;
    void response.body?.cancel().catch(() => {});
  } catch (error) {
    // A cross-origin website can also throw TypeError for a permanent CORS
    // refusal. Only retry transport failures on known API endpoints.
    if (!retryNetwork || !(error instanceof TypeError)) throw error;
  }
  signal?.throwIfAborted();
  await new Promise<void>((resolve, reject) => {
    const cancel = () => { clearTimeout(timer); reject(signal?.reason); };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', cancel);
      resolve();
    }, 400);
    signal?.addEventListener('abort', cancel, { once: true });
  });
  signal?.throwIfAborted();
  return request(url, init);
}
