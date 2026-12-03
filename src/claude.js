// Claude connection for the hosted app. Bundled into app/vendor/claude.js by build.mjs.
// The learner's own Anthropic API key is kept on their device and sent only to api.anthropic.com.
import Anthropic from '@anthropic-ai/sdk';

export const MODELS = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5 (best sentences)' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5 (cheapest)' },
];

function mapError(e) {
  if (e instanceof Anthropic.APIUserAbortError) return { code: 'cancelled' };
  if (e instanceof Anthropic.AuthenticationError) return { code: 'bad_key' };
  if (e instanceof Anthropic.PermissionDeniedError) return { code: 'forbidden', message: e.message };
  if (e instanceof Anthropic.RateLimitError) return { code: 'rate_limited', reason: 'api' };
  if (e instanceof Anthropic.NotFoundError) return { code: 'no_model' };
  if (e instanceof Anthropic.BadRequestError) return { code: 'bad_request', message: e.message };
  if (e instanceof Anthropic.APIConnectionError) return { code: 'network' };
  if (e instanceof Anthropic.APIError) return { code: 'server', message: e.message };
  return e;
}

function parseJSON(text) {
  const t = String(text || '').replace(/^\s*```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '');
  try { return JSON.parse(t); } catch (_) {}
  const a = t.search(/[\[{]/), b = Math.max(t.lastIndexOf(']'), t.lastIndexOf('}'));
  if (a >= 0 && b > a) { try { return JSON.parse(t.slice(a, b + 1)); } catch (_) {} }
  throw { code: 'invalid_json' };
}

export function makeSampler({ apiKey, model }) {
  // Runs in the learner's own browser with their own key, so browser use is intended here.
  const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true, maxRetries: 2 });
  const m = MODELS.some(x => x.id === model) ? model : MODELS[0].id;
  async function text(prompt, signal) {
    const params = {
      model: m,
      max_tokens: 16000,
      output_config: { effort: 'low' },
      messages: [{ role: 'user', content: prompt }],
    };
    let res;
    try {
      res = m === 'claude-opus-5-5'
        ? await client.beta.messages.create(
            { ...params, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' },
            { signal })
        : await client.messages.create(params, { signal });
    } catch (e) { throw mapError(e); }
    if (res.stop_reason === 'refusal') throw { code: 'refused' };
    return res.content.filter(b => b.type === 'text').map(b => b.text).join('');
  }
  return {
    model: m,
    async json(prompt, opts = {}) { return parseJSON(await text(prompt, opts.signal)); },
    async test() { await text('Reply with only the JSON array ["好"].'); return true; },
  };
}
