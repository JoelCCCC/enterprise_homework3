export type UserRole = "admin" | "inventory_manager" | "warehouse_picker" | "auditor";

export interface AuthUser {
  id?: string;
  actor_type?: string;
  actor_id?: string;
  organization_id: string;
  email?: string;
  full_name?: string;
  role: UserRole | string;
  scopes?: string[];
  allowed_location_ids: string[];
}

export interface Product {
  id: string;
  sku: string;
  barcode: string;
  name: string;
  description: string;
  category: string;
  base_uom: string;
  uom_conversions: Record<string, number>;
  variants: Record<string, unknown>[];
  is_bundle: boolean;
  bom_items: Record<string, unknown>[];
  unit_cost: number;
  reorder_point: number;
  is_archived: boolean;
  version: number;
  created_at: string;
  updated_at: string;
}

export interface LocationItem {
  id: string;
  parent_id: string | null;
  level: "warehouse" | "zone" | "aisle" | "bin";
  code: string;
  name: string;
  capacity: number;
  status: "active" | "quarantine" | "damaged";
  is_archived: boolean;
  created_at: string;
}

export interface Supplier {
  id: string;
  name: string;
  contact_email: string;
  phone: string;
  lead_time_days: number;
  created_at: string;
}

export interface StockLevel {
  id: string;
  product_id: string;
  sku: string;
  barcode: string;
  product_name: string;
  reorder_point: number;
  unit_cost: number;
  location_id: string;
  location_code: string;
  location_name: string;
  location_level: string;
  location_status: string;
  on_hand: number;
  reserved: number;
  available: number;
  version: number;
  updated_at: string;
}

export interface StockLedgerEntry {
  id: string;
  sku: string;
  product_name: string;
  location_code: string;
  movement_type: string;
  quantity_delta: number;
  reserved_delta: number;
  balance_after: number;
  unit_cost: number;
  reason_code: string;
  reference_type: string;
  reference_id: string;
  actor_id: string;
  request_id: string;
  created_at: string;
}

export interface PurchaseOrder {
  id: string;
  supplier_id: string;
  location_id: string;
  po_number: string;
  status: "draft" | "submitted" | "partially_received" | "received" | "cancelled";
  asn_reference: string;
  inspection_status: "pending" | "passed" | "hold" | "failed";
  items: Array<{ product_id: string; quantity: number }>;
  created_at: string;
}

export interface Reservation {
  id: string;
  order_reference: string;
  sku: string;
  location_code: string;
  quantity: number;
  status: "active" | "fulfilled" | "released" | "expired";
  expires_at: string;
  created_at: string;
}

export interface LowStockAlert {
  product_id: string;
  sku: string;
  name: string;
  reorder_point: number;
  total_available: number;
}

export interface ValuationByLocation {
  location_code: string;
  location_name: string;
  total_units: number;
  total_value: number;
}

export interface ValuationReport {
  total_valuation: number;
  by_location: ValuationByLocation[];
}

export interface DeadStockItem {
  product_id: string;
  sku: string;
  name: string;
  on_hand: number;
  last_movement_at: string | null;
}

export interface TurnoverItem {
  sku: string;
  name: string;
  units_out_30d: number;
  current_on_hand: number;
  turnover_ratio_30d: number;
}

export interface WebhookEndpoint {
  id: string;
  url: string;
  events: string[];
  is_active: boolean;
  created_at: string;
}

export interface AuditLogEntry {
  id: string;
  actor_type: string;
  actor_id: string;
  ip_address: string;
  action: string;
  resource_type: string;
  resource_id: string;
  before_state: unknown;
  after_state: unknown;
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
  errors?: Record<string, unknown>;
}
