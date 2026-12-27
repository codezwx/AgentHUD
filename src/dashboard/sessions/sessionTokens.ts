import { formatTokensLocale } from "../../format";

// Use the same decimal units across session charts, task lists and project tables.
export function sessionTokens(value: number | null | undefined): string {
  if (value == null || !Number.isFinite(value) || value < 0) return "—";
  if (value >= 999_995_000 && value < 1e9) return "1B";
  if (value >= 999_995 && value < 1e6) return "1M";
  return formatTokensLocale(value, "en");
}
