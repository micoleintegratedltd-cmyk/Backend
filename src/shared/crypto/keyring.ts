import { CryptoError } from './errors.js';

// The unwrapped AES-256 data keys, held in memory. One of them is the active key for new encryption.
export class Keyring {
  private readonly keys = new Map<number, Buffer>();
  private activeId: number | null = null;

  add(id: number, key: Buffer, active = false): void {
    if (key.length !== 32) throw new CryptoError('malformed_ciphertext', 'Data keys must be 32 bytes.');
    if (id < 1 || id > 0xffff) throw new CryptoError('unknown_key', 'Key ids must fit in 16 bits.');
    this.keys.set(id, key);
    if (active) this.activeId = id;
  }

  get(id: number): Buffer {
    const key = this.keys.get(id);
    if (!key) throw new CryptoError('unknown_key', `No data key with id ${id}.`);
    return key;
  }

  active(): { id: number; key: Buffer } {
    if (this.activeId === null) throw new CryptoError('no_active_key', 'The keyring has no active key.');
    return { id: this.activeId, key: this.get(this.activeId) };
  }

  get activeKeyId(): number | null {
    return this.activeId;
  }

  get size(): number {
    return this.keys.size;
  }
}
