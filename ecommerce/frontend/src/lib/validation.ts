export type FieldErrors<T extends string = string> = Partial<Record<T, string>>;

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function validateEmail(email: string): string | undefined {
  const v = email.trim();
  if (!v) return "Email address is required.";
  if (!EMAIL_RE.test(v)) return "Enter a valid email address (e.g. buyer@shop.local).";
  return undefined;
}

export function validateLoginPassword(password: string): string | undefined {
  if (!password) return "Password is required.";
  if (password.length < 6) return "Password must be at least 6 characters.";
  return undefined;
}

export function validateRegisterFields(values: {
  fullName: string;
  email: string;
  password: string;
}): FieldErrors<"fullName" | "email" | "password"> {
  const errors: FieldErrors<"fullName" | "email" | "password"> = {};
  if (!values.fullName.trim() || values.fullName.trim().length < 2) {
    errors.fullName = "Full name must be at least 2 characters.";
  }
  const emailErr = validateEmail(values.email);
  if (emailErr) errors.email = emailErr;
  if (!values.password || values.password.length < 8) {
    errors.password = "Password must be at least 8 characters.";
  }
  return errors;
}

export function validateAddressFields(values: {
  recipientName: string;
  line1: string;
  city: string;
  postalCode: string;
}): FieldErrors<"recipientName" | "line1" | "city" | "postalCode"> {
  const errors: FieldErrors<"recipientName" | "line1" | "city" | "postalCode"> = {};
  if (!values.recipientName.trim()) errors.recipientName = "Recipient name is required.";
  if (!values.line1.trim()) errors.line1 = "Street address is required.";
  if (!values.city.trim()) errors.city = "City is required.";
  if (!values.postalCode.trim()) errors.postalCode = "Postal code is required.";
  return errors;
}

export function validatePaymentFields(values: {
  last4: string;
}): FieldErrors<"last4"> {
  const errors: FieldErrors<"last4"> = {};
  if (!/^\d{4}$/.test(values.last4.trim())) {
    errors.last4 = "Enter the 4-digit card suffix (e.g. 4242).";
  }
  return errors;
}

export function validatePromoFields(values: {
  code: string;
  discountType: string;
  discountValue: string;
  minSubtotal: string;
}): FieldErrors<"code" | "discountType" | "discountValue" | "minSubtotal"> {
  const errors: FieldErrors<"code" | "discountType" | "discountValue" | "minSubtotal"> = {};
  if (!/^[A-Za-z0-9_-]{3,32}$/.test(values.code.trim())) {
    errors.code = "Code must be 3–32 alphanumeric characters.";
  }
  const val = Number(values.discountValue);
  if (values.discountValue.trim() === "" || Number.isNaN(val) || val <= 0) {
    errors.discountValue = "Discount value must be greater than 0.";
  } else if (values.discountType === "percent" && val > 90) {
    errors.discountValue = "Percentage discount cannot exceed 90%.";
  }
  const minSub = Number(values.minSubtotal);
  if (values.minSubtotal.trim() === "" || Number.isNaN(minSub) || minSub < 0) {
    errors.minSubtotal = "Minimum subtotal must be 0 or greater.";
  }
  return errors;
}
