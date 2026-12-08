// Nightly backup: the whole database written to R2 by the 02:00 IST job (worker/observe.ts), so a recent copy exists
// without anyone running `npm run db:backup` on a laptop. The file has the same shape as that script's, so
// `npm run db:restore-check -- <file>` checks a downloaded copy. Kept for KEEP_DAYS, then deleted.
//
// The copy is streamed: documents are read in batches and uploaded in fixed-size parts (an R2 multipart upload), so
// the Worker holds at most one part in memory however large the database grows.
//
// The bucket is private and no route serves this prefix: photo routes only read keys stored on records, and the
// app-release route only reads app-releases/.
import { DEMO_DATABASE } from './demo';
import { mongo } from './mongo';

export const BACKUP_PREFIX = 'db-backups/';
const KEEP_DAYS = 30;
/** R2 needs every part but the last to be the same size, and at least 5 MiB. */
export const PART_BYTES = 8 * 1024 * 1024;

export interface BackupResult { key: string; bytes: number; collections: Record<string, number>; pruned: number }

type Upload = Pick<R2MultipartUpload, 'uploadPart' | 'complete'>;

/** Collects text into parts of exactly `partBytes` (the last one shorter) and uploads each as it fills. */
export class PartWriter {
  readonly parts: R2UploadedPart[] = [];
  bytes = 0;
  #buffer: Uint8Array;
  #length = 0;
  readonly #encoder = new TextEncoder();
  constructor(private readonly upload: Upload, private readonly partBytes = PART_BYTES) {
    this.#buffer = new Uint8Array(partBytes);
  }

  async write(text: string) {
    let bytes = this.#encoder.encode(text);
    this.bytes += bytes.length;
    while (bytes.length) {
      const take = Math.min(bytes.length, this.partBytes - this.#length);
      this.#buffer.set(bytes.subarray(0, take), this.#length);
      this.#length += take;
      bytes = bytes.subarray(take);
      if (this.#length === this.partBytes) await this.#send();
    }
  }

  async #send() {
    const part = this.#buffer.subarray(0, this.#length);
    this.parts.push(await this.upload.uploadPart(this.parts.length + 1, part));
    this.#buffer = new Uint8Array(this.partBytes);
    this.#length = 0;
  }

  /** Uploads what is left and joins the parts into one object. */
  async finish(): Promise<R2Object> {
    if (this.#length || !this.parts.length) await this.#send();
    return this.upload.complete(this.parts);
  }
}

export async function nightlyBackup(env: Env, now = new Date()): Promise<BackupResult | null> {
  if (env.MONGODB_DB === DEMO_DATABASE) return null;
  // One file per day; running the job twice on one day replaces that day's file.
  const prefix = `${BACKUP_PREFIX}${env.MONGODB_DB}-`;
  const key = `${prefix}${now.toISOString().slice(0, 10)}.json`;
  const upload = await env.PHOTOS.createMultipartUpload(key, {
    httpMetadata: { contentType: 'application/json' },
    customMetadata: { database: env.MONGODB_DB, exportedAt: now.toISOString() },
  });
  const writer = new PartWriter(upload);
  let counts: Record<string, number>;
  try {
    counts = await mongo(env).exportTo((text) => writer.write(text), now.toISOString());
    await writer.finish();
  } catch (err) {
    // Nothing half-written is left behind; yesterday's file is still there.
    await upload.abort().catch(() => {});
    throw err;
  }

  const cutoff = now.getTime() - KEEP_DAYS * 86_400_000;
  const old: string[] = [];
  let cursor: string | undefined;
  do {
    const page = await env.PHOTOS.list({ prefix, cursor });
    for (const o of page.objects) if (o.key !== key && o.uploaded.getTime() < cutoff) old.push(o.key);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  if (old.length) await env.PHOTOS.delete(old);

  return { key, bytes: writer.bytes, collections: counts, pruned: old.length };
}
