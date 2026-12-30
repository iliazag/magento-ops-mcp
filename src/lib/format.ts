export function money(amount: number, currency: string): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(amount);
}

/** Magento returns UTC times as `2026-01-31 13:45:00`. */
export function toIso(magentoTime: string): string {
  return `${magentoTime.replace(' ', 'T')}Z`;
}

export function plural(n: number, one: string, many = `${one}s`): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** Drops empty values, so results stay short. */
export function compact<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined && v !== null && v !== '')) as T;
}

export function page(total: number, pageNumber: number, pageSize: number) {
  return { total, page: pageNumber, page_size: pageSize, has_more: pageNumber * pageSize < total };
}

const ENTITIES: Record<string, string> = { amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ', trade: '™', reg: '®', copy: '©' };

/** Product names are stored as HTML, so they can contain entities such as `&trade;`. */
export function plainName(name: string): string {
  return name
    .replace(/&(?:#(\d{1,6})|([a-z]+));/gi, (match, code?: string, entity?: string) =>
      code ? String.fromCodePoint(Number(code)) : (ENTITIES[entity!.toLowerCase()] ?? match),
    )
    .trim();
}
