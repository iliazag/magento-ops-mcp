import * as z from 'zod';

const bool = z
  .enum(['true', 'false'])
  .default('false')
  .transform((v) => v === 'true');

const schema = z
  .object({
    MAGENTO_BASE_URL: z.url({ protocol: /^https?$/ }).transform((u) => u.replace(/\/+$/, '')),
    MAGENTO_ACCESS_TOKEN: z.string().min(1),
    MAGENTO_ACCESS_TOKEN_SECRET: z.string().min(1).optional(),
    MAGENTO_CONSUMER_KEY: z.string().min(1).optional(),
    MAGENTO_CONSUMER_SECRET: z.string().min(1).optional(),
    MAGENTO_STORE_CODE: z.string().regex(/^[a-z]\w*$/i).default('all'),
    MAGENTO_WEBSITE_CODE: z.string().regex(/^[a-z]\w*$/i).default('base'),
    MAGENTO_SHOW_PII: bool,
  })
  .refine(
    (e) => {
      const oauth = [e.MAGENTO_ACCESS_TOKEN_SECRET, e.MAGENTO_CONSUMER_KEY, e.MAGENTO_CONSUMER_SECRET];
      return oauth.every(Boolean) || !oauth.some(Boolean);
    },
    'For OAuth, set MAGENTO_ACCESS_TOKEN_SECRET, MAGENTO_CONSUMER_KEY and MAGENTO_CONSUMER_SECRET together',
  );

export interface OAuthSecrets {
  consumerKey: string;
  consumerSecret: string;
  tokenSecret: string;
}

export interface Config {
  baseUrl: string;
  accessToken: string;
  /** When set, requests are signed with OAuth 1.0. Otherwise the access token is sent as a bearer token. */
  oauth?: OAuthSecrets;
  storeCode: string;
  websiteCode: string;
  showPii: boolean;
}

/** Reads settings from the environment. Error messages name the setting but never repeat its value. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  // MCP clients often pass unset options through as empty strings.
  const present = Object.fromEntries(Object.entries(env).filter(([, v]) => v !== ''));
  const parsed = schema.safeParse(present);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message));
    throw new Error(`Invalid configuration:\n- ${problems.join('\n- ')}`);
  }
  const e = parsed.data;
  return {
    baseUrl: e.MAGENTO_BASE_URL,
    accessToken: e.MAGENTO_ACCESS_TOKEN,
    ...(e.MAGENTO_CONSUMER_KEY && {
      oauth: {
        consumerKey: e.MAGENTO_CONSUMER_KEY,
        consumerSecret: e.MAGENTO_CONSUMER_SECRET!,
        tokenSecret: e.MAGENTO_ACCESS_TOKEN_SECRET!,
      },
    }),
    storeCode: e.MAGENTO_STORE_CODE,
    websiteCode: e.MAGENTO_WEBSITE_CODE,
    showPii: e.MAGENTO_SHOW_PII,
  };
}
