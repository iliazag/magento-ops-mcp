export type Condition = 'eq' | 'neq' | 'gt' | 'gteq' | 'lt' | 'lteq' | 'like' | 'in' | 'nin' | 'null' | 'notnull';

export interface Filter {
  field: string;
  value: string | number;
  condition?: Condition;
}

/**
 * Filters are numbered from 10, so that every index has two digits. Magento versions disagree on whether [10] sorts
 * before or after [1] when they check an OAuth signature, and reject the request if the client chose the other order.
 */
const FIRST_FILTER = 10;
const MAX_FILTERS = 90;

/**
 * Builds Magento's searchCriteria query string.
 * Filters passed to one `where` call are ORed together; separate `where` calls are ANDed.
 */
export class SearchCriteria {
  private groups: Filter[][] = [];
  private sorts: { field: string; direction: 'ASC' | 'DESC' }[] = [];
  private size = 20;
  private page = 1;
  private fieldList?: string;

  where(...anyOf: Filter[]): this {
    if (anyOf.length > MAX_FILTERS) throw new RangeError(`A filter group can hold at most ${MAX_FILTERS} filters`);
    if (anyOf.length) this.groups.push(anyOf);
    return this;
  }

  orderBy(field: string, direction: 'ASC' | 'DESC' = 'ASC'): this {
    this.sorts.push({ field, direction });
    return this;
  }

  paginate(page: number, size: number): this {
    this.page = page;
    this.size = size;
    return this;
  }

  /** Limits the response to these fields, in Magento's syntax: `items[sku,name],total_count`. */
  fields(list: string): this {
    this.fieldList = list;
    return this;
  }

  toParams(): URLSearchParams {
    const p = new URLSearchParams();
    for (const [g, group] of this.groups.entries()) {
      for (const [i, f] of group.entries()) {
        const key = `searchCriteria[filter_groups][${g}][filters][${FIRST_FILTER + i}]`;
        p.set(`${key}[field]`, f.field);
        p.set(`${key}[value]`, String(f.value));
        p.set(`${key}[condition_type]`, f.condition ?? 'eq');
      }
    }
    this.sorts.forEach((s, i) => {
      p.set(`searchCriteria[sortOrders][${i}][field]`, s.field);
      p.set(`searchCriteria[sortOrders][${i}][direction]`, s.direction);
    });
    p.set('searchCriteria[pageSize]', String(this.size));
    p.set('searchCriteria[currentPage]', String(this.page));
    if (this.fieldList) p.set('fields', this.fieldList);
    return p;
  }
}
