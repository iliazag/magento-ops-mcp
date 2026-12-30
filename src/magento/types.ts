/** The parts of Magento's REST responses that the tools use. */

export interface SearchResults<T> {
  items: T[] | null;
  total_count: number;
}

export interface Address {
  firstname?: string;
  lastname?: string;
  company?: string;
  street?: string[];
  city?: string;
  region?: string;
  postcode?: string;
  country_id?: string;
  telephone?: string;
}

export interface Website {
  id: number;
  code: string;
  name: string;
}

export interface StoreView {
  id: number;
  code: string;
  name: string;
  website_id: number;
  is_active: number;
}

export interface OrderItem {
  item_id: number;
  parent_item_id?: number;
  sku: string;
  name: string;
  product_type?: string;
  qty_ordered: number;
  qty_invoiced?: number;
  qty_shipped?: number;
  qty_refunded?: number;
  qty_canceled?: number;
  price?: number;
  row_total?: number;
}

export interface OrderComment {
  comment?: string | null;
  created_at: string;
  status?: string | null;
  is_visible_on_front?: number;
}

export interface Order {
  entity_id: number;
  increment_id: string;
  status: string;
  state: string;
  created_at: string;
  updated_at: string;
  store_name?: string;
  order_currency_code: string;
  grand_total: number;
  base_currency_code: string;
  base_grand_total: number;
  base_total_refunded?: number;
  subtotal?: number;
  shipping_amount?: number;
  tax_amount?: number;
  discount_amount?: number;
  total_paid?: number;
  total_refunded?: number;
  total_due?: number;
  total_qty_ordered?: number;
  customer_email?: string;
  customer_firstname?: string;
  customer_lastname?: string;
  customer_is_guest?: number;
  billing_address?: Address;
  shipping_description?: string;
  items: OrderItem[];
  payment?: { method?: string; additional_information?: string[] };
  status_histories?: OrderComment[];
  extension_attributes?: { shipping_assignments?: { shipping?: { address?: Address } }[] };
}

export interface Shipment {
  increment_id: string;
  created_at: string;
  total_qty?: number;
  tracks?: { carrier_code?: string; title?: string; track_number?: string }[];
}

export interface CreditMemo {
  increment_id: string;
  order_id: number;
  created_at: string;
  grand_total: number;
  order_currency_code: string;
  base_grand_total: number;
  base_currency_code: string;
  adjustment?: number;
  items?: { sku: string; name: string; qty: number; order_item_id: number; row_total?: number }[];
  comments?: { comment?: string | null }[];
}

export interface Customer {
  id: number;
  email: string;
  firstname: string;
  lastname: string;
  group_id: number;
  website_id: number;
  created_at: string;
  created_in?: string;
  addresses?: { city?: string; country_id?: string; telephone?: string; default_billing?: boolean }[];
}

export interface Product {
  id: number;
  sku: string;
  name: string;
  /** 1 is enabled, 2 is disabled. */
  status: number;
}

export interface ProductDetail extends Product {
  type_id: string;
  visibility: number;
  /** Missing on products without a price of their own, such as grouped ones. */
  price?: number;
  created_at: string;
  updated_at: string;
  media_gallery_entries?: { label?: string | null; file: string; disabled: boolean; types: string[] }[];
  custom_attributes?: { attribute_code: string; value: string | string[] }[];
  extension_attributes?: { website_ids?: number[]; configurable_product_links?: number[] };
}

export interface SourceItem {
  sku: string;
  source_code: string;
  quantity: number;
  status: number;
}

export interface StockItem {
  product_id: number;
  qty: number;
  is_in_stock: boolean;
  manage_stock: boolean;
}
