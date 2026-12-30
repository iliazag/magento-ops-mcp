import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dayOf, startOfDay } from '../src/lib/dates.js';
import { plainText, sum } from '../src/lib/format.js';
import { connect, fakeMagento, filters } from './helpers.js';

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));
const stores = { 'store/websites': fixture('websites'), 'store/storeViews': fixture('store-views') };
const none = { items: null, total_count: 0 };

// The fixtures were recorded on this day.
beforeEach(() => void vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-30T12:00:00Z') }));
afterEach(() => void vi.useRealTimers());

describe('dates', () => {
  it('starts days at local midnight, also when the clocks change', () => {
    expect(startOfDay('2026-01-15', 'America/Chicago')).toBe('2026-01-15 06:00:00');
    expect(startOfDay('2026-07-15', 'America/Chicago')).toBe('2026-07-15 05:00:00');
    expect(startOfDay('2026-03-08', 'America/Chicago')).toBe('2026-03-08 06:00:00');
    expect(startOfDay('2026-03-09', 'America/Chicago')).toBe('2026-03-09 05:00:00');
    expect(startOfDay('2026-01-15', 'Asia/Kolkata')).toBe('2026-01-14 18:30:00');
    expect(dayOf(new Date('2026-01-15T03:00:00Z'), 'America/Chicago')).toBe('2026-01-14');
  });
});

describe('formatting', () => {
  it('adds money exactly and turns HTML into text', () => {
    expect(sum([0.1, 0.2, null, undefined])).toBe(0.3);
    expect(plainText('<style>p{}</style><p>Warm &amp; <b>dry</b></p>\n<ul><li>&bull; 5&quot;</li></ul>', 100)).toBe('Warm & dry • 5"');
  });
});

describe('store selection', () => {
  it('lists websites with their store views and leaves out the Admin', async () => {
    const { fetch } = fakeMagento(stores);
    const { data } = await (await connect(fetch))('list_stores');
    expect(data.selected).toBe('all');
    expect(data.websites.map((w: any) => [w.code, w.store_views.map((v: any) => v.code)])).toEqual([
      ['base', ['default']],
      ['outlet', ['outlet_en']],
    ]);
  });

  it('limits every later call to the chosen store, until all are chosen again', async () => {
    const { fetch, requests } = fakeMagento({ ...stores, orders: none, creditmemos: none, products: none, 'customers/search': none });
    const call = await connect(fetch);
    await call('set_store', { store_code: 'outlet_en' });

    const calls = {
      search_orders: 'store_id eq 2',
      find_stuck_orders: 'store_id eq 2',
      sales_summary: 'store_id eq 2',
      list_refunds: 'store_id eq 2',
      search_products: 'website_id eq 2',
      search_customers: 'website_id eq 2',
    };
    for (const [tool, filter] of Object.entries(calls)) {
      requests.length = 0;
      expect((await call(tool, { name: tool === 'search_customers' ? 'kim' : undefined })).isError, tool).toBe(false);
      expect(requests.length, tool).toBeGreaterThan(0);
      for (const { url } of requests) {
        expect(url.pathname, tool).toMatch(/^\/rest\/outlet_en\//);
        expect(filters(url), tool).toContainEqual([filter]);
      }
    }

    await call('set_store', { store_code: 'all' });
    requests.length = 0;
    await call('search_orders');
    expect(requests[0]!.url.pathname).toMatch(/^\/rest\/all\//);
    expect(filters(requests[0]!.url)).toEqual([]);
  });

  it('keeps the current store when the new code does not exist', async () => {
    const { fetch } = fakeMagento(stores);
    const call = await connect(fetch);
    const wrong = await call('set_store', { store_code: 'nope' });
    expect(wrong.isError).toBe(true);
    expect(wrong.text).toContain('default, outlet_en');
    expect((await call('list_stores')).data.selected).toBe('all');
  });

  it('starts with the store from the settings', async () => {
    const { fetch, requests } = fakeMagento({ ...stores, orders: none });
    await (await connect(fetch, { storeCode: 'default' }))('search_orders');
    expect(filters(requests.at(-1)!.url)).toEqual([['store_id eq 1']]);
  });
});

describe('find_stuck_orders', () => {
  it('counts the wait from the last update', async () => {
    const { fetch, requests } = fakeMagento({ orders: fixture('stuck-orders') });
    const { data, text } = await (await connect(fetch))('find_stuck_orders', { days: 14, status: ['pending', 'processing'], page_size: 3 });
    expect(filters(requests[0]!.url)).toEqual([['status eq pending', 'status eq processing'], ['updated_at lteq 2026-12-16 12:00:00']]);
    expect(data.orders.map((o: any) => [o.order_number, o.days_waiting])).toEqual([
      ['000000017', 33],
      ['000000008', 24],
      ['000000016', 19],
    ]);
    expect(text).not.toContain('@');
  });
});

describe('sales_summary', () => {
  it('leaves canceled orders out of revenue and keeps refunds apart', async () => {
    const { fetch, requests } = fakeMagento({ orders: fixture('sales') });
    const { data } = await (await connect(fetch))('sales_summary', { from: '2026-12-25', to: '2026-12-30', group_by: 'status' });
    expect(filters(requests[0]!.url)).toEqual([['created_at gteq 2026-12-25 00:00:00'], ['created_at lt 2026-12-31 00:00:00']]);

    const recorded = fixture('sales').items;
    const canceled = recorded.filter((o: any) => o.state === 'canceled');
    const kept = recorded.filter((o: any) => o.state !== 'canceled');
    const revenue = sum(kept.map((o: any) => o.base_grand_total));
    expect(canceled.length).toBeGreaterThan(0);
    expect(data.totals).toEqual([
      {
        currency: 'USD',
        orders: kept.length,
        revenue,
        refunded: 39.64,
        net_revenue: sum([revenue, -39.64]),
        average_order_value: Math.round((revenue / kept.length) * 100) / 100,
        canceled_orders: canceled.length,
      },
    ]);
    expect(data.breakdown.find((b: any) => b.group === 'closed')).toMatchObject({ orders: 1, revenue: 39.64, net_revenue: 0 });
    expect(data.breakdown.find((b: any) => b.group === 'canceled')).toMatchObject({ orders: 0, revenue: 0, average_order_value: 0 });
  });

  it('puts orders on the local day', async () => {
    const order = { state: 'new', status: 'pending', base_currency_code: 'USD', base_grand_total: 10, created_at: '2026-12-29 03:00:00' };
    const { fetch } = fakeMagento({ orders: { items: [order], total_count: 1 } });
    const { data } = await (await connect(fetch, { timeZone: 'America/Chicago' }))('sales_summary', { group_by: 'day' });
    expect(data.breakdown).toMatchObject([{ group: '2026-12-28', orders: 1 }]);
  });

  it('reads every page', async () => {
    const order = { state: 'new', status: 'pending', base_currency_code: 'USD', base_grand_total: 1, created_at: '2026-12-29 03:00:00' };
    const { fetch, requests } = fakeMagento({
      orders: (url: URL) => ({ items: Array(url.searchParams.get('searchCriteria[currentPage]') === '3' ? 50 : 200).fill(order), total_count: 450 }),
    });
    const { data } = await (await connect(fetch))('sales_summary');
    expect(requests).toHaveLength(3);
    expect(data.totals).toMatchObject([{ orders: 450, revenue: 450 }]);
  });

  it('fails rather than return a partial total', async () => {
    const { fetch } = fakeMagento({ orders: { items: [], total_count: 10_001 } });
    const { isError, text } = await (await connect(fetch))('sales_summary');
    expect(isError).toBe(true);
    expect(text).toContain('shorter period');
  });

  it.each([
    { from: '2025-01-01', to: '2026-12-30' },
    { from: '2026-12-30', to: '2026-12-01' },
  ])('rejects the period %o without calling Magento', async (period) => {
    const { fetch, requests } = fakeMagento({});
    expect((await (await connect(fetch))('sales_summary', period)).isError).toBe(true);
    expect(requests).toHaveLength(0);
  });
});

describe('list_refunds', () => {
  it('adds order numbers and reasons, with contact details masked', async () => {
    const { fetch, requests } = fakeMagento({ creditmemos: fixture('creditmemos'), orders: fixture('creditmemo-orders') });
    const { data } = await (await connect(fetch))('list_refunds', { from: '2026-11-01' });
    expect(data.totals).toEqual([{ currency: 'USD', refunds: 4, amount: 667.44 }]);
    expect(data.refunds[0]).toMatchObject({ order_number: '000000002', items: [{ name: 'Minerva LumaTech™ V-Tee' }], comments: [] });
    expect(data.refunds[1].comments).toEqual(['Wrong size, customer j***@example.com returned it']);
    const lookup = requests.find((r) => r.url.pathname.endsWith('/orders'))!;
    expect(filters(lookup.url)).toEqual([['entity_id eq 2', 'entity_id eq 35', 'entity_id eq 36', 'entity_id eq 37']]);
  });
});

describe('search_products', () => {
  it('looks in names and SKUs, and treats wildcards as plain characters', async () => {
    const { fetch, requests } = fakeMagento({ products: fixture('products-bags') });
    const { data } = await (await connect(fetch))('search_products', { query: '50%_off', enabled: false, visibility: 'hidden' });
    expect(filters(requests[0]!.url)).toEqual([['name like %50\\%\\_off%', 'sku like %50\\%\\_off%'], ['status eq 2'], ['visibility eq 1']]);
    expect(data.products[0]).toMatchObject({ sku: '24-MB01', enabled: true, visibility: 'catalog_and_search', price: 34 });
  });
});

describe('get_product', () => {
  it('combines the product with its stock', async () => {
    const { fetch } = fakeMagento({
      products: fixture('product-24-MB05'),
      'stockItems/24-MB05': { manage_stock: true, is_in_stock: true, qty: 9 },
      'inventory/stock-resolver/website/base': { stock_id: 1 },
      'inventory/get-product-salable-quantity/24-MB05/1': 4,
    });
    const { data } = await (await connect(fetch))('get_product', { sku: '24-MB05' });
    expect(data.product).toMatchObject({
      name: 'Wayfarer Messenger Bag',
      price: 45,
      stock: { tracked: true, in_stock: true, quantity: 9, salable_quantity: 4 },
    });
    expect(data.product.images.length).toBeGreaterThan(0);
    expect(data.product.description).not.toMatch(/<|&\w+;/);
  });

  it('gives a configurable product variants instead of a price of zero', async () => {
    const { fetch } = fakeMagento({ products: fixture('product-MH01') });
    const { data, text } = await (await connect(fetch))('get_product', { sku: 'MH01' });
    expect(data.product).toMatchObject({ type: 'configurable', variant_count: 15 });
    expect(data.product).not.toHaveProperty('price');
    expect(text).toContain('Price: set by its variants or parts');
  });

  it('says so when the SKU does not exist', async () => {
    const { fetch } = fakeMagento({ products: none });
    const { isError, text } = await (await connect(fetch))('get_product', { sku: 'NOPE' });
    expect(isError).toBe(true);
    expect(text).toContain('NOPE');
  });
});

describe('catalog_health', () => {
  it('groups products by problem', async () => {
    const bag = { id: 1, sku: 'BAG', name: 'Bag', status: 1 };
    const { fetch } = fakeMagento({
      products: (url: URL) => {
        const wanted = filters(url).flat();
        if (wanted.includes('price lteq 0')) return { items: [{ sku: 'BALL', name: 'Ball' }], total_count: 7 };
        if (wanted.includes('image eq no_selection')) return none;
        if (wanted.includes('entity_id eq 1')) return { items: [bag], total_count: 1 };
        return { items: [bag], total_count: 40 };
      },
      'stockItems/lowStock/': { items: [{ product_id: 1, qty: 0, manage_stock: true }], total_count: 1 },
    });
    const { data } = await (await connect(fetch))('catalog_health', { limit: 1 });
    expect(data).toEqual({
      enabled_products: 40,
      out_of_stock: { total: 1, products: [{ sku: 'BAG', name: 'Bag' }], truncated: false },
      zero_price: { total: 7, products: [{ sku: 'BALL', name: 'Ball' }] },
      missing_image: { total: 0, products: [] },
    });
  });
});

describe('search_customers', () => {
  it('masks contact details and leaves out the date of birth and street', async () => {
    const { fetch, requests } = fakeMagento({ 'customers/search': fixture('customers') });
    const { data, text } = await (await connect(fetch))('search_customers', { name: 'costello ver' });
    expect(filters(requests[0]!.url)).toEqual([
      ['firstname like %costello%', 'lastname like %costello%'],
      ['firstname like %ver%', 'lastname like %ver%'],
    ]);
    expect(data.customers).toEqual([
      {
        customer_id: 1,
        name: 'Veronica Costello',
        email: 'r***@example.com',
        phone: '***26',
        city: 'Calder',
        country: 'US',
        customer_since: '2026-12-30T06:26:05Z',
        created_in: 'Default Store View',
      },
    ]);
    expect(JSON.stringify(data) + text).not.toMatch(/1973|Honey Bluff|roni_cost/);
  });

  it('asks for something to search for', async () => {
    const { fetch, requests } = fakeMagento({});
    expect((await (await connect(fetch))('search_customers')).isError).toBe(true);
    expect(requests).toHaveLength(0);
  });
});

describe('prompts', () => {
  const textOf = async (args: { name: string; arguments?: Record<string, string> }, overrides = {}) => {
    const { client } = await connect(fakeMagento({}).fetch, overrides);
    return ((await client.getPrompt(args)).messages[0]!.content as { text: string }).text;
  };

  it('fills in yesterday in the store time zone and the same weekday before', async () => {
    vi.setSystemTime('2026-12-30T03:00:00Z');
    const text = await textOf({ name: 'daily_operations_report' }, { timeZone: 'America/Chicago' });
    expect(text).toContain('for 2026-12-28');
    expect(text).toContain('2026-12-21');
    expect(await textOf({ name: 'daily_operations_report', arguments: { date: '2026-11-02' } })).toContain('for 2026-11-02');
  });

  it('only name tools that exist', async () => {
    const { client } = await connect(fakeMagento({}).fetch);
    const tools = (await client.listTools()).tools.map((t) => t.name);
    for (const name of ['daily_operations_report', 'catalog_cleanup']) {
      const mentioned = (await textOf({ name })).match(/\b[a-z]+(?:_[a-z]+)+\b/g) ?? [];
      expect(mentioned.length).toBeGreaterThan(0);
      expect(tools).toEqual(expect.arrayContaining(mentioned));
    }
  });
});
