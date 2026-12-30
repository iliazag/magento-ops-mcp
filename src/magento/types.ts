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

export interface Product {
  id: number;
  sku: string;
  name: string;
  /** 1 is enabled, 2 is disabled. */
  status: number;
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
