import { HTTPException } from 'hono/http-exception';

export function usualHours(start: unknown, end: unknown) {
  const valid = (v: unknown): v is string => typeof v === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(v);
  if (!valid(start) || !valid(end) || start === end) {
    throw new HTTPException(400, { message: 'Choose different clock-in and clock-out times.' });
  }
  return { start, end };
}
