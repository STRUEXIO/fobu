import type { Context, MiddlewareHandler } from "hono";

/**
 * Einfaches Rate-Limit im Speicher (feste Fenster je Minute). Reicht für eine API-Instanz;
 * für mehrere Instanzen später auf Redis/Valkey umstellen.
 */
export function rateLimit(opts: { perMinute: number; key: (c: Context) => string }): MiddlewareHandler {
  const hits = new Map<string, { count: number; reset: number }>();
  return async (c, next) => {
    const now = Date.now();
    const k = opts.key(c);
    let entry = hits.get(k);
    if (!entry || entry.reset <= now) {
      entry = { count: 0, reset: now + 60_000 };
      hits.set(k, entry);
      if (hits.size > 10_000) for (const [key, e] of hits) if (e.reset <= now) hits.delete(key);
    }
    entry.count++;
    if (entry.count > opts.perMinute) {
      c.header("Retry-After", String(Math.ceil((entry.reset - now) / 1000)));
      return c.json({ ok: false, message: "rate_limited" }, 429);
    }
    await next();
  };
}

/** Client-IP hinter n vertrauenswürdigen Proxys (X-Forwarded-For von rechts gelesen). */
export function clientIp(c: Context, trustedHops: number): string {
  const xff = c.req.header("x-forwarded-for");
  if (xff && trustedHops > 0) {
    const parts = xff.split(",").map((s) => s.trim()).filter(Boolean);
    const ip = parts[parts.length - trustedHops];
    if (ip) return ip;
  }
  return c.req.header("x-real-ip") ?? "unknown";
}
