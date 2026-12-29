import { formatTokensLocale } from "../../format";

// Use the same decimal units across session charts, task lists and project tables.
export function sessionTokens(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value) || value < 0) return "—";
  return formatTokensLocale(value, "en");
}
