import * as z from 'zod';
import { compact, page, plainName, plainText, plural, toIso } from '../lib/format.js';
import { MagentoError } from '../magento/client.js';
import { type Filter, SearchCriteria } from '../magento/search.js';
import type { ProductDetail, SearchResults, StockItem } from '../magento/types.js';
import { ENABLED, STOCKED_TYPES, scanStock } from './inventory.js';
import { pageInput, pageOutput, READ_ONLY, result, type ToolContext } from './shared.js';

const VISIBILITY = { hidden: 1, catalog: 2, search: 3, catalog_and_search: 4 } as const;
type Visibility = keyof typeof VISIBILITY;
const visibilityName = (value: number) =>
  (Object.keys(VISIBILITY) as Visibility[]).find((name) => VISIBILITY[name] === value) ?? 'hidden';

/** Attributes that are shown elsewhere in the result or only matter to Magento itself. */
const SKIPPED_ATTRIBUTES = new Set([
  'image', 'small_image', 'thumbnail', 'swatch_image', 'options_container', 'msrp_display_actual_price_type', 'required_options',
  'has_options', 'category_ids', 'description', 'short_description', 'special_price', 'special_from_date', 'special_to_date', 'gift_message_available',
]);

const productSummary = z.object({
  sku: z.string(),
  name: z.string(),
  type: z.string().describe('simple, configurable, bundle, grouped, virtual or downloadable'),
  enabled: z.boolean(),
  visibility: z.enum(['hidden', 'catalog', 'search', 'catalog_and_search']).describe('Where shoppers can find it. Variants are usually hidden'),
  price: z.number().optional().describe("In the store's base currency. Missing on products priced by their variants or parts"),
});

const summarize = (p: ProductDetail) =>
  compact({
    sku: p.sku,
    name: plainName(p.name),
    type: p.type_id,
    enabled: p.status === ENABLED,
    visibility: visibilityName(p.visibility),
    // Magento gives configurable products a price of 0, which would read as free.
    price: p.price || STOCKED_TYPES.split(',').includes(p.type_id) ? p.price : undefined,
  });

const LIST_FIELDS = 'items[id,sku,name,status,type_id,visibility,price],total_count';

export function registerCatalogTools({ server, magento, config, scope }: ToolContext): void {
  server.registerTool(
    'search_products',
    {
      title: 'Search products',
      description: 'Find products by name or SKU, status, visibility or type. All filters are optional and combine with AND. Use get_product for one product in full.',
      inputSchema: z.object({
        query: z.string().trim().min(1).max(100).optional().describe('Text that the name or SKU contains'),
        enabled: z.boolean().optional().describe('true for enabled products only, false for disabled ones only'),
        visibility: z.enum(['hidden', 'catalog', 'search', 'catalog_and_search']).optional(),
        type: z.enum(['simple', 'configurable', 'bundle', 'grouped', 'virtual', 'downloadable']).optional(),
        page: pageInput,
        page_size: z.number().int().min(1).max(50).default(20),
      }),
      outputSchema: z.object({ products: z.array(productSummary), ...pageOutput }),
      annotations: READ_ONLY,
    },
    async (input) => {
      const criteria = new SearchCriteria()
        .where(...(await scope.byWebsite()))
        .orderBy('name')
        .orderBy('entity_id')
        .paginate(input.page, input.page_size)
        .fields(LIST_FIELDS);
      if (input.query) {
        // % and _ are wildcards in Magento's "like" filter, so they are escaped.
        const value = `%${input.query.replace(/[\\%_]/g, '\\$&')}%`;
        criteria.where({ field: 'name', value, condition: 'like' }, { field: 'sku', value, condition: 'like' });
      }
      if (input.enabled !== undefined) criteria.where({ field: 'status', value: input.enabled ? ENABLED : 2 });
      if (input.visibility) criteria.where({ field: 'visibility', value: VISIBILITY[input.visibility] });
      if (input.type) criteria.where({ field: 'type_id', value: input.type });

      const found = await magento.get<SearchResults<ProductDetail>>('products', criteria.toParams());
      const paging = page(found.total_count, input.page, input.page_size);
      const pastEnd = (input.page - 1) * input.page_size >= found.total_count;
      const products = pastEnd ? [] : (found.items ?? []).map(summarize);
      const lines = products.map(
        (p) => `${p.name} (${p.sku}) | ${p.type} | ${p.enabled ? 'enabled' : 'disabled'} | ${p.visibility}${p.price !== undefined ? ` | ${p.price.toFixed(2)}` : ''}`,
      );
      const head = `${plural(paging.total, 'product')} found.${products.length < paging.total ? ` Showing ${products.length} on page ${paging.page}.` : ''}`;
      return result([head, ...lines].join('\n'), { products, ...paging });
    },
  );

  server.registerTool(
    'get_product',
    {
      title: 'Get product',
      description: 'Show one product: price, status, stock, images, description and other attributes. Needs the exact SKU.',
      inputSchema: z.object({ sku: z.string().min(1) }),
      outputSchema: z.object({
        product: productSummary.extend({
          special_price: z.object({ price: z.number(), from: z.string().optional(), to: z.string().optional() }).optional(),
          created_at: z.string(),
          updated_at: z.string(),
          stock: z
            .object({
              tracked: z.boolean().describe('False when the product can be bought without limit'),
              in_stock: z.boolean(),
              quantity: z.number().describe('Physical stock'),
              salable_quantity: z.number().optional().describe('Physical stock minus what open orders have reserved'),
            })
            .optional()
            .describe('Missing on products that consist of others'),
          variant_count: z.number().optional().describe('On configurable products'),
          images: z.array(z.object({ file: z.string(), alt_text: z.string().optional(), roles: z.array(z.string()), hidden: z.boolean() })),
          description: z.string().optional(),
          attributes: z.record(z.string(), z.string()).describe('Other attributes. For drop-down attributes such as color, Magento returns option IDs'),
        }),
      }),
      annotations: READ_ONLY,
    },
    async ({ sku }) => {
      // Reading through the list endpoint also works for SKUs with a slash, which many web servers reject in an address.
      const bySku = new SearchCriteria().where({ field: 'sku', value: sku }).paginate(1, 1);
      const p = (await magento.get<SearchResults<ProductDetail>>('products', bySku.toParams())).items?.[0];
      if (!p) throw new Error(`No product has the SKU ${sku}. Use search_products to find it by name.`);

      const attributes = new Map((p.custom_attributes ?? []).map((a) => [a.attribute_code, Array.isArray(a.value) ? a.value.join(', ') : String(a.value ?? '')]));
      const special = Number(attributes.get('special_price'));
      const stock = STOCKED_TYPES.split(',').includes(p.type_id) ? await fetchStock(p.sku) : undefined;
      const variants = p.extension_attributes?.configurable_product_links?.length;

      const product = compact({
        ...summarize(p),
        special_price: special
          ? compact({ price: special, from: attributes.get('special_from_date')?.slice(0, 10), to: attributes.get('special_to_date')?.slice(0, 10) })
          : undefined,
        created_at: toIso(p.created_at),
        updated_at: toIso(p.updated_at),
        stock,
        variant_count: variants,
        images: (p.media_gallery_entries ?? []).map((i) => compact({ file: i.file, alt_text: i.label ?? undefined, roles: i.types, hidden: i.disabled })),
        description: plainText(attributes.get('description') ?? attributes.get('short_description') ?? '', 600),
        attributes: Object.fromEntries(
          [...attributes].filter(([code, value]) => value && !SKIPPED_ATTRIBUTES.has(code)).map(([code, value]) => [code, plainText(value, 200)]),
        ),
      });

      const lines = [
        `${product.name} (${product.sku}) is ${product.enabled ? 'enabled' : 'disabled'}. Type: ${product.type}. Visibility: ${product.visibility}.`,
        `Price: ${product.price?.toFixed(2) ?? 'set by its variants or parts'}${product.special_price ? `, special price ${product.special_price.price.toFixed(2)}` : ''}.`,
        ...(stock
          ? [
              stock.tracked
                ? `Stock: ${stock.quantity}${stock.salable_quantity === undefined ? '' : `, ${stock.salable_quantity} salable`}, ${stock.in_stock ? 'in stock' : 'out of stock'}.`
                : 'Stock is not tracked.',
            ]
          : []),
        ...(variants ? [`${plural(variants, 'variant')}.`] : []),
        `${plural(product.images.length, 'image')}.`,
        ...(product.description ? [product.description] : []),
      ];
      return result(lines.join('\n'), { product });
    },
  );

  async function fetchStock(sku: string) {
    try {
      const item = await magento.get<StockItem>(`stockItems/${encodeURIComponent(sku)}`);
      const website = (await scope.current())?.websiteCode ?? config.websiteCode;
      return compact({
        tracked: item.manage_stock,
        in_stock: item.is_in_stock,
        quantity: item.qty ?? 0,
        // Magento reports 0 salable for products it does not track, which would read as sold out.
        salable_quantity: item.manage_stock ? await fetchSalable(sku, website) : undefined,
      });
    } catch (error) {
      if (error instanceof MagentoError && error.status === 404) return undefined;
      throw error;
    }
  }

  async function fetchSalable(sku: string, website: string): Promise<number | undefined> {
    try {
      const { stock_id } = await magento.get<{ stock_id: number }>(`inventory/stock-resolver/website/${website}`);
      return await magento.get<number>(`inventory/get-product-salable-quantity/${encodeURIComponent(sku)}/${stock_id}`);
    } catch (error) {
      // No multi-source inventory, or the product is not in this website's stock. Physical stock still answers the question.
      if (error instanceof MagentoError && (error.status === 400 || error.status === 404)) return undefined;
      throw error;
    }
  }

  const finding = z.object({
    total: z.number(),
    products: z.array(z.object({ sku: z.string(), name: z.string() })),
  });

  server.registerTool(
    'catalog_health',
    {
      title: 'Catalog health',
      description:
        'Find enabled products with problems that cost sales: out of stock, priced at zero, or shown in the shop without a main image. ' +
        'Variants count for stock and price, but not for images, as shoppers see the image of the main product. ' +
        'A downloadable product at zero can be intended, as its files may be priced one by one.',
      inputSchema: z.object({
        limit: z.number().int().min(1).max(50).default(20).describe('Most products to list per problem'),
      }),
      outputSchema: z.object({
        enabled_products: z.number(),
        out_of_stock: finding.extend({ truncated: z.boolean().describe('True when there were more candidates than were checked') }),
        zero_price: finding,
        missing_image: finding,
      }),
      annotations: READ_ONLY,
    },
    async ({ limit }) => {
      const only = await scope.byWebsite();
      const website = (await scope.current())?.websiteCode ?? config.websiteCode;
      const enabled = (...groups: Filter[][]) => {
        const criteria = new SearchCriteria().where(...only).where({ field: 'status', value: ENABLED }).orderBy('name').orderBy('entity_id');
        for (const g of groups) criteria.where(...g);
        return magento.get<SearchResults<ProductDetail>>('products', criteria.paginate(1, limit).fields('items[sku,name],total_count').toParams());
      };
      const [all, zeroPrice, noImage, stock] = await Promise.all([
        enabled(),
        enabled(
          [{ field: 'type_id', value: STOCKED_TYPES, condition: 'in' }],
          [
            { field: 'price', value: 0, condition: 'lteq' },
            { field: 'price', value: 1, condition: 'null' },
          ],
        ),
        enabled(
          [{ field: 'visibility', value: VISIBILITY.hidden, condition: 'neq' }],
          [
            { field: 'image', value: 1, condition: 'null' },
            { field: 'image', value: 'no_selection' },
          ],
        ),
        scanStock(magento, website, { threshold: 0, includeDisabled: false, only }),
      ]);
      const toFinding = (found: SearchResults<ProductDetail>) => ({
        total: found.total_count,
        products: (found.items ?? []).map((p) => ({ sku: p.sku, name: plainName(p.name) })),
      });
      const soldOut = stock.levels.map((l) => l.product).sort((a, b) => a.name.localeCompare(b.name) || a.sku.localeCompare(b.sku));
      const health = {
        enabled_products: all.total_count,
        out_of_stock: {
          total: soldOut.length,
          products: soldOut.slice(0, limit).map((p) => ({ sku: p.sku, name: plainName(p.name) })),
          truncated: stock.truncated,
        },
        zero_price: toFinding(zeroPrice),
        missing_image: toFinding(noImage),
      };

      const section = (title: string, f: z.infer<typeof finding>, more = '') => [
        `${title}: ${f.total}${more}${f.products.length < f.total ? `, showing ${f.products.length}` : ''}`,
        ...f.products.map((p) => `- ${p.name} (${p.sku})`),
      ];
      const lines = [
        `Checked ${plural(health.enabled_products, 'enabled product')}.`,
        ...section('Out of stock', health.out_of_stock, stock.truncated ? ' or more' : ''),
        ...section('Priced at zero', health.zero_price),
        ...section('No main image', health.missing_image),
      ];
      return result(lines.join('\n'), health);
    },
  );
}
