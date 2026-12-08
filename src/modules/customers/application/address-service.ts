import type { Database } from '../../../shared/database/index.js';
import { isInNigeria, NotFoundError } from '../../../shared/kernel/index.js';
import { MAX_ADDRESSES, type Address } from '../domain/address.js';
import { outsideNigeria, tooManyAddresses } from '../domain/errors.js';
import type { CustomerRepository, NewAddress } from '../domain/repositories.js';

export type AddressInput = NewAddress & { makeDefault?: boolean };

// Manages a customer's addresses. As long as they have any, exactly one is the default.
export class AddressService {
  constructor(
    private readonly db: Database,
    private readonly repo: CustomerRepository,
  ) {}

  list(userId: string): Promise<Address[]> {
    return this.repo.listAddresses(userId);
  }

  add(userId: string, input: AddressInput): Promise<Address> {
    const { makeDefault, ...address } = input;
    assertInNigeria(address);
    return this.db.transaction(async () => {
      await this.lock(userId);
      const count = await this.repo.countAddresses(userId);
      if (count >= MAX_ADDRESSES) throw tooManyAddresses();
      const isDefault = count === 0 || makeDefault === true;
      const created = await this.repo.createAddress(userId, address, false);
      if (isDefault) await this.repo.setDefaultAddress(userId, created.id);
      return { ...created, isDefault };
    });
  }

  update(userId: string, addressId: string, changes: Partial<AddressInput>): Promise<Address> {
    const { makeDefault, ...fields } = changes;
    return this.db.transaction(async () => {
      await this.lock(userId);
      const current = await this.find(userId, addressId);
      const next = { ...current, ...fields };
      assertInNigeria(next);
      const saved = await this.repo.updateAddress(next);
      if (makeDefault && !saved.isDefault) {
        await this.repo.setDefaultAddress(userId, addressId);
        return { ...saved, isDefault: true };
      }
      return saved;
    });
  }

  setDefault(userId: string, addressId: string): Promise<Address> {
    return this.db.transaction(async () => {
      await this.lock(userId);
      const address = await this.find(userId, addressId);
      await this.repo.setDefaultAddress(userId, addressId);
      return { ...address, isDefault: true };
    });
  }

  // Deletes an address. If it was the default, the oldest address left becomes the new default.
  remove(userId: string, addressId: string): Promise<void> {
    return this.db.transaction(async () => {
      await this.lock(userId);
      const address = await this.find(userId, addressId);
      await this.repo.deleteAddress(userId, addressId);
      if (!address.isDefault) return;
      const [next] = await this.repo.listAddresses(userId);
      if (next) await this.repo.setDefaultAddress(userId, next.id);
    });
  }

  private async lock(userId: string): Promise<void> {
    await this.repo.ensureProfile(userId);
    await this.repo.lockProfile(userId);
  }

  private async find(userId: string, addressId: string): Promise<Address> {
    const address = await this.repo.findAddress(userId, addressId);
    if (!address) throw new NotFoundError('Address');
    return address;
  }
}

function assertInNigeria(address: Pick<NewAddress, 'coordinates'>): void {
  if (address.coordinates && !isInNigeria(address.coordinates)) throw outsideNigeria();
}
