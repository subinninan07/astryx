// Shared by the app and the server, so both use the same brand and series names.
export const BRANDS = ['Hot Wheels', 'Matchbox', 'MINI GT', 'Tarmac Works', 'INNO64', 'Tomica', 'Kaido House', 'CCA', 'Maisto'];
export const HW_SERIES = ['Mainline', 'Treasure Hunt', 'Super Treasure Hunt', 'Premium', 'Silver Series', 'Collector Edition', 'Specialty Series'];

const key = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

// "mini gt", "Hotwheels" and "inno 64" become the listed names; any other brand is kept as typed.
export function normBrand(s?: string | null): string | null {
  const t = (s ?? '').trim();
  if (!t) return null;
  return BRANDS.find((b) => key(b) === key(t)) ?? t.slice(0, 60);
}

const SERIES_SHORT: Record<string, string> = { th: 'Treasure Hunt', sth: 'Super Treasure Hunt', regulartreasurehunt: 'Treasure Hunt' };

export function normSeries(s?: string | null): string | null {
  const t = (s ?? '').trim();
  if (!t) return null;
  return HW_SERIES.find((x) => key(x) === key(t)) ?? SERIES_SHORT[key(t)] ?? t.slice(0, 60);
}
