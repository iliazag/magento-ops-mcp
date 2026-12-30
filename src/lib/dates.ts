const DAY_MS = 86_400_000;

/** Adds whole days to a YYYY-MM-DD date. */
export function addDays(date: string, days: number): string {
  return new Date(Date.parse(date) + days * DAY_MS).toISOString().slice(0, 10);
}

export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(to) - Date.parse(from)) / DAY_MS);
}

/** The calendar day, in the store's time zone, on which a moment falls. */
export function dayOf(moment: Date, timeZone: string): string {
  // The Swedish locale writes dates as YYYY-MM-DD.
  return new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short' }).format(moment);
}

/** Magento returns UTC times as `2026-01-31 13:45:00`. */
export function parseMagentoTime(value: string): Date {
  return new Date(`${value.replace(' ', 'T')}Z`);
}

export function toMagentoTime(moment: Date): string {
  return moment.toISOString().slice(0, 19).replace('T', ' ');
}

/** The first moment of a day in the store's time zone, written the way Magento stores times. */
export function startOfDay(date: string, timeZone: string): string {
  const midnight = Date.parse(`${date}T00:00:00Z`);
  // The offset is looked up twice, as the first guess can fall on the other side of a clock change.
  let moment = midnight - offsetMs(new Date(midnight), timeZone);
  moment = midnight - offsetMs(new Date(moment), timeZone);
  return toMagentoTime(new Date(moment));
}

function offsetMs(moment: Date, timeZone: string): number {
  const local = new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short', timeStyle: 'medium' }).format(moment);
  return Date.parse(`${local.replace(' ', 'T')}Z`) - Math.floor(moment.getTime() / 1000) * 1000;
}
