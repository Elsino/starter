const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 2 });
const whole = new Intl.NumberFormat('en');
export const fmt = (n) => (n < 10000 ? whole.format(Math.floor(n)) : compact.format(n));
export const fmtWhole = (n) => whole.format(Math.floor(n));
/** Depth in km below sea level: metres near the top, km below that. */
export function fmtKm(km) {
  if (km < 0) return `+${whole.format(Math.round(-km * 1000))} m`;
  if (km < 1) return `${whole.format(Math.round(km * 1000))} m`;
  if (km < 10) return `${km.toFixed(1)} km`;
  return `${whole.format(Math.round(km))} km`;
}
