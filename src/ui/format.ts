/** Shared display formatters (status bar, panels, playback). */

const WINDS_16 = [
  'N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE',
  'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW',
] as const;

export function compass16(deg: number): string {
  return WINDS_16[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];
}

export function formatSimTime(minutes: number): string {
  const m = Math.floor(minutes);
  const days = Math.floor(m / 1440);
  const hours = Math.floor((m % 1440) / 60);
  const mins = m % 60;
  if (days > 0) return `${days}D ${String(hours).padStart(2, '0')}H`;
  if (hours > 0) return `${hours}H ${String(mins).padStart(2, '0')}M`;
  return `${mins}M`;
}

export function formatHa(ha: number): string {
  if (ha === 0) return '0';
  if (ha < 10) return ha.toFixed(1);
  return Math.round(ha).toLocaleString('en-US');
}

/** Tick duration for the playback bar: "1 SIM MIN", "0.48 SIM MIN" → "29 SIM SEC". */
export function formatTickDuration(minutes: number): string {
  if (minutes < 1) return `${Math.round(minutes * 60)} SIM SEC`;
  if (Number.isInteger(minutes)) return `${minutes} SIM MIN`;
  return `${minutes.toFixed(2)} SIM MIN`;
}
