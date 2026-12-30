import type { MagentoClient } from './client.js';
import type { Filter } from './search.js';
import type { StoreView, Website } from './types.js';

export interface SelectedStore {
  id: number;
  code: string;
  name: string;
  websiteId: number;
  websiteCode: string;
}

/**
 * Remembers which store view the session works on. Magento uses the store code in the address only for names and
 * prices, so tools also have to filter orders, refunds, products and customers with the helpers here.
 */
export class StoreScope {
  private selected?: Promise<SelectedStore | undefined>;

  constructor(private readonly magento: MagentoClient) {}

  /** Undefined means all stores. */
  current(): Promise<SelectedStore | undefined> {
    this.selected ??= this.magento.storeCode === 'all' ? Promise.resolve(undefined) : this.find(this.magento.storeCode);
    // A failed lookup is tried again next time.
    this.selected.catch(() => (this.selected = undefined));
    return this.selected;
  }

  async select(code: string): Promise<SelectedStore | undefined> {
    const store = code === 'all' ? undefined : await this.find(code);
    this.magento.storeCode = code;
    this.selected = Promise.resolve(store);
    return store;
  }

  async list(): Promise<{ websites: Website[]; views: StoreView[] }> {
    const [websites, views] = await Promise.all([
      this.magento.get<Website[]>('store/websites'),
      this.magento.get<StoreView[]>('store/storeViews'),
    ]);
    // ID 0 is the Admin, which is not a store.
    const shops = <T extends { id: number }>(all: T[]) => all.filter((s) => s.id !== 0).sort((a, b) => a.id - b.id);
    return { websites: shops(websites), views: shops(views) };
  }

  /** Filters for records that belong to one store view, such as orders. */
  async byStore(): Promise<Filter[]> {
    const store = await this.current();
    return store ? [{ field: 'store_id', value: store.id }] : [];
  }

  /** Filters for records that belong to a website, such as products and customers. */
  async byWebsite(): Promise<Filter[]> {
    const store = await this.current();
    return store ? [{ field: 'website_id', value: store.websiteId }] : [];
  }

  private async find(code: string): Promise<SelectedStore> {
    const { websites, views } = await this.list();
    const view = views.find((v) => v.code === code);
    if (!view) throw new Error(`No store view has the code "${code}". Available: ${views.map((v) => v.code).join(', ')}, or all.`);
    const websiteCode = websites.find((w) => w.id === view.website_id)?.code ?? '';
    return { id: view.id, code: view.code, name: view.name, websiteId: view.website_id, websiteCode };
  }
}
