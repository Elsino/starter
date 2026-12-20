const compact = new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 2 });
const whole = new Intl.NumberFormat('en');
export const fmt = (n) => (n < 10000 ? whole.format(Math.floor(n)) : compact.format(n));
export const fmtWhole = (n) => whole.format(Math.floor(n));
