export function money(amount: number, currency: string): string {
  return new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(amount);
}

export function toIso(magentoTime: string): string {
  return `${magentoTime.replace(' ', 'T')}Z`;
}

/** Adds money without the rounding noise of binary fractions. */
export function sum(amounts: (number | null | undefined)[]): number {
  return Math.round(amounts.reduce<number>((total, a) => total + (a ?? 0) * 10_000, 0)) / 10_000;
}

/** Turns stored HTML, such as a product description, into short plain text. */
export function plainText(html: string, maxLength: number): string {
  const text = plainName(html.replace(/<(style|script)\b[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();
  return text.length > maxLength ? `${text.slice(0, maxLength).trimEnd()}…` : text;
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

const ENTITIES: Record<string, string> = {
  amp: '&', quot: '"', apos: "'", lt: '<', gt: '>', nbsp: ' ', trade: '™', reg: '®', copy: '©', bull: '•', hellip: '…',
  ndash: '–', mdash: '—', lsquo: '‘', rsquo: '’', ldquo: '“', rdquo: '”', deg: '°', frac12: '½',
};

/** Product names are stored as HTML, so they can contain entities such as `&trade;`. */
export function plainName(name: string): string {
  return name
    .replace(/&(?:#(\d{1,6})|([a-z]+\d*));/gi, (match, code?: string, entity?: string) =>
      code ? String.fromCodePoint(Number(code)) : (ENTITIES[entity!.toLowerCase()] ?? match),
    )
    .trim();
}
