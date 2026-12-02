export const APP_TIMEZONE = "America/Asuncion";

/**
 * Formats an ISO UTC timestamp for display in America/Asuncion (Paraguayan Spanish).
 */
export function formatAsuncionDateTime(isoUtc: string | Date | null | undefined): string {
  if (!isoUtc) return "—";
  const date = typeof isoUtc === "string" ? new Date(isoUtc) : isoUtc;
  if (Number.isNaN(date.getTime())) return "—";

  const formatted = new Intl.DateTimeFormat("es-PY", {
    timeZone: APP_TIMEZONE,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(date);

  return `${formatted} (PY)`;
}

export function formatAsuncionDate(isoUtc: string | Date | null | undefined): string {
  if (!isoUtc) return "—";
  const date = typeof isoUtc === "string" ? new Date(isoUtc) : isoUtc;
  if (Number.isNaN(date.getTime())) return "—";

  return new Intl.DateTimeFormat("es-PY", {
    timeZone: APP_TIMEZONE,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(date);
}

/**
 * Converts a UTC Date/ISO to a value compatible with <input type="datetime-local">
 * representing wall-clock time in America/Asuncion.
 */
export function utcToAsuncionInputValue(isoUtc: string | Date = new Date()): string {
  const date = typeof isoUtc === "string" ? new Date(isoUtc) : isoUtc;
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: APP_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);

  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "00";
  const hour = get("hour") === "24" ? "00" : get("hour");
  return `${get("year")}-${get("month")}-${get("day")}T${hour}:${get("minute")}`;
}

/**
 * Converts an America/Asuncion wall-clock datetime-local string (YYYY-MM-DDTHH:mm)
 * into a canonical UTC ISO-8601 string for database storage.
 */
export function asuncionInputToUtcIso(localValue: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(localValue.trim());
  if (!match) {
    const parsed = new Date(localValue);
    if (Number.isNaN(parsed.getTime())) {
      throw new Error("Fecha y hora inválidas.");
    }
    return parsed.toISOString();
  }

  const [, y, m, d, hh, mm, ss = "00"] = match;
  // Estimate UTC timestamp and adjust by actual America/Asuncion offset at that date (handles DST cleanly)
  const utcGuess = Date.UTC(Number(y), Number(m) - 1, Number(d), Number(hh), Number(mm), Number(ss));
  const asuncionStr = new Intl.DateTimeFormat("en-US", {
    timeZone: APP_TIMEZONE,
    timeZoneName: "shortOffset",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(utcGuess));

  const offsetMatch = /GMT([+-])(\d{1,2})(?::(\d{2}))?/.exec(asuncionStr);
  let offsetMinutes = -180; // Paraguay standard UTC-3
  if (offsetMatch) {
    const sign = offsetMatch[1] === "+" ? 1 : -1;
    const oh = Number(offsetMatch[2]);
    const om = Number(offsetMatch[3] ?? "0");
    offsetMinutes = sign * (oh * 60 + om);
  }

  const exactUtcMs = utcGuess - offsetMinutes * 60 * 1000;
  return new Date(exactUtcMs).toISOString();
}
