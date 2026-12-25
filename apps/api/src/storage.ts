import { uiText } from "./uiLanguage";
import { createReadStream } from "node:fs";
import { mkdir, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { Readable } from "node:stream";

/** Dateiablage auf einem Volume. S3 kann später hinter derselben Schnittstelle folgen. */
export interface Storage {
  put(key: string, data: Uint8Array): Promise<void>;
  /** `range`: Bytebereich inklusive Ende (für HTTP-Range, z. B. Videos in Safari). */
  stream(key: string, range?: { start: number; end: number }): ReadableStream;
  remove(key: string): Promise<void>;
}

export function localStorage(root: string): Storage {
  const base = resolve(root);
  const pathOf = (key: string) => {
    const p = resolve(join(base, key));
    if (!p.startsWith(base + "/")) throw new Error(uiText("Ungültiger Speicherschlüssel"));
    return p;
  };
  return {
    async put(key, data) {
      const p = pathOf(key);
      await mkdir(dirname(p), { recursive: true });
      await writeFile(p, data, { mode: 0o640 });
    },
    stream(key, range) {
      return Readable.toWeb(createReadStream(pathOf(key), range)) as ReadableStream;
    },
    async remove(key) {
      await rm(pathOf(key), { force: true });
    },
  };
}

/** Für Tests: alles im Speicher. */
export function memoryStorage(): Storage & { files: Map<string, Uint8Array> } {
  const files = new Map<string, Uint8Array>();
  return {
    files,
    async put(key, data) {
      files.set(key, data);
    },
    stream(key, range) {
      const data = files.get(key);
      if (!data) throw new Error(uiText("Datei fehlt"));
      const part = range ? data.slice(range.start, range.end + 1) : data;
      return new Blob([Buffer.from(part)]).stream() as ReadableStream;
    },
    async remove(key) {
      files.delete(key);
    },
  };
}
