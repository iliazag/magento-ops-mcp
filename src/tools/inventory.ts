import * as z from 'zod';
import { compact, plainName, plural } from '../lib/format.js';
import { MagentoError, type MagentoClient } from '../magento/client.js';
import { SearchCriteria, type Filter } from '../magento/search.js';
import type { Product, SearchResults, SourceItem, StockItem } from '../magento/types.js';
import { READ_ONLY, result, type ToolContext } from './shared.js';

/** Each candidate costs one request for its salable quantity, so the number is bounded. */
const MAX_CANDIDATES = 200;
/** Products with this much more physical stock than the threshold are still checked, as open orders may have reserved it. */
const RESERVED_MARGIN = 20;
/** Stock records are read in pages of this size, up to MAX_PAGES. */
const PAGE_SIZE = 200;
const MAX_PAGES = 5;
const PRODUCTS_PER_REQUEST = 20;
export const ENABLED = 1;
/** Configurable, bundle and grouped products have stock records but no quantity of their own. */
export const STOCKED_TYPES = 'simple,virtual,downloadable';

interface StockLevel {
  product: Product;
  quantity: number;
  physical?: number;
}

interface Scan {
  basis: 'salable_quantity' | 'stock_quantity';
  levels: StockLevel[];
  /** More products matched than were checked. */
  truncated: boolean;
  /** SKUs whose quantity Magento would not give, for example because the web server rejects a slash in the address. */
  unchecked: string[];
}

interface ScanOptions {
  threshold: number;
  includeDisabled: boolean;
  /** Extra filter for the products, such as the website they are sold on. */
  only?: Filter[];
}

export function registerInventoryTools({ server, magento, config, scope }: ToolContext): void {
  server.registerTool(
    'low_stock',
    {
      title: 'Low stock',
      description:
        'List products at or below a stock threshold, lowest first. On stores with multi-source inventory this uses salable quantity, ' +
        'which is physical stock minus what open orders have reserved. Otherwise it uses raw stock. ' +
        'Products that do not track stock are left out.',
      inputSchema: z.object({
        threshold: z.number().min(0).max(1_000_000).default(5).describe('Include products with this quantity or less'),
        website_code: z.string().regex(/^\w+$/).optional().describe('Website whose stock to check. Defaults to the website of the selected store'),
        include_disabled: z.boolean().default(false).describe('Also list products that are disabled in the catalog'),
        limit: z.number().int().min(1).max(100).default(25),
      }),
      outputSchema: z.object({
        basis: z.enum(['salable_quantity', 'stock_quantity']),
        threshold: z.number(),
        total: z.number().describe('Matching products among those checked'),
        products: z.array(
          z.object({
            sku: z.string(),
            name: z.string(),
            enabled: z.boolean(),
            quantity: z.number(),
            physical_quantity: z.number().optional().describe('Units in the warehouses, before reservations'),
          }),
        ),
        truncated: z.boolean().describe('True when the store has more low-stock candidates than were checked'),
        unchecked_skus: z.array(z.string()).describe('SKUs whose quantity could not be read'),
      }),
      annotations: READ_ONLY,
    },
    async ({ threshold, website_code, include_disabled, limit }) => {
      const store = await scope.current();
      const scan = await scanStock(magento, website_code ?? store?.websiteCode ?? config.websiteCode, {
        threshold,
        includeDisabled: include_disabled,
        // An explicit website may differ from the selected store's, so its products are not filtered.
        ...(!website_code && { only: await scope.byWebsite() }),
      });
      const matches = scan.levels
        .map(({ product, quantity, physical }) =>
          compact({
            sku: product.sku,
            name: plainName(product.name),
            enabled: product.status === ENABLED,
            quantity,
            physical_quantity: physical,
          }),
        )
        .sort((a, b) => a.quantity - b.quantity || a.sku.localeCompare(b.sku));
      const shown = matches.slice(0, limit);

      const label = scan.basis === 'salable_quantity' ? 'salable units' : 'units in stock';
      const lines = [
        `${plural(matches.length, 'product')} at or below ${threshold} ${label}.${shown.length < matches.length ? ` Showing the lowest ${shown.length}.` : ''}`,
        ...shown.map((p) => `${p.quantity} | ${p.name} (${p.sku})`),
      ];
      if (scan.truncated) lines.push(`The store has more low-stock candidates than were checked, so there may be more. Lower the threshold to narrow it down.`);
      if (scan.unchecked.length) lines.push(`Could not read ${plural(scan.unchecked.length, 'SKU')}: ${scan.unchecked.slice(0, 5).join(', ')}.`);
      return result(lines.join('\n'), {
        basis: scan.basis,
        threshold,
        total: matches.length,
        products: shown,
        truncated: scan.truncated,
        unchecked_skus: scan.unchecked,
      });
    },
  );
}

export async function scanStock(magento: MagentoClient, website: string, options: ScanOptions): Promise<Scan> {
  let stockId: number;
  try {
    ({ stock_id: stockId } = await magento.get<{ stock_id: number }>(`inventory/stock-resolver/website/${website}`));
  } catch (error) {
    if (error instanceof MagentoError && error.isMissingRoute) return scanLegacyStock(magento, options);
    if (error instanceof MagentoError && error.status === 404) {
      throw new Error(`No stock is assigned to a website with the code "${website}". Check the website code.`);
    }
    throw error;
  }
  return scanSalableStock(magento, stockId, options);
}

async function scanSalableStock(magento: MagentoClient, stockId: number, options: ScanOptions): Promise<Scan> {
  const basis = 'salable_quantity';
  const sources = await magento.get<{ source_code: string; enabled: boolean }[]>(
    `inventory/get-sources-assigned-to-stock-ordered-by-priority/${stockId}`,
  );
  const codes = sources.filter((s) => s.enabled).map((s) => s.source_code);
  if (!codes.length) return { basis, levels: [], truncated: false, unchecked: [] };

  const candidates = new Map<string, { product: Product; physical?: number }>();
  let more = true;
  for (let page = 1; more && page <= MAX_PAGES && candidates.size < MAX_CANDIDATES; page++) {
    const found = await magento.get<SearchResults<SourceItem>>(
      'inventory/source-items',
      new SearchCriteria()
        .where(...codes.map((value) => ({ field: 'source_code', value })))
        .where({ field: 'quantity', value: options.threshold + RESERVED_MARGIN, condition: 'lteq' })
        .orderBy('quantity')
        .orderBy('source_item_id')
        .paginate(page, PAGE_SIZE)
        .toParams(),
    );
    const quantities = new Map((found.items ?? []).map((i) => [i.sku, i.quantity]));
    for (const product of await fetchStockedProducts(magento, 'sku', [...quantities.keys()], options)) {
      // With several sources, one low source does not tell the total, so physical stock is left out.
      candidates.set(product.sku, { product, ...(codes.length === 1 && { physical: quantities.get(product.sku) }) });
    }
    more = page * PAGE_SIZE < found.total_count;
  }

  const unchecked: string[] = [];
  const levels = await Promise.all(
    [...candidates.values()].slice(0, MAX_CANDIDATES).map(async ({ product, physical }): Promise<StockLevel[]> => {
      const sku = encodeURIComponent(product.sku);
      try {
        const quantity = await magento.get<number>(`inventory/get-product-salable-quantity/${sku}/${stockId}`);
        if (quantity > options.threshold) return [];
        // A product that does not track stock reports 0 here although it can always be bought.
        const { manage_stock } = await magento.get<StockItem>(`stockItems/${sku}`);
        return manage_stock ? [{ product, quantity, ...(physical !== undefined && { physical }) }] : [];
      } catch (error) {
        // One odd product should not hide the rest. Any other status means that every request would fail.
        if (!(error instanceof MagentoError && (error.status === 400 || error.status === 404))) throw error;
        unchecked.push(product.sku);
        return [];
      }
    }),
  );
  return { basis, levels: levels.flat(), truncated: more || candidates.size > MAX_CANDIDATES, unchecked };
}

/** For stores without multi-source inventory. */
export async function scanLegacyStock(magento: MagentoClient, options: ScanOptions): Promise<Scan> {
  const quantities = new Map<number, number>();
  let more = true;
  for (let page = 1; more && page <= MAX_PAGES; page++) {
    const found = await magento.get<SearchResults<StockItem>>(
      'stockItems/lowStock/',
      new URLSearchParams({
        scopeId: '0',
        qty: String(options.threshold),
        currentPage: String(page),
        pageSize: String(PAGE_SIZE),
      }),
    );
    for (const item of found.items ?? []) if (item.manage_stock) quantities.set(item.product_id, item.qty);
    more = page * PAGE_SIZE < found.total_count;
  }
  const products = await fetchStockedProducts(magento, 'entity_id', [...quantities.keys()], options);
  const levels = products.map((product) => ({ product, quantity: quantities.get(product.id)! }));
  return { basis: 'stock_quantity', levels, truncated: more, unchecked: [] };
}

/** Looks up the products that have a quantity of their own, skipping composite and (unless asked for) disabled ones. */
async function fetchStockedProducts(
  magento: MagentoClient,
  field: 'sku' | 'entity_id',
  values: (string | number)[],
  { includeDisabled, only = [] }: ScanOptions,
): Promise<Product[]> {
  const requests: Promise<SearchResults<Product>>[] = [];
  for (let i = 0; i < values.length; i += PRODUCTS_PER_REQUEST) {
    // One filter per value rather than a single "in" filter, which breaks on SKUs that contain a comma.
    const filters: Filter[] = values.slice(i, i + PRODUCTS_PER_REQUEST).map((value) => ({ field, value }));
    const criteria = new SearchCriteria()
      .where(...filters)
      .where(...only)
      .where({ field: 'type_id', value: STOCKED_TYPES, condition: 'in' })
      .paginate(1, PRODUCTS_PER_REQUEST)
      .fields('items[id,sku,name,status],total_count');
    if (!includeDisabled) criteria.where({ field: 'status', value: ENABLED });
    requests.push(magento.get('products', criteria.toParams()));
  }
  return (await Promise.all(requests)).flatMap((r) => r.items ?? []);
}
