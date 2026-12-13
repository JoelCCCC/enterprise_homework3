export type FieldErrors<T extends string = string> = Partial<Record<T, string>>;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SKU_RE = /^[A-Za-z0-9_-]{2,64}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function validateEmail(email: string): string | undefined {
  const v = email.trim();
  if (!v) return "Email address is required.";
  if (!EMAIL_RE.test(v)) return "Enter a valid email address (e.g. user@acme.local).";
  return undefined;
}

export function validatePassword(password: string): string | undefined {
  if (!password) return "Password is required.";
  if (password.length < 6) return "Password must be at least 6 characters.";
  return undefined;
}

export function validateProductFields(values: {
  sku: string;
  name: string;
  barcode: string;
  category: string;
  unitCost: string;
  reorderPoint: string;
}): FieldErrors<"sku" | "name" | "barcode" | "category" | "unitCost" | "reorderPoint"> {
  const errors: FieldErrors<"sku" | "name" | "barcode" | "category" | "unitCost" | "reorderPoint"> = {};
  if (values.sku.trim() && !SKU_RE.test(values.sku.trim())) {
    errors.sku = "SKU must be 2–64 characters using letters, numbers, hyphens, or underscores.";
  }
  if (!values.name.trim()) {
    errors.name = "Product name is required.";
  } else if (values.name.trim().length < 2) {
    errors.name = "Product name must be at least 2 characters.";
  }
  if (values.barcode.trim() && !/^[A-Za-z0-9-]{4,64}$/.test(values.barcode.trim())) {
    errors.barcode = "Barcode must be 4–64 alphanumeric characters.";
  }
  const cost = Number(values.unitCost);
  if (values.unitCost.trim() === "" || Number.isNaN(cost) || cost < 0) {
    errors.unitCost = "Unit cost must be a non-negative number (e.g. 24.50).";
  }
  const reorder = Number(values.reorderPoint);
  if (
    values.reorderPoint.trim() === "" ||
    !Number.isInteger(reorder) ||
    reorder < 0
  ) {
    errors.reorderPoint = "Reorder point must be a whole number 0 or greater.";
  }
  return errors;
}

export function validateAdjustFields(values: {
  productId: string;
  locationId: string;
  quantityDelta: string;
  reasonCode: string;
}): FieldErrors<"productId" | "locationId" | "quantityDelta" | "reasonCode"> {
  const errors: FieldErrors<"productId" | "locationId" | "quantityDelta" | "reasonCode"> = {};
  if (!UUID_RE.test(values.productId)) {
    errors.productId = "Select a valid product.";
  }
  if (!UUID_RE.test(values.locationId)) {
    errors.locationId = "Select a valid location.";
  }
  const delta = Number(values.quantityDelta);
  if (
    values.quantityDelta.trim() === "" ||
    !Number.isInteger(delta) ||
    delta === 0
  ) {
    errors.quantityDelta = "Quantity delta must be a non-zero integer (e.g. 10 or -5).";
  }
  if (!values.reasonCode.trim()) {
    errors.reasonCode = "Reason code is required (e.g. CYCLE_COUNT).";
  } else if (!/^[A-Za-z0-9_-]{2,40}$/.test(values.reasonCode.trim())) {
    errors.reasonCode = "Reason code must be 2–40 alphanumeric/underscore characters.";
  }
  return errors;
}

export function validateReservationFields(values: {
  orderReference: string;
  productId: string;
  locationId: string;
  quantity: string;
  ttlMinutes: string;
}): FieldErrors<"orderReference" | "productId" | "locationId" | "quantity" | "ttlMinutes"> {
  const errors: FieldErrors<"orderReference" | "productId" | "locationId" | "quantity" | "ttlMinutes"> = {};
  if (!values.orderReference.trim()) {
    errors.orderReference = "Order reference is required (e.g. ORD-5001).";
  }
  if (!UUID_RE.test(values.productId)) {
    errors.productId = "Select a product.";
  }
  if (!UUID_RE.test(values.locationId)) {
    errors.locationId = "Select a location.";
  }
  const qty = Number(values.quantity);
  if (!Number.isInteger(qty) || qty <= 0) {
    errors.quantity = "Quantity must be a positive whole number.";
  }
  const ttl = Number(values.ttlMinutes);
  if (!Number.isInteger(ttl) || ttl < 1 || ttl > 1440) {
    errors.ttlMinutes = "TTL must be between 1 and 1440 minutes.";
  }
  return errors;
}

export function validateTransferFields(values: {
  fromLocationId: string;
  toLocationId: string;
  productId: string;
  quantity: string;
}): FieldErrors<"fromLocationId" | "toLocationId" | "productId" | "quantity"> {
  const errors: FieldErrors<"fromLocationId" | "toLocationId" | "productId" | "quantity"> = {};
  if (!UUID_RE.test(values.fromLocationId)) {
    errors.fromLocationId = "Select a source location.";
  }
  if (!UUID_RE.test(values.toLocationId)) {
    errors.toLocationId = "Select a destination location.";
  } else if (values.fromLocationId === values.toLocationId) {
    errors.toLocationId = "Destination must differ from source location.";
  }
  if (!UUID_RE.test(values.productId)) {
    errors.productId = "Select a product.";
  }
  const qty = Number(values.quantity);
  if (!Number.isInteger(qty) || qty <= 0) {
    errors.quantity = "Transfer quantity must be a positive whole number.";
  }
  return errors;
}

export function validateLocationFields(values: {
  level: string;
  code: string;
  name: string;
  capacity: string;
}): FieldErrors<"level" | "code" | "name" | "capacity"> {
  const errors: FieldErrors<"level" | "code" | "name" | "capacity"> = {};
  if (!["warehouse", "zone", "aisle", "bin"].includes(values.level)) {
    errors.level = "Select a valid location level.";
  }
  if (!values.code.trim()) {
    errors.code = "Location code is required (e.g. BIN-A1-03).";
  } else if (!/^[A-Za-z0-9_-]{2,40}$/.test(values.code.trim())) {
    errors.code = "Code must be 2–40 alphanumeric, hyphen, or underscore characters.";
  }
  if (!values.name.trim()) {
    errors.name = "Location name is required.";
  }
  const cap = Number(values.capacity);
  if (values.capacity.trim() === "" || !Number.isInteger(cap) || cap < 0) {
    errors.capacity = "Capacity must be a whole number 0 or greater.";
  }
  return errors;
}

export function validateSupplierFields(values: {
  name: string;
  contactEmail: string;
  leadTimeDays: string;
}): FieldErrors<"name" | "contactEmail" | "leadTimeDays"> {
  const errors: FieldErrors<"name" | "contactEmail" | "leadTimeDays"> = {};
  if (!values.name.trim()) {
    errors.name = "Supplier name is required.";
  }
  if (values.contactEmail.trim() && !EMAIL_RE.test(values.contactEmail.trim())) {
    errors.contactEmail = "Enter a valid contact email address.";
  }
  const days = Number(values.leadTimeDays);
  if (values.leadTimeDays.trim() === "" || !Number.isInteger(days) || days < 0) {
    errors.leadTimeDays = "Lead time must be a whole number of days (0 or more).";
  }
  return errors;
}

export function validateWebhookFields(values: {
  url: string;
  events: string[];
}): FieldErrors<"url" | "events"> {
  const errors: FieldErrors<"url" | "events"> = {};
  try {
    const parsed = new URL(values.url.trim());
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      errors.url = "Webhook URL must start with https:// (or http:// for local dev).";
    }
  } catch {
    errors.url = "Enter a valid webhook URL (e.g. https://hooks.example.com/inv).";
  }
  if (values.events.length === 0) {
    errors.events = "Select at least one event subscription.";
  }
  return errors;
}

export function validateOptionalDate(value: string): string | undefined {
  if (!value.trim()) return undefined;
  if (!DATE_RE.test(value.trim())) return "Use YYYY-MM-DD format.";
  return undefined;
}
