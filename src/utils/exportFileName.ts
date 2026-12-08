/**
 * `Parents 2026-12-08` — the table's name and the local date, so a week of exports in a
 * Downloads folder sorts by day and says what each one is. Local, not UTC: an export
 * made at 8pm in the US would otherwise be stamped with tomorrow's date.
 * The grid's exporter adds `.csv`.
 */
export const exportFileName = (label: string, now: Date) => {
  const pad = (n: number) => String(n).padStart(2, '0');
  const day = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
  return `${label}s ${day}`;
};
