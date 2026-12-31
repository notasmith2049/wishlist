/** Formats a euro price hint the way it is shown next to a gift. */
export function formatEuro(amount: number): string {
  if (!Number.isFinite(amount) || amount < 0) return "";
  const rounded = Math.round(amount * 100) / 100;
  const text = Number.isInteger(rounded)
    ? String(rounded)
    : rounded.toFixed(2).replace(".", ",");
  return `€${text}`;
}
