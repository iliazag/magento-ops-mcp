import type { McpServer } from '@modelcontextprotocol/server';
import * as z from 'zod';
import type { Config } from '../config.js';
import type { Redactor } from '../lib/redact.js';
import type { MagentoClient } from '../magento/client.js';
import type { StoreScope } from '../magento/scope.js';

export interface ToolContext {
  server: McpServer;
  config: Config;
  magento: MagentoClient;
  redact: Redactor;
  scope: StoreScope;
}

/** Marks a tool as safe to run without asking: it changes nothing. */
export const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: true } as const;

export const pageInput = z.number().int().min(1).default(1).describe('Page of results, starting at 1');

export const pageOutput = {
  total: z.number().describe('Matches in the store, across all pages'),
  page: z.number(),
  page_size: z.number(),
  has_more: z.boolean(),
};

export const dayInput = z.iso.date();

/** Returns a text summary along with the structured data. */
export function result<T extends Record<string, unknown>>(summary: string, structuredContent: T) {
  return { content: [{ type: 'text' as const, text: summary }], structuredContent };
}
