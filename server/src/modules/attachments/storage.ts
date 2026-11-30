import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../../config';

/** Local-filesystem blob storage. Keys are opaque and never derived from user input. */
export const storage = {
  init(): void {
    fs.mkdirSync(config.uploadDir, { recursive: true });
  },

  newKey(): string {
    const id = crypto.randomUUID();
    return path.posix.join(id.slice(0, 2), id);
  },

  pathFor(key: string): string {
    return path.join(config.uploadDir, key);
  },

  async moveIn(tempPath: string, key: string): Promise<void> {
    const dest = this.pathFor(key);
    await fs.promises.mkdir(path.dirname(dest), { recursive: true });
    try {
      await fs.promises.rename(tempPath, dest);
    } catch {
      await fs.promises.copyFile(tempPath, dest);
      await fs.promises.unlink(tempPath).catch(() => undefined);
    }
  },

  async remove(keys: string[]): Promise<void> {
    await Promise.all(keys.map((k) => fs.promises.unlink(this.pathFor(k)).catch(() => undefined)));
  },
};
