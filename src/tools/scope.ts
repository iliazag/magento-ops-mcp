import * as z from 'zod';
import { plural } from '../lib/format.js';
import { READ_ONLY, result, type ToolContext } from './shared.js';

export function registerScopeTools({ server, scope }: ToolContext): void {
  server.registerTool(
    'list_stores',
    {
      title: 'List stores',
      description: 'List the websites and store views of this Magento installation, and which one is selected. Use set_store to switch.',
      inputSchema: z.object({}),
      outputSchema: z.object({
        selected: z.string().describe('Store view code, or "all"'),
        websites: z.array(
          z.object({
            code: z.string(),
            name: z.string(),
            store_views: z.array(z.object({ code: z.string(), name: z.string(), active: z.boolean() })),
          }),
        ),
      }),
      annotations: READ_ONLY,
    },
    async () => {
      const [{ websites, views }, current] = await Promise.all([scope.list(), scope.current()]);
      const selected = current?.code ?? 'all';
      const tree = websites.map((w) => ({
        code: w.code,
        name: w.name,
        store_views: views.filter((v) => v.website_id === w.id).map((v) => ({ code: v.code, name: v.name, active: Boolean(v.is_active) })),
      }));
      const lines = [
        `${plural(views.length, 'store view')} on ${plural(websites.length, 'website')}. Selected: ${selected}.`,
        ...tree.flatMap((w) => [
          `${w.name} (${w.code})`,
          ...w.store_views.map((v) => `- ${v.name} (${v.code})${v.active ? '' : ', inactive'}`),
        ]),
      ];
      return result(lines.join('\n'), { selected, websites: tree });
    },
  );

  server.registerTool(
    'set_store',
    {
      title: 'Choose store',
      description:
        'Choose which store view later calls use, for merchants with several stores. Orders, refunds and sales are then limited to that store view, ' +
        'and products, customers and stock to its website. This changes only the current session, nothing in Magento.',
      inputSchema: z.object({
        store_code: z.string().regex(/^\w+$/).describe('A store view code from list_stores, or "all" for every store'),
      }),
      outputSchema: z.object({ selected: z.string(), website: z.string().optional() }),
      annotations: READ_ONLY,
    },
    async ({ store_code }) => {
      const store = await scope.select(store_code);
      return store
        ? result(`Later calls use the store view ${store.name} (${store.code}).`, { selected: store.code, website: store.websiteCode })
        : result('Later calls cover all stores.', { selected: 'all' });
    },
  );
}
