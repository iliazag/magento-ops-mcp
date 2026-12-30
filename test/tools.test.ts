import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { createRedactor } from '../src/lib/redact.js';
import { connect, fakeMagento, filters } from './helpers.js';

const fixture = (name: string) => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));

describe('search_orders', () => {
  it('turns its inputs into Magento filters, with whole days', async () => {
    const { fetch, requests } = fakeMagento({ orders: fixture('orders-pending') });
    const call = await connect(fetch);
    const { data, text } = await call('search_orders', { status: ['pending', 'holded'], created_from: '2026-02-01', created_to: '2026-02-28', page_size: 2 });
    expect(filters(requests[0]!.url)).toEqual([
      ['status eq pending', 'status eq holded'],
      ['created_at gteq 2026-02-01 00:00:00'],
      ['created_at lt 2026-03-01 00:00:00'],
    ]);
    expect(data).toMatchObject({ total: 6, page: 1, has_more: true });
    expect(data.orders).toHaveLength(2);
    expect(text).toContain('6 orders found. Showing 2 on page 1.');
  });

  it('masks emails unless personal data is allowed', async () => {
    const { fetch } = fakeMagento({ orders: fixture('orders-pending') });
    const masked = await (await connect(fetch))('search_orders');
    expect(masked.data.orders[0].customer_email).toBe('a***@example.com');
    const shown = await (await connect(fetch, { showPii: true }))('search_orders');
    expect(shown.data.orders[0].customer_email).toBe('ada.moreno@example.com');
  });

  it('returns nothing for a page past the end, where Magento repeats the last page', async () => {
    const { fetch } = fakeMagento({ orders: fixture('orders-pending') });
    const { data } = await (await connect(fetch))('search_orders', { page: 9 });
    expect(data).toMatchObject({ orders: [], total: 6, has_more: false });
  });

  it('rejects a reversed date range without calling Magento', async () => {
    const { fetch, requests } = fakeMagento({});
    const { isError } = await (await connect(fetch))('search_orders', { created_from: '2026-02-02', created_to: '2026-02-01' });
    expect(isError).toBe(true);
    expect(requests).toHaveLength(0);
  });
});

describe('get_order', () => {
  const shipments = { items: [{ increment_id: '000000005', created_at: '2026-12-01 10:00:00', tracks: [{ title: 'UPS', track_number: '1Z999' }] }], total_count: 1 };

  it('shows items, totals, shipments and comments with addresses masked', async () => {
    const { fetch } = fakeMagento({ orders: fixture('order-000000017'), shipments });
    const { data, text } = await (await connect(fetch))('get_order', { order_number: '000000017' });
    expect(data.order).toMatchObject({
      order_number: '000000017',
      status: 'processing',
      totals: { subtotal: 234, paid: 228.8, due: 0 },
      shipping_address: { street: ['***'], city: 'Austin', telephone: '***14' },
      shipments: [{ shipment_number: '000000005', tracking: [{ carrier: 'UPS', number: '1Z999' }] }],
      comments: [{ text: 'Waiting for the warehouse to confirm stock.', visible_to_customer: false }],
    });
    expect(data.order.items).toHaveLength(3);
    expect(data.order.items[2].name).toBe('Harmony Lumaflex™ Strength Band Kit');
    expect(JSON.stringify(data) + text).not.toMatch(/Example Street|grace\.kim|512-555/i);
  });

  it('still shows the order when the Integration may not read shipments', async () => {
    const { fetch } = fakeMagento({
      orders: fixture('order-000000017'),
      shipments: () => Response.json({ message: "The consumer isn't authorized to access %resources." }, { status: 401 }),
    });
    const { data, isError, text } = await (await connect(fetch))('get_order', { order_number: '000000017' });
    expect(isError).toBe(false);
    expect(data.order.shipments).toBeUndefined();
    expect(text).toContain('lacks the Shipments permission');
  });

  it('says so when the order does not exist', async () => {
    const { fetch } = fakeMagento({ orders: { items: [], total_count: 0 } });
    const { isError, text } = await (await connect(fetch))('get_order', { order_number: '42' });
    expect(isError).toBe(true);
    expect(text).toContain('No order has the number 42');
  });
});

describe('low_stock', () => {
  const catalog = [
    { id: 1, sku: 'BAG', name: 'Bag', status: 1 },
    { id: 2, sku: 'MAT', name: 'Mat', status: 1 },
    { id: 3, sku: 'EBOOK', name: 'E-book', status: 1 },
  ];
  /** Answers like Magento, which leaves out products of other types on its own. */
  const products = (url: URL) => {
    const wanted = filters(url)[0]!;
    const items = catalog.filter((p) => wanted.includes(`sku eq ${p.sku}`) || wanted.includes(`entity_id eq ${p.id}`));
    return { items, total_count: items.length };
  };
  const msi = {
    'inventory/stock-resolver/website/base': { stock_id: 1 },
    'inventory/get-sources-assigned-to-stock-ordered-by-priority/1': [{ source_code: 'default', enabled: true }],
    'inventory/source-items': {
      items: ['SHIRT-CONFIGURABLE', 'EBOOK', 'BAG', 'MAT'].map((sku, i) => ({ sku, source_code: 'default', quantity: i * 4, status: 1 })),
      total_count: 4,
    },
    products,
    'inventory/get-product-salable-quantity/BAG/1': 2,
    'inventory/get-product-salable-quantity/MAT/1': 12,
    'inventory/get-product-salable-quantity/EBOOK/1': 0,
    'stockItems/BAG': { manage_stock: true },
    'stockItems/EBOOK': { manage_stock: false },
  };

  it('uses salable quantity, leaving out composite products and ones that do not track stock', async () => {
    const { fetch, requests } = fakeMagento(msi);
    const { data } = await (await connect(fetch))('low_stock');
    expect(data).toMatchObject({
      basis: 'salable_quantity',
      total: 1,
      products: [{ sku: 'BAG', quantity: 2, physical_quantity: 8 }],
      truncated: false,
      unchecked_skus: [],
    });
    const lookup = requests.find((r) => r.url.pathname.endsWith('/products'))!;
    expect(filters(lookup.url).slice(1)).toEqual([['type_id in simple,virtual,downloadable'], ['status eq 1']]);
  });

  it('reports a SKU it could not read instead of failing', async () => {
    const { fetch } = fakeMagento({ ...msi, 'inventory/get-product-salable-quantity/BAG/1': undefined });
    const { data, isError } = await (await connect(fetch))('low_stock');
    expect(isError).toBe(false);
    expect(data).toMatchObject({ total: 0, unchecked_skus: ['BAG'] });
  });

  it('falls back to raw stock without multi-source inventory', async () => {
    const { fetch } = fakeMagento({
      'stockItems/lowStock/': {
        items: [
          { product_id: 1, qty: 3, manage_stock: true },
          { product_id: 3, qty: 0, manage_stock: false },
        ],
        total_count: 2,
      },
      products,
    });
    const { data } = await (await connect(fetch))('low_stock');
    expect(data).toMatchObject({ basis: 'stock_quantity', products: [{ sku: 'BAG', quantity: 3 }] });
  });

  it('explains an unknown website', async () => {
    const { fetch } = fakeMagento({
      'inventory/stock-resolver/website/nope': () => Response.json({ message: 'No linked stock found' }, { status: 404 }),
    });
    const { isError, text } = await (await connect(fetch))('low_stock', { website_code: 'nope' });
    expect(isError).toBe(true);
    expect(text).toContain('"nope"');
  });
});

describe('redaction of free text', () => {
  const { text } = createRedactor(false);
  it('masks emails and phone numbers but keeps order numbers, amounts and dates', () => {
    expect(text('Call 512-555-0142 or mail jo.b@shop.co.uk')).toBe('Call ***42 or mail j***@shop.co.uk');
    expect(text('Refunded $150.00 for order #000000017 on 2026-12-30')).toBe('Refunded $150.00 for order #000000017 on 2026-12-30');
  });
});
