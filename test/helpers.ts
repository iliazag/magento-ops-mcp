import { Client, InMemoryTransport } from '@modelcontextprotocol/client';
import type { Config } from '../src/config.js';
import { MagentoClient } from '../src/magento/client.js';
import { createServer } from '../src/server.js';

export const config: Config = {
  baseUrl: 'https://store.test',
  accessToken: 'secret-token',
  storeCode: 'all',
  websiteCode: 'base',
  timeZone: 'UTC',
  showPii: false,
};

export type Reply = { status?: number; body: unknown };

/** Stands in for Magento: `routes` maps a path under /V1/ to its reply. Unlisted paths answer like a missing route. */
export function fakeMagento(routes: Record<string, unknown | ((url: URL) => unknown)>) {
  const requests: { url: URL; init: RequestInit }[] = [];
  const fetch = (async (input: URL, init: RequestInit) => {
    const url = new URL(input);
    requests.push({ url, init });
    const path = url.pathname.replace(/^\/rest\/\w+\/V1\//, '');
    const route = routes[path];
    const value = typeof route === 'function' ? route(url) : route;
    if (value instanceof Response) return value;
    if (value === undefined) return Response.json({ message: 'Request does not match any route.' }, { status: 404 });
    return Response.json(value);
  }) as typeof globalThis.fetch;
  return { fetch, requests };
}

export async function connect(fetch: typeof globalThis.fetch, overrides: Partial<Config> = {}) {
  const settings = { ...config, ...overrides };
  const server = createServer(settings, new MagentoClient(settings, { fetch, retryDelayMs: 1 }));
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: 'test', version: '1.0.0' });
  await Promise.all([server.connect(serverSide), client.connect(clientSide)]);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const result = await client.callTool({ name, arguments: args });
    return {
      isError: Boolean(result.isError),
      text: (result.content as { text: string }[]).map((c) => c.text).join('\n'),
      data: result.structuredContent as any,
    };
  };
  return Object.assign(call, { client });
}

/** Reads the filters back out of a searchCriteria query string, as `field condition value`, grouped. */
export function filters(url: URL): string[][] {
  const groups = new Map<string, Map<string, Record<string, string>>>();
  for (const [key, value] of url.searchParams) {
    const [, group, filter, part] = /^searchCriteria\[filter_groups]\[(\d+)]\[filters]\[(\d+)]\[(\w+)]$/.exec(key) ?? [];
    if (!group || !filter || !part) continue;
    if (!groups.has(group)) groups.set(group, new Map());
    const filtersInGroup = groups.get(group)!;
    filtersInGroup.set(filter, { ...filtersInGroup.get(filter), [part]: value });
  }
  return [...groups.values()].map((g) => [...g.values()].map((f) => `${f.field} ${f.condition_type} ${f.value}`));
}
