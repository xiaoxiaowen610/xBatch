import { createFeedReader } from './feed.ts';

const readFeed = createFeedReader();
const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'private, no-store',
};

export async function handleFeed(request: Request): Promise<Response> {
  if (request.method === 'OPTIONS') return new Response(null, { headers });
  const json = (body: unknown, status = 200) => Response.json(body, { headers, status });
  if (request.method !== 'POST') return json({ error: 'Method not allowed' }, 405);
  const authorization = request.headers.get('Authorization');
  if (!authorization?.startsWith('Bearer ')) return json({ error: 'Login required' }, 401);
  try {
    const auth = await fetch(Deno.env.get('SUPABASE_URL') + '/auth/v1/user', {
      headers: { Authorization: authorization, apikey: Deno.env.get('SUPABASE_ANON_KEY')! },
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
    });
    if (!auth.ok || !(await auth.json()).id) return json({ error: 'Login required' }, 401);
    return json(await readFeed());
  } catch {
    return json({ error: 'Feed unavailable' }, 503);
  }
}

