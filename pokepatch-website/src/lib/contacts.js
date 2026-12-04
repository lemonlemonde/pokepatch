export const CONTACT_TYPES = [
  { value: "phone", label: "Phone" },
  { value: "instagram", label: "Instagram" },
];

/** Kept so older orders that stored Discord still display a label. */
export const LEGACY_CONTACT_TYPES = [
  ...CONTACT_TYPES,
  { value: "discord", label: "Discord" },
];

export const CONTACTS_COPY =
  "We'll only contact you by phone or Instagram. Add at least one.";

export const CONTACT_FIELD_HINTS = {
  phone: "We'll text or call this number. Double-check it is correct.",
  instagram: "We'll DM this account. Double-check it is correct.",
};

export function contactTypeLabel(type) {
  if (type === "email") return "Email";
  const found = LEGACY_CONTACT_TYPES.find((entry) => entry.value === type);
  return found?.label ?? "Contact";
}

export function isOfferedContactType(type) {
  return CONTACT_TYPES.some((entry) => entry.value === type);
}

export function filledContactTypes(contactValues) {
  return CONTACT_TYPES.filter(
    (type) => (contactValues?.[type.value] ?? "").trim() !== ""
  );
}

export function preferredContactOptions(contactValues) {
  return CONTACT_TYPES.map((type) => {
    const value = (contactValues?.[type.value] ?? "").trim();
    return {
      id: type.value,
      label: value ? `${type.label} (${value})` : type.label,
    };
  });
}

export function effectivePreferredContactId(preferredId, contactValues) {
  if (isOfferedContactType(preferredId)) return preferredId;
  return filledContactTypes(contactValues)[0]?.value ?? "";
}

/** US numbers: 10 digits, or 11 starting with 1. */
export function isValidPhone(value) {
  const digits = String(value ?? "").replace(/\D/g, "");
  if (digits.length === 10) return true;
  if (digits.length === 11 && digits.startsWith("1")) return true;
  return false;
}

export function phoneFieldError(value, { required = false } = {}) {
  const trimmed = String(value ?? "").trim();
  if (!trimmed) return required ? "required" : false;
  return isValidPhone(trimmed) ? false : "invalid";
}

export function contactFieldErrors({ preferredId, contactValues } = {}) {
  const phoneValue = contactValues?.phone ?? "";
  const instagramValue = (contactValues?.instagram ?? "").trim();
  return {
    preferredContact: isOfferedContactType(preferredId) ? false : "required",
    phone: phoneFieldError(phoneValue, { required: preferredId === "phone" }),
    instagram:
      preferredId === "instagram" && !instagramValue ? "required" : false,
  };
}

export function hasContactFieldErrors(errors) {
  return Boolean(
    errors?.preferredContact || errors?.phone || errors?.instagram
  );
}

/** Dropdown options for admin: Discord only when the row is already Discord. */
export function contactTypeOptionsFor(currentType) {
  if (currentType === "discord") return LEGACY_CONTACT_TYPES;
  return CONTACT_TYPES;
}

export function isPreferredContact(preferredType, contactType) {
  return (preferredType || "email") === contactType;
}

export function preferredContactReachSentence({
  preferredId,
  contactValues,
  preferredValue,
}) {
  if (!isOfferedContactType(preferredId)) {
    return "Choose phone or Instagram.";
  }
  const label = contactTypeLabel(preferredId);
  const value = (
    contactValues?.[preferredId] ??
    preferredValue ??
    ""
  ).trim();
  if (!value) {
    return preferredId === "instagram"
      ? "Enter your Instagram username so we can reach you."
      : "Enter your phone number so we can reach you.";
  }
  return `We'll only contact you by ${label} at ${value}. Make sure this is correct.`;
}
