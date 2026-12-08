import argon2 from 'argon2';

export interface PasswordHasherOptions {
  memoryCost: number;
  timeCost: number;
  parallelism: number;
}

// The second argon2id setting that RFC 9106 recommends: 64 MiB of memory, 3 passes, 4 lanes.
export const DEFAULT_PASSWORD_OPTIONS: PasswordHasherOptions = {
  memoryCost: 65_536,
  timeCost: 3,
  parallelism: 4,
};

// Hashes and checks passwords and other secrets with argon2id.
export class PasswordHasher {
  constructor(private readonly options: PasswordHasherOptions = DEFAULT_PASSWORD_OPTIONS) {}

  hash(secret: string): Promise<string> {
    return argon2.hash(secret, { type: argon2.argon2id, ...this.options });
  }

  async verify(hash: string, secret: string): Promise<boolean> {
    try {
      return await argon2.verify(hash, secret);
    } catch {
      return false;
    }
  }

  needsRehash(hash: string): boolean {
    return argon2.needsRehash(hash, { ...this.options });
  }
}
