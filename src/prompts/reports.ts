import * as z from 'zod';
import { addDays, dayOf } from '../lib/dates.js';
import type { ToolContext } from '../tools/shared.js';

const ask = (text: string) => ({ messages: [{ role: 'user' as const, content: { type: 'text' as const, text } }] });

export function registerReportPrompts({ server, config }: ToolContext): void {
  server.registerPrompt(
    'daily_operations_report',
    {
      title: 'Daily operations report',
      description: 'Stuck orders, low stock and sales for yesterday or another day',
      argsSchema: z.object({
        date: z.iso.date().optional().describe('Day to report on, as YYYY-MM-DD. Defaults to yesterday'),
      }),
    },
    ({ date }) => {
      const day = date ?? addDays(dayOf(new Date(), config.timeZone), -1);
      const weekBefore = addDays(day, -7);
      return ask(
        [
          `Write a short operations report for my Magento store for ${day}.`,
          '',
          `1. Sales: use sales_summary for ${day}, and again for ${weekBefore}, the same weekday a week earlier. Compare the two.`,
          `2. Refunds: use list_refunds for ${day}.`,
          '3. Stuck orders: use find_stuck_orders with its default settings. For the three that have waited longest, use get_order and say what they seem to be waiting for.',
          '4. Low stock: use low_stock with its default settings.',
          '',
          'Start with the one or two things that need action today. Then give each section in a few lines, with order numbers and SKUs. ' +
            'Stuck orders and stock show the situation now, not on the report date. Leave out sections with nothing to report, and do not guess at causes the data does not show.',
        ].join('\n'),
      );
    },
  );

  server.registerPrompt(
    'catalog_cleanup',
    {
      title: 'Catalog cleanup',
      description: 'Products that are out of stock, priced at zero or missing images, grouped by problem',
    },
    () =>
      ask(
        [
          'Check my Magento catalog for problems and make a cleanup list.',
          '',
          'Use catalog_health. Group the products by problem, with the most damaging problem first: a zero price can give products away, ' +
            'then missing images, then products out of stock. Name products that have more than one problem separately at the top.',
          'For each group, give the total, the product names with their SKUs, and what to do in the Magento Admin to fix it. ' +
            'If a list was cut short, say how many are not shown.',
        ].join('\n'),
      ),
  );
}
