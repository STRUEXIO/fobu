/**
 * Begrenzt gleichzeitige, speicherintensive Arbeiten (Auswertungen über alle Antworten, Suche) je Prozess.
 * Weitere Anfragen warten kurz in der Schlange, statt den Speicher zu vervielfachen.
 */
export function limiter(max: number) {
  let running = 0;
  const queue: Array<() => void> = [];
  const next = () => {
    if (running >= max) return;
    const go = queue.shift();
    if (go) {
      running++;
      go();
    }
  };
  return async function run<T>(task: () => Promise<T>): Promise<T> {
    await new Promise<void>((resolve) => {
      queue.push(resolve);
      next();
    });
    try {
      return await task();
    } finally {
      running--;
      next();
    }
  };
}

/** Kleiner Zwischenspeicher mit Ablaufzeit (z. B. für öffentlich geteilte Ergebnisse). */
export function ttlCache<V>(ttlMs: number, maxEntries = 200) {
  const map = new Map<string, { at: number; value: Promise<V> }>();
  return (key: string, load: () => Promise<V>): Promise<V> => {
    const hit = map.get(key);
    if (hit && Date.now() - hit.at < ttlMs) return hit.value;
    const value = load();
    map.set(key, { at: Date.now(), value });
    value.catch(() => map.delete(key));
    if (map.size > maxEntries) map.delete(map.keys().next().value!);
    return value;
  };
}
