export const getSafeTrackingUrl = (value: string): string | null => {
  const trimmedValue = value.trim();

  if (!trimmedValue) return null;

  try {
    const url = new URL(trimmedValue);

    return url.protocol === "http:" || url.protocol === "https:"
      ? trimmedValue
      : null;
  } catch {
    return null;
  }
};

export { sortOrderHistories } from "@/entities/order";
