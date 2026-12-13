export type StoreRole = "admin" | "store_manager" | "support" | "customer";

export interface AuthUser {
  id?: string;
  actor_type?: string;
  actor_id?: string;
  store_id: string;
  email?: string;
  full_name?: string;
  role: StoreRole | string;
  scopes?: string[];
}

export interface StoreInfo {
  id: string;
  name: string;
  slug: string;
  currency: string;
  tax_rate: number;
  free_shipping_threshold: number;
  flat_shipping_rate: number;
  categories: string[];
}

export interface StoreListing {
  id: string;
  inventory_product_id: string;
  default_location_id: string;
  sku: string;
  slug: string;
  title: string;
  description: string;
  category: string;
  price: number;
  compare_at_price: number | null;
  currency: string;
  image_url: string;
  cached_available: number;
  in_stock: boolean;
  low_stock_alert: boolean;
  is_published: boolean;
  version: number;
  last_synced_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface AvailabilityLocation {
  location_id: string;
  location_code: string;
  location_name: string;
  on_hand: number;
  reserved: number;
  available: number;
}

export interface AvailabilityResponse {
  listing_id: string;
  inventory_product_id: string;
  location_id: string;
  sku: string;
  on_hand: number;
  reserved: number;
  available: number;
  in_stock: boolean;
  low_stock: boolean;
  locations?: AvailabilityLocation[];
}

export interface CartItem {
  listing_id: string;
  sku: string;
  title: string;
  unit_price: number;
  quantity: number;
  line_total: number;
  cached_available: number;
}

export interface CartResponse {
  items: CartItem[];
  subtotal: number;
}

export interface CustomerAddress {
  id: string;
  label: string;
  recipient_name: string;
  line1: string;
  line2: string;
  city: string;
  state: string;
  postal_code: string;
  country: string;
  is_default: boolean;
  created_at: string;
}

export interface OrderSummary {
  id: string;
  order_number: string;
  user_id: string;
  customer_name?: string;
  customer_email?: string;
  status: "pending_payment" | "paid" | "fulfilled" | "cancelled" | "refunded";
  promo_code: string;
  subtotal: number;
  discount_amount: number;
  tax_amount: number;
  shipping_amount: number;
  total_amount: number;
  currency: string;
  item_count?: number;
  units_count?: number;
  payment_method?: string;
  payment_last4?: string;
  payment_ref?: string;
  payment_status?: string;
  reservation_expires_at: string | null;
  created_at: string;
  updated_at?: string;
}

export interface OrderItem {
  id: string;
  listing_id: string;
  inventory_product_id: string;
  location_id: string;
  inventory_reservation_id: string | null;
  sku: string;
  title: string;
  unit_price: number;
  quantity: number;
  line_total: number;
}

export interface OrderPayment {
  id: string;
  method: string;
  provider_ref: string;
  last4: string;
  amount: number;
  status: string;
  created_at: string;
}

export interface OrderEvent {
  id: string;
  event_type: string;
  actor_id: string;
  created_at: string;
}

export interface OrderDetail extends OrderSummary {
  shipping_address: Record<string, string>;
  items: OrderItem[];
  payment?: OrderPayment | null;
  events?: OrderEvent[];
}

export interface Promotion {
  id: string;
  code: string;
  discount_type: "percent" | "fixed";
  discount_value: number;
  min_subtotal: number;
  max_uses: number;
  used_count: number;
  is_active: boolean;
  created_at: string;
}

export interface PromoValidationResponse {
  valid: boolean;
  code: string;
  discount_type: "percent" | "fixed";
  discount_value: number;
  min_subtotal: number;
  subtotal: number;
  discount_amount: number;
  tax_rate: number;
  tax_amount: number;
  shipping_amount: number;
  free_shipping_threshold: number;
  total_amount: number;
}

export interface SalesReport {
  total_orders: number;
  fulfilled_orders: number;
  pending_orders: number;
  cancelled_orders: number;
  gross_revenue: number;
  avg_order_value: number;
  top_products: Array<{
    sku: string;
    title: string;
    units_sold: number;
    revenue: number;
  }>;
}

export interface InboundWebhookEvent {
  id: string;
  event_type: string;
  payload: unknown;
  signature_valid: boolean;
  received_at: string;
}

export interface AuditLogEntry {
  id: string;
  actor_type: string;
  actor_id: string;
  ip_address: string;
  action: string;
  resource_type: string;
  resource_id: string;
  request_id: string;
  created_at: string;
}

export interface ProblemDetails {
  type?: string;
  title?: string;
  status?: number;
  detail?: string;
  code?: string;
  request_id?: string;
}
