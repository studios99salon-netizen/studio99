export const DEMO_EMAIL = 'demo@studio99.example';
export const DEMO_DATABASE = 'studio99_client_demo';
export const DEMO_TOKEN_PREFIX = 'demo_';

export function bearer(header: string | undefined): string | null {
  return header?.match(/^Bearer\s+(.+)$/i)?.[1].trim() ?? null;
}

export const isDemoToken = (header: string | undefined) => bearer(header)?.startsWith(DEMO_TOKEN_PREFIX) ?? false;
