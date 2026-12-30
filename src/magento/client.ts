import { createHmac, randomBytes } from 'node:crypto';
import type { Config, OAuthSecrets } from '../config.js';
import type { SearchCriteria } from './search.js';
import type { SearchResults } from './types.js';

const MAX_CONCURRENT = 4;
const MAX_ATTEMPTS = 3;
const TIMEOUT_MS = 30_000;
/** Page size when a report needs every matching record. */
const REPORT_PAGE_SIZE = 200;
const RETRYABLE = new Set([429, 502, 503, 504]);

export class MagentoError extends Error {
  constructor(
    message: string,
    readonly status?: number,
  ) {
    super(message);
    this.name = 'MagentoError';
  }

  /** The endpoint itself does not exist, for example because the module that provides it is not installed. */
  get isMissingRoute(): boolean {
    return this.status === 404 && this.message.includes('does not match any route');
  }
}

/** Percent-encoding as OAuth 1.0 (RFC 5849, section 3.6) requires it. */
const encode = (s: string) =>
  encodeURIComponent(s).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

export function oauthHeader(
  method: string,
  url: URL,
  token: string,
  secrets: OAuthSecrets,
  nonce = randomBytes(16).toString('hex'),
  timestamp = Math.floor(Date.now() / 1000),
): string {
  const oauth: [string, string][] = [
    ['oauth_consumer_key', secrets.consumerKey],
    ['oauth_nonce', nonce],
    ['oauth_signature_method', 'HMAC-SHA256'],
    ['oauth_timestamp', String(timestamp)],
    ['oauth_token', token],
    ['oauth_version', '1.0'],
  ];
  const params = [...url.searchParams, ...oauth]
    .map(([k, v]) => `${encode(k)}=${encode(v)}`)
    .sort()
    .join('&');
  const base = [method, encode(url.origin + url.pathname), encode(params)].join('&');
  const key = `${encode(secrets.consumerSecret)}&${encode(secrets.tokenSecret)}`;
  const signature = createHmac('sha256', key).update(base).digest('base64');
  return `OAuth ${[...oauth, ['oauth_signature', signature] as const].map(([k, v]) => `${k}="${encode(v)}"`).join(', ')}`;
}

export interface ClientOptions {
  fetch?: typeof fetch;
  /** Base delay between retries, in milliseconds. */
  retryDelayMs?: number;
}

/**
 * Talks to Magento's REST API. It can only send GET requests: some of Magento's permissions cover both reading
 * and writing, so the read-only guarantee is enforced here as well as in the Integration's role.
 */
export class MagentoClient {
  /** Store view whose names and prices are returned, or `all` for the default values. */
  storeCode: string;
  private active = 0;
  private waiting: (() => void)[] = [];
  private readonly fetch: typeof fetch;
  private readonly retryDelayMs: number;

  constructor(
    private readonly config: Config,
    options: ClientOptions = {},
  ) {
    this.storeCode = config.storeCode;
    this.fetch = options.fetch ?? fetch;
    this.retryDelayMs = options.retryDelayMs ?? 500;
  }

  async get<T>(path: string, params?: URLSearchParams): Promise<T> {
    const url = new URL(`${this.config.baseUrl}/rest/${this.storeCode}/V1/${path}`);
    // OAuth signs %20, so spaces must not be sent as "+".
    if (params) url.search = params.toString().replaceAll('+', '%20');
    await this.acquire();
    try {
      return await this.request<T>(url);
    } finally {
      this.release();
    }
  }

  /** Reads every match, for reports that add records up. Fails rather than return a total that is missing some. */
  async getAll<T>(path: string, criteria: SearchCriteria, maxRecords: number): Promise<T[]> {
    const read = (page: number) => this.get<SearchResults<T>>(path, criteria.paginate(page, REPORT_PAGE_SIZE).toParams());
    const first = await read(1);
    if (first.total_count > maxRecords) {
      throw new Error(`${first.total_count} records match, and a report can add up at most ${maxRecords}. Choose a shorter period.`);
    }
    const pages = Math.ceil(first.total_count / REPORT_PAGE_SIZE);
    const rest = await Promise.all(Array.from({ length: Math.max(0, pages - 1) }, (_, i) => read(i + 2)));
    return [first, ...rest].flatMap((r) => r.items ?? []);
  }

  private async request<T>(url: URL): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      let response: Response | undefined;
      let failure = '';
      try {
        // Signed again on every attempt, because Magento rejects a repeated OAuth nonce.
        response = await this.fetch(url, {
          headers: { Accept: 'application/json', Authorization: this.authorization(url) },
          redirect: 'error', // never forward credentials to another address
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        if (response.ok) return (await response.json()) as T;
      } catch (error) {
        if (response?.ok) {
          throw new MagentoError('Magento sent a response that is not valid JSON. Check that MAGENTO_BASE_URL points at the store.');
        }
        failure = describeNetworkError(error);
      }
      const retryable = !response || RETRYABLE.has(response.status);
      if (!retryable || attempt >= MAX_ATTEMPTS) {
        if (response) throw await toError(response);
        throw new MagentoError(`Could not reach the Magento store: ${failure}. Check MAGENTO_BASE_URL.`);
      }
      const retryAfter = Number(response?.headers.get('retry-after'));
      await response?.body?.cancel();
      const delay = retryAfter > 0 ? Math.min(retryAfter * 1000, 10_000) : this.retryDelayMs * 2 ** (attempt - 1);
      await new Promise((resolve) => setTimeout(resolve, delay));
    }
  }

  private authorization(url: URL): string {
    const { oauth, accessToken } = this.config;
    return oauth ? oauthHeader('GET', url, accessToken, oauth) : `Bearer ${accessToken}`;
  }

  private async acquire(): Promise<void> {
    if (this.active < MAX_CONCURRENT) this.active++;
    else await new Promise<void>((resolve) => this.waiting.push(resolve)); // takes over the slot being released
  }

  private release(): void {
    const next = this.waiting.shift();
    if (next) next();
    else this.active--;
  }
}

function describeNetworkError(error: unknown): string {
  if (!(error instanceof Error)) return 'unknown error';
  if (error.name === 'TimeoutError') return `no answer within ${TIMEOUT_MS / 1000} seconds`;
  const cause = error.cause as { code?: string; message?: string } | undefined;
  return cause?.code ?? cause?.message ?? error.message;
}

async function toError(response: Response): Promise<MagentoError> {
  const { status } = response;
  const body = (await response.json().catch(() => ({}))) as { message?: string; parameters?: unknown };
  const detail = fillPlaceholders(body.message ?? response.statusText, body.parameters);
  if (status === 401 || status === 403) {
    const hint = detail.includes("isn't authorized")
      ? 'The Integration is missing a permission this tool needs.'
      : 'Magento rejected the credentials. If only MAGENTO_ACCESS_TOKEN is set, either add the three OAuth settings or allow standalone bearer tokens in the Magento Admin.';
    return new MagentoError(`${hint} Magento said: ${detail}`, status);
  }
  return new MagentoError(`Magento answered ${status}: ${detail}`, status);
}

/** Magento sends messages such as `No such entity with %fieldName = %1` with the values listed separately. */
function fillPlaceholders(message: string, parameters: unknown): string {
  if (!parameters || typeof parameters !== 'object') return message;
  const offset = Array.isArray(parameters) ? 1 : 0;
  return Object.entries(parameters).reduce(
    (text, [key, value]) => text.replaceAll(`%${offset ? Number(key) + offset : key}`, String(value)),
    message,
  );
}
