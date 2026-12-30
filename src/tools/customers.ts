import * as z from 'zod';
import { compact, page, plural, toIso } from '../lib/format.js';
import { SearchCriteria } from '../magento/search.js';
import type { Customer, SearchResults } from '../magento/types.js';
import { pageInput, pageOutput, READ_ONLY, result, type ToolContext } from './shared.js';

export function registerCustomerTools({ server, magento, redact, scope }: ToolContext): void {
  server.registerTool(
    'search_customers',
    {
      title: 'Search customers',
      description:
        'Find registered customers by exact email address or by name. Contact details are partly masked unless the merchant turned that off. ' +
        'Guests have no account, so look them up with search_orders instead.',
      inputSchema: z.object({
        email: z.string().trim().min(3).optional().describe('Exact email address'),
        name: z.string().trim().min(2).max(100).optional().describe('First name, last name or both. Parts of a name also match'),
        page: pageInput,
        page_size: z.number().int().min(1).max(50).default(20),
      }),
      outputSchema: z.object({
        customers: z.array(
          z.object({
            customer_id: z.number(),
            name: z.string(),
            email: z.string().optional(),
            phone: z.string().optional(),
            city: z.string().optional(),
            country: z.string().optional(),
            customer_since: z.string(),
            created_in: z.string().optional().describe('Store view where the account was made'),
          }),
        ),
        ...pageOutput,
      }),
      annotations: READ_ONLY,
    },
    async (input) => {
      if (!input.email && !input.name) throw new Error('Give an email address or a name to search for.');
      const criteria = new SearchCriteria()
        .where(...(await scope.byWebsite()))
        .orderBy('entity_id', 'DESC')
        .paginate(input.page, input.page_size)
        .fields(
          'items[id,email,firstname,lastname,created_at,created_in,addresses[city,country_id,telephone,default_billing]],total_count',
        );
      if (input.email) criteria.where({ field: 'email', value: input.email });
      // Every word has to appear in the first or the last name, in any order.
      for (const word of input.name?.split(/\s+/).slice(0, 5) ?? []) {
        const value = `%${word.replace(/[\\%_]/g, '\\$&')}%`;
        criteria.where({ field: 'firstname', value, condition: 'like' }, { field: 'lastname', value, condition: 'like' });
      }

      const found = await magento.get<SearchResults<Customer>>('customers/search', criteria.toParams());
      const paging = page(found.total_count, input.page, input.page_size);
      const pastEnd = (input.page - 1) * input.page_size >= found.total_count;
      const customers = (pastEnd ? [] : (found.items ?? [])).map((c) => {
        const address = c.addresses?.find((a) => a.default_billing) ?? c.addresses?.[0];
        return compact({
          customer_id: c.id,
          name: `${c.firstname} ${c.lastname}`,
          email: redact.email(c.email),
          phone: redact.phone(address?.telephone),
          city: address?.city,
          country: address?.country_id,
          customer_since: toIso(c.created_at),
          created_in: c.created_in,
        });
      });
      const lines = customers.map((c) => `${c.name} | ${c.email} | ${[c.city, c.country].filter(Boolean).join(', ') || 'no address'} | since ${c.customer_since.slice(0, 10)}`);
      const head = `${plural(paging.total, 'customer')} found.${customers.length < paging.total ? ` Showing ${customers.length} on page ${paging.page}.` : ''}`;
      return result([head, ...lines].join('\n'), { customers, ...paging });
    },
  );
}
