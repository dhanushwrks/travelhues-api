// Turns short texts into vectors with Supabase's built-in model. No outside AI, no extra key.
// Only our API may call it: the caller sends the project's secret key as `apikey`.
import 'jsr:@supabase/functions-js/edge-runtime.d.ts';

const model = new Supabase.ai.Session('gte-small');
const keys = [...Object.values(JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}')), Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')].filter(Boolean);

Deno.serve(async (request) => {
  if (!keys.includes(request.headers.get('apikey') ?? '')) return Response.json({ error: 'Not allowed' }, { status: 401 });
  const { texts } = await request.json().catch(() => ({}));
  if (!Array.isArray(texts) || !texts.length || texts.length > 8 || texts.some((text) => typeof text !== 'string' || !text || text.length > 2000)) {
    return Response.json({ error: 'Send 1 to 8 texts of up to 2000 characters' }, { status: 400 });
  }
  const vectors = [];
  for (const text of texts) vectors.push(await model.run(text, { mean_pool: true, normalize: true }));
  return Response.json({ vectors });
});
