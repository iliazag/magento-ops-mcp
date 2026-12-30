import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { MagentoClient, oauthHeader } from '../src/magento/client.js';
import { SearchCriteria } from '../src/magento/search.js';
import { config, fakeMagento, filters } from './helpers.js';

const client = (fetch: typeof globalThis.fetch, extra = {}) => new MagentoClient({ ...config, ...extra }, { fetch, retryDelayMs: 1 });

describe('MagentoClient', () => {
  it('sends the token as a bearer header, and only GET requests', async () => {
    const { fetch, requests } = fakeMagento({ orders: { ok: true } });
    await client(fetch).get('orders');
    const { init, url } = requests[0]!;
    expect(url.href).toBe('https://store.test/rest/all/V1/orders');
    expect(init.headers).toMatchObject({ Authorization: 'Bearer secret-token' });
    expect(init.method).toBeUndefined();
    expect(init.redirect).toBe('error');
  });

  it('retries when the store is busy, then succeeds', async () => {
    let calls = 0;
    const { fetch } = fakeMagento({ orders: () => (++calls < 3 ? new Response('', { status: 503 }) : { calls }) });
    expect(await client(fetch).get('orders')).toEqual({ calls: 3 });
  });

  it('does not retry a rejected request, and fills in the values of the message', async () => {
    const { fetch, requests } = fakeMagento({
      orders: () => Response.json({ message: "The consumer isn't authorized to access %resources.", parameters: { resources: 'Magento_Sales::actions_view' } }, { status: 401 }),
    });
    await expect(client(fetch).get('orders')).rejects.toThrow(/missing a permission.*Magento_Sales::actions_view/);
    expect(requests).toHaveLength(1);
  });

  it('never puts the token in an error', async () => {
    const fetch = (async () => {
      throw new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } });
    }) as unknown as typeof globalThis.fetch;
    const error = await client(fetch).get('orders').catch((e: Error) => e);
    expect((error as Error).message).toMatch(/ECONNREFUSED/);
    expect(JSON.stringify(error) + String(error)).not.toContain('secret-token');
  });

  it('runs at most four requests at a time', async () => {
    let active = 0;
    let peak = 0;
    const fetch = (async () => {
      peak = Math.max(peak, ++active);
      await new Promise((r) => setTimeout(r, 5));
      active--;
      return Response.json({});
    }) as unknown as typeof globalThis.fetch;
    const c = client(fetch);
    await Promise.all(Array.from({ length: 12 }, () => c.get('orders')));
    expect(peak).toBe(4);
  });
});

describe('oauthHeader', () => {
  it('signs a request with a query string', () => {
    // Expected value computed independently with Python's hmac module.
    const header = oauthHeader(
      'GET',
      new URL('http://photos.example.net/photos?file=vacation.jpg&size=original'),
      'nnch734d00sl2jdk',
      { consumerKey: 'dpf43f3p2l4k3l03', consumerSecret: 'kd94hf93k423kf44', tokenSecret: 'pfkkdhi9sl3r4s00' },
      'chapoH',
      137131202,
    );
    expect(header).toContain('oauth_signature="rAAvYu1BQL0v7E7CJl81nKGKZdQr4XFo7E7vbGJxPz4%3D"');
  });
});

describe('SearchCriteria', () => {
  it('ANDs groups and ORs the filters inside one', () => {
    const params = new SearchCriteria()
      .where({ field: 'status', value: 'pending' }, { field: 'status', value: 'holded' })
      .where({ field: 'grand_total', value: 100, condition: 'gt' })
      .orderBy('created_at', 'DESC')
      .paginate(2, 10)
      .toParams();
    expect(filters(new URL(`https://x.test/?${params}`))).toEqual([['status eq pending', 'status eq holded'], ['grand_total gt 100']]);
    expect(params.get('searchCriteria[sortOrders][0][direction]')).toBe('DESC');
    expect(params.get('searchCriteria[currentPage]')).toBe('2');
  });

  it('gives every filter a two-digit index, which Magento needs to verify OAuth signatures', () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ field: 'sku', value: i }));
    const indexes = [...new SearchCriteria().where(...many).toParams().keys()].flatMap((k) => /\[filters]\[(\d+)]/.exec(k)?.[1] ?? []);
    expect(indexes.every((i) => i.length === 2)).toBe(true);
  });
});

describe('loadConfig', () => {
  const env = { MAGENTO_BASE_URL: 'https://store.test/', MAGENTO_ACCESS_TOKEN: 't0ken' };

  it('works with a token alone and treats empty settings as unset', () => {
    const loaded = loadConfig({ ...env, MAGENTO_CONSUMER_KEY: '' });
    expect(loaded).toMatchObject({ baseUrl: 'https://store.test', storeCode: 'all', showPii: false });
    expect(loaded.oauth).toBeUndefined();
  });

  it('refuses a partial set of OAuth settings without repeating any value', () => {
    expect(() => loadConfig({ ...env, MAGENTO_CONSUMER_KEY: 'k3y' })).toThrow(/together/);
    expect(() => loadConfig({ ...env, MAGENTO_CONSUMER_KEY: 'k3y' })).not.toThrow(/k3y|t0ken/);
  });

  it('refuses a time zone it does not know', () => {
    expect(loadConfig({ ...env, MAGENTO_TIMEZONE: 'America/Chicago' }).timeZone).toBe('America/Chicago');
    expect(() => loadConfig({ ...env, MAGENTO_TIMEZONE: 'Chicago' })).toThrow(/time zone name/);
  });
});
