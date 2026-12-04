// Company email addresses. Each employee signs in with name@EMAIL_DOMAIN, and Cloudflare Email Routing forwards mail
// sent to that address to EMAIL_FORWARD_TO (the owner's verified inbox). Cloudflare holds no mailbox or password for
// the address: the password belongs to this app only.
//
// With EMAIL_CATCH_ALL="true" the zone's catch-all rule already forwards every address at the domain, so there is
// nothing to create per person. Otherwise a rule is made for each address with the Cloudflare API, which needs
// CLOUDFLARE_EMAIL_TOKEN (`wrangler secret put`), a token limited to "Email Routing Rules: Edit" on the zone. Without
// either, logins are still created; they just have no forwarding until an admin retries.
import type { MailInfo, MailboxState } from '../src/company-email';
import { log } from './observe';

declare global {
  interface Env {
    CLOUDFLARE_EMAIL_TOKEN?: string;
  }
}

const API = 'https://api.cloudflare.com/client/v4';

export const mailDomain = (env: Env) => (env.EMAIL_DOMAIN as string | undefined)?.trim().toLowerCase() || null;
const catchAll = (env: Env) => !!mailDomain(env) && (env.EMAIL_CATCH_ALL as string | undefined) === 'true';
const canForward = (env: Env) => catchAll(env) || !!(mailDomain(env) && env.EMAIL_ZONE_ID && env.EMAIL_FORWARD_TO && env.CLOUDFLARE_EMAIL_TOKEN);

export const mailInfo = (env: Env): MailInfo => ({
  domain: mailDomain(env), forwardTo: mailDomain(env) ? env.EMAIL_FORWARD_TO ?? null : null, forwarding: canForward(env),
});

export const isCompanyAddress = (env: Env, email: string) => !!mailDomain(env) && email.endsWith(`@${mailDomain(env)}`);

export function mailboxState(env: Env, u: { email: string; mail_rule_id?: string | null }): MailboxState {
  if (!isCompanyAddress(env, u.email)) return null;
  return catchAll(env) || u.mail_rule_id ? 'forwarding' : 'none';
}

type RuleResponse = { success?: boolean; result?: { id?: string } | null; errors?: { message?: string }[] } | null;

/** Adds the forwarding rule for one address. Never throws: the login exists either way, so a failure is reported. */
export async function createForward(env: Env, address: string, name: string): Promise<{ ruleId: string } | { error: string }> {
  if (catchAll(env)) return { ruleId: 'catch-all' };
  if (!canForward(env)) return { error: 'Mail forwarding is not set up yet.' };
  try {
    const res = await fetch(`${API}/zones/${env.EMAIL_ZONE_ID}/email/routing/rules`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.CLOUDFLARE_EMAIL_TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        name: `Studio99 staff: ${name}`.slice(0, 256), enabled: true,
        matchers: [{ type: 'literal', field: 'to', value: address }],
        actions: [{ type: 'forward', value: [env.EMAIL_FORWARD_TO] }],
      }),
    });
    const data = await res.json().catch(() => null) as RuleResponse;
    if (res.ok && data?.success && data.result?.id) return { ruleId: data.result.id };
    const reason = data?.errors?.map((e) => e.message).filter(Boolean).join('; ') || `Cloudflare answered ${res.status}`;
    log('warn', 'mail.rule_failed', { address, status: res.status, reason: reason.slice(0, 300) });
    return { error: `Cloudflare did not add forwarding: ${reason}`.slice(0, 300) };
  } catch (err) {
    log('warn', 'mail.rule_failed', { address, reason: String(err).slice(0, 300) });
    return { error: 'Could not reach Cloudflare to add forwarding.' };
  }
}
