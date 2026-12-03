import { database } from './db';
import { DEMO_DATABASE } from './demo';
import { isValidTimezone } from './geo';
import { DEFAULT_RULES, validateRules, type Rules } from './rules';

export interface Policy { timezone: string; rules: Rules }

// Timezone and work rules change rarely but are read on nearly every attendance request,
// so each Worker isolate keeps them briefly. Other isolates pick up an admin change within the TTL.
const TTL_MS = 30_000;
let cached: { policy: Policy; at: number } | null = null;

export async function getPolicy(env: Env): Promise<Policy> {
  if (env.MONGODB_DB === DEMO_DATABASE) return { timezone: 'Asia/Kolkata', rules: DEFAULT_RULES };
  if (cached && Date.now() - cached.at < TTL_MS) return cached.policy;
  const results = await database(env).settings.find({ _id: { $in: ['timezone', 'rules'] } });
  const map = new Map(results.map((r) => [r._id, r.value]));
  const tz = map.get('timezone') ?? env.DEFAULT_TIMEZONE;
  let rules = DEFAULT_RULES;
  try { rules = validateRules(JSON.parse(map.get('rules') ?? '{}')); } catch { /* fall back to defaults */ }
  const policy = { timezone: isValidTimezone(tz) ? tz : 'UTC', rules };
  cached = { policy, at: Date.now() };
  return policy;
}

export async function getTimezone(env: Env): Promise<string> {
  return (await getPolicy(env)).timezone;
}

/** Called after an admin saves settings so this isolate serves the new values at once. */
export function forgetPolicy() {
  cached = null;
}
