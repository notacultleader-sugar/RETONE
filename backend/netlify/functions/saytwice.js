// Netlify function: POST { message, tone, userId } -> { text, left: { today, credits } }
//                   POST { status: true, userId }   -> { left: { today, credits }, pro }
//
// Environment variables (set in Netlify > Site settings > Environment variables):
//   ANTHROPIC_API_KEY     - Claude API key from https://console.anthropic.com (starts with sk-ant-)
//   CLAUDE_MODEL          - optional, defaults to claude-haiku-5-5 (cheapest)
//   REVENUECAT_SECRET_KEY - secret API key from RevenueCat (starts with sk_; v1 or v2 both work).
//                           The name must be exactly this, in capitals.
//   PRO_ENTITLEMENT       - optional, defaults to "pro"
//   FREE_DAILY_LIMIT / PRO_DAILY_LIMIT - optional, default 5 and 50 rewrites a day

const Anthropic = require('@anthropic-ai/sdk');
const { connectLambda, getStore } = require('@netlify/blobs');
const TONES = require('./tones');
const { allowance, spend, FREE_DAILY, PRO_DAILY } = require('./limits');

const MAX_CHARS = 1000;

const SYSTEM = [
  'You rewrite text messages in a requested tone.',
  'Keep the original meaning, facts and intent. Do not add new information or promises.',
  'Write it as the sender, in first person, ready to paste into a text.',
  'Match the casualness of a text message unless the tone says otherwise.',
  'Always reply in the same language the message is written in (and the same dialect or mix of languages, e.g. Spanglish). Never translate it to English.',
  'Character tones like pirate or Shakespeare: give that flavour in the message\'s own language, using that language\'s equivalent style, not English words.',
  'Return ONLY the rewritten message. No quotes, no explanations, no options.',
  'If the message asks for something harmful (threats, harassment, illegal acts), reply only with: Sorry, I can\'t rewrite that one. (written in the message\'s language).',
].join(' ');

const headers = {
  'Content-Type': 'application/json',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Content-Type',
};

const reply = (statusCode, body) => ({ statusCode, headers, body: JSON.stringify(body) });

const RC = 'https://api.revenuecat.com';
const rcHeaders = () => ({ Authorization: `Bearer ${process.env.REVENUECAT_SECRET_KEY}` });
const entitlementId = () => process.env.PRO_ENTITLEMENT || 'pro';

// v1 lookup: full subscriber (entitlements + credit pack purchases). Needs a v1 secret key.
async function getSubscriberV1(userId) {
  const res = await fetch(`${RC}/v1/subscribers/${encodeURIComponent(userId)}`, { headers: rcHeaders() });
  if (!res.ok) return { status: res.status, subscriber: null };
  const data = await res.json();
  return { status: res.status, subscriber: data?.subscriber || null };
}

// v2 fallback, for when the key in Netlify is a v2 secret key (v1 answers 401/403 to those).
// Only answers "is this user Pro"; turns it into the same shape hasPro() reads.
let v2Cache = null; // { projectId, entitlementIds: Set }
async function getSubscriberV2(userId) {
  if (!v2Cache) {
    const pr = await fetch(`${RC}/v2/projects`, { headers: rcHeaders() });
    if (!pr.ok) return { status: pr.status, subscriber: null };
    const projectId = (await pr.json())?.items?.[0]?.id;
    if (!projectId) return { status: 404, subscriber: null };
    const er = await fetch(`${RC}/v2/projects/${projectId}/entitlements?limit=100`, { headers: rcHeaders() });
    if (!er.ok) return { status: er.status, subscriber: null };
    const ids = ((await er.json())?.items || []).filter((e) => e.lookup_key === entitlementId()).map((e) => e.id);
    v2Cache = { projectId, entitlementIds: new Set(ids) };
  }
  const res = await fetch(
    `${RC}/v2/projects/${v2Cache.projectId}/customers/${encodeURIComponent(userId)}/active_entitlements`,
    { headers: rcHeaders() },
  );
  if (res.status === 404) return { status: 404, subscriber: null };
  if (!res.ok) return { status: res.status, subscriber: null };
  const active = ((await res.json())?.items || []).find((e) => v2Cache.entitlementIds.has(e.entitlement_id));
  const entitlements = active
    ? { [entitlementId()]: { expires_date: active.expires_at ? new Date(active.expires_at).toISOString() : null } }
    : {};
  return { status: res.status, subscriber: { entitlements } };
}

async function getSubscriber(userId) {
  if (!process.env.REVENUECAT_SECRET_KEY || !userId) return { status: 0, subscriber: null };
  const v1 = await getSubscriberV1(userId);
  if (v1.status !== 401 && v1.status !== 403) {
    if (!v1.subscriber) console.error('RevenueCat v1 lookup failed', v1.status);
    return v1;
  }
  const v2 = await getSubscriberV2(userId);
  if (!v2.subscriber && v2.status !== 404) console.error('RevenueCat lookup failed', v1.status, v2.status);
  return v2;
}

// Monthly and yearly (and any future lifetime unlock) all unlock the same entitlement.
function hasPro(subscriber) {
  const ent = subscriber?.entitlements?.[entitlementId()];
  if (!ent) return false;
  // expires_date null = lifetime purchase
  return ent.expires_date === null || new Date(ent.expires_date) > new Date();
}

// GET ?check=1 : says whether each piece of the backend is set up, without exposing any secret.
async function healthCheck(event) {
  const out = {
    anthropicKey: Boolean(process.env.ANTHROPIC_API_KEY),
    revenuecatKey: Boolean(process.env.REVENUECAT_SECRET_KEY),
  };
  try {
    connectLambda(event);
    await getStore('saytwice-usage').get('health');
    out.storage = 'ok';
  } catch (e) {
    out.storage = `error: ${e.message}`;
  }
  if (out.revenuecatKey) {
    try {
      const v1 = await fetch(`${RC}/v1/subscribers/saytwice-healthcheck`, { headers: rcHeaders() });
      out.revenuecatV1 = v1.status;
      if (v1.status === 401 || v1.status === 403) {
        const v2 = await fetch(`${RC}/v2/projects`, { headers: rcHeaders() });
        out.revenuecatV2 = v2.status;
      }
    } catch (e) {
      out.revenuecat = `error: ${e.message}`;
    }
  }
  return reply(200, out);
}

const claude = new Anthropic(); // reads ANTHROPIC_API_KEY

async function rewrite(message, tonePrompt) {
  let res;
  try {
    res = await claude.messages.create({
      model: process.env.CLAUDE_MODEL || 'claude-haiku-5-5',
      max_tokens: 600,
      // A rewrite doesn't need reasoning; thinking off keeps each one fast and cheap.
      thinking: { type: 'disabled' },
      system: SYSTEM,
      messages: [{ role: 'user', content: `Tone: ${tonePrompt}\n\nMessage:\n${message}` }],
    });
  } catch (e) {
    console.error('Claude error', e?.status, e?.message);
    if (e instanceof Anthropic.RateLimitError || e?.status === 529) {
      throw Object.assign(new Error('Busy right now, try again in a minute.'), { status: 429 });
    }
    throw new Error('The AI had a hiccup. Try again.');
  }
  // A declined message doesn't use up one of the user's rewrites.
  if (res.stop_reason === 'refusal') throw Object.assign(new Error('Sorry, I can\'t rewrite that one.'), { status: 400 });
  const text = res.content.filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
  if (!text) throw new Error('No rewrite came back. Try rewording your message.');
  return text;
}

exports.handler = async (event) => {
  try {
    return await handle(event);
  } catch (e) {
    // Never send back a bare crash: the app shows `error` to the user.
    console.error('Unhandled error', e);
    return reply(500, { error: 'Our server had a hiccup. Try again in a minute.' });
  }
};

async function handle(event) {
  if (event.httpMethod === 'OPTIONS') return reply(204, {});
  if (event.httpMethod === 'GET' && event.queryStringParameters?.check) return healthCheck(event);
  if (event.httpMethod !== 'POST') return reply(405, { error: 'POST only' });

  let body;
  try { body = JSON.parse(event.body || '{}'); } catch { return reply(400, { error: 'Bad request' }); }

  connectLambda(event);
  const userId = body.userId ? String(body.userId) : null;
  const ip = event.headers['x-nf-client-connection-ip'] || String(event.headers['x-forwarded-for'] || 'unknown').split(',')[0].trim();
  const { subscriber } = await getSubscriber(userId).catch((e) => {
    console.error('RevenueCat error', e?.message);
    return { subscriber: null };
  });
  // pretendFree: the app says to treat this user as free (it only ever sends this for someone who isn't
  // Pro, or a TestFlight tester using "Pretend free"). It can only take Pro away, never give it.
  const isPro = hasPro(subscriber) && !body.pretendFree;
  const who = { userId, ip, isPro, subscriber };

  if (body.status) {
    const a = await allowance(who);
    return reply(200, { pro: isPro, left: { today: a.today, credits: a.credits } });
  }

  const message = String(body.message || '').trim();
  const tone = TONES[body.tone];

  if (!message) return reply(400, { error: 'Type a message first.' });
  if (message.length > MAX_CHARS) return reply(400, { error: `Keep it under ${MAX_CHARS} characters.` });
  if (!tone) return reply(400, { error: 'Unknown tone.' });

  // Paywall enforced here too, so nobody can unlock tones by poking the API.
  if (!tone.free && !isPro) return reply(402, { error: 'That tone is part of Pro.' });

  const a = await allowance(who);
  if (a.today <= 0 && a.credits <= 0) {
    return reply(429, {
      code: 'limit',
      pro: isPro,
      left: { today: 0, credits: 0 },
      error: isPro
        ? `You've used today's ${PRO_DAILY} rewrites. Top up, or they refresh tomorrow.`
        : `You've used today's ${FREE_DAILY} free rewrites. Go Pro for ${PRO_DAILY} a day.`,
    });
  }

  try {
    const text = await rewrite(message, tone.prompt);
    const left = await spend(a, who);
    return reply(200, { text, left });
  } catch (e) {
    return reply(e.status || 500, { error: e.message });
  }
}
