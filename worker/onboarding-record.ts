import { neon } from '@neondatabase/serverless';
import { database, type UserDoc } from './db';

type Registration = Pick<UserDoc, 'id' | 'name' | 'created_at' | 'birth_year' | 'gender'>;

export async function writeRegistration(url: string, person: Registration) {
  if (new URL(url).pathname !== '/studio99_onboarding') throw new Error('Wrong onboarding database');
  if (!person.birth_year || !person.gender) throw new Error('Missing signup fields');
  const registered = new Date(person.created_at * 1000);
  const age = registered.getUTCFullYear() - person.birth_year;
  const sql = neon(url, { fetchOptions: { signal: AbortSignal.timeout(5000) } });
  await sql`INSERT INTO public.employee_onboarding
    (employee_id, full_name, age_at_signup, gender, registered_at)
    VALUES (${person.id}, ${person.name}, ${age}, ${person.gender}, ${registered.toISOString()})
    ON CONFLICT DO NOTHING`;
}

// Only new profiles carry this marker. An interrupted write or acknowledgement
// can be retried safely without collecting data from returning employees.
export async function deliverRegistration(env: Env, person: Registration) {
  const url = (env as Env & { ONBOARDING_DATABASE_URL?: string }).ONBOARDING_DATABASE_URL;
  if (!url || env.MONGODB_DB !== 'studio99') return;
  try {
    await writeRegistration(url, person);
    await database(env).users.updateOne({ _id: person.id, onboarding_pending: true }, { $unset: { onboarding_pending: 1 } });
  } catch {
    // Never log the driver error (it can include values from the submitted row).
    console.error('onboarding.delivery_pending');
  }
}

export async function retryRegistrations(env: Env) {
  const pending = await database(env).users.find({ onboarding_pending: true }, {
    projection: { name: 1, id: 1, created_at: 1, birth_year: 1, gender: 1 }, limit: 25,
  });
  for (const person of pending) await deliverRegistration(env, person);
}
