/**
 * Minimaler iCalendar-Export (RFC 5545) für Termine aus Anmeldungen.
 * Zeiten sind lokal „Europe/Berlin“ (wie im Editor eingegeben); die VTIMEZONE-Definition
 * liegt bei, damit Outlook, Apple und Google sie korrekt einordnen.
 */

export interface IcsEvent {
  uid: string;
  /** `YYYY-MM-DDTHH:MM` in Europe/Berlin – bei `allDay` nur `YYYY-MM-DD` */
  start: string;
  allDay?: boolean;
  end?: string;
  summary: string;
  location?: string;
  description?: string;
  url?: string;
}

const VTIMEZONE = [
  "BEGIN:VTIMEZONE",
  "TZID:Europe/Berlin",
  "BEGIN:DAYLIGHT",
  "TZOFFSETFROM:+0100",
  "TZOFFSETTO:+0200",
  "TZNAME:CEST",
  "DTSTART:19700329T020000",
  "RRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU",
  "END:DAYLIGHT",
  "BEGIN:STANDARD",
  "TZOFFSETFROM:+0200",
  "TZOFFSETTO:+0100",
  "TZNAME:CET",
  "DTSTART:19701025T030000",
  "RRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU",
  "END:STANDARD",
  "END:VTIMEZONE",
];

const nextDay = (d: string) => {
  const [y, m, day] = d.split("-").map(Number) as [number, number, number];
  return new Date(Date.UTC(y, m - 1, day + 1)).toISOString().slice(0, 10).replace(/-/g, "");
};

/** Text nach RFC 5545 maskieren. */
export const escapeText = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");

/** Zeilen auf 75 Oktette falten (UTF-8-sicher, nicht mitten im Zeichen). */
export function fold(line: string): string {
  const enc = new TextEncoder();
  if (enc.encode(line).length <= 75) return line;
  const parts: string[] = [];
  let cur = "";
  let curBytes = 0;
  for (const ch of line) {
    const b = enc.encode(ch).length;
    const limit = parts.length === 0 ? 75 : 74; // Folgezeilen beginnen mit einem Leerzeichen
    if (curBytes + b > limit) {
      parts.push(cur);
      cur = "";
      curBytes = 0;
    }
    cur += ch;
    curBytes += b;
  }
  parts.push(cur);
  return parts.join("\r\n ");
}

const local = (s: string) => s.replace(/[-:]/g, "") + "00"; // 2026-11-14T10:00 → 20261114T100000
const utcStamp = (d: Date) => d.toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");

function addHours(start: string, hours: number): string {
  const [d, t] = start.split("T") as [string, string];
  const [y, m, day] = d.split("-").map(Number) as [number, number, number];
  const [hh, mm] = t.split(":").map(Number) as [number, number];
  const dt = new Date(Date.UTC(y, m - 1, day, hh + hours, mm));
  return dt.toISOString().slice(0, 16);
}

export function buildIcs(events: IcsEvent[], opts: { method?: "PUBLISH" | "CANCEL"; now?: Date } = {}): string {
  const now = opts.now ?? new Date();
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Fobu//Formulare//DE", "CALSCALE:GREGORIAN", `METHOD:${opts.method ?? "PUBLISH"}`, ...VTIMEZONE];
  for (const e of events) {
    lines.push(
      "BEGIN:VEVENT",
      `UID:${e.uid}`,
      `DTSTAMP:${utcStamp(now)}`,
      ...(e.allDay
        ? [`DTSTART;VALUE=DATE:${e.start.slice(0, 10).replace(/-/g, "")}`, `DTEND;VALUE=DATE:${nextDay(e.start.slice(0, 10))}`]
        : [`DTSTART;TZID=Europe/Berlin:${local(e.start)}`, `DTEND;TZID=Europe/Berlin:${local(e.end ?? addHours(e.start, 1))}`]),
      `SUMMARY:${escapeText(e.summary)}`,
      ...(e.location ? [`LOCATION:${escapeText(e.location)}`] : []),
      ...(e.description ? [`DESCRIPTION:${escapeText(e.description)}`] : []),
      ...(e.url ? [`URL:${e.url}`] : []),
      ...(opts.method === "CANCEL" ? ["STATUS:CANCELLED", "SEQUENCE:1"] : ["STATUS:CONFIRMED", "SEQUENCE:0"]),
      "END:VEVENT",
    );
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}
