import { isUniqueViolation } from '../../../shared/database/index.js';
import { NotFoundError } from '../../../shared/kernel/index.js';
import { slugify, type CategoryGroup } from '../domain/catalog.js';
import { groupTaken, groupUnavailable } from '../domain/errors.js';
import type { CategoryGroupChanges, CategoryGroupRepository } from '../domain/repositories.js';

// The headings that gather categories together on the apps, like Home repairs.
export class CategoryGroupService {
  constructor(private readonly repo: CategoryGroupRepository) {}

  list(includeRetired = false): Promise<CategoryGroup[]> {
    return this.repo.list({ includeRetired });
  }

  // Every group by id, retired ones included, for showing on categories.
  async byId(): Promise<Map<string, CategoryGroup>> {
    return new Map((await this.repo.list({ includeRetired: true })).map((group) => [group.id, group]));
  }

  // Fails with a 422 unless the group exists and is open. Null means no group, which is fine.
  async check(groupId: string | null | undefined): Promise<void> {
    if (!groupId) return;
    const group = await this.repo.find(groupId);
    if (!group?.active) throw groupUnavailable();
  }

  async create(input: { name: string; sortOrder?: number }): Promise<CategoryGroup> {
    const sortOrder = input.sortOrder ?? (await this.repo.list({ includeRetired: true })).length;
    try {
      return await this.repo.create({ slug: slugify(input.name), name: input.name, sortOrder });
    } catch (error) {
      if (isUniqueViolation(error)) throw groupTaken();
      throw error;
    }
  }

  async update(id: string, changes: CategoryGroupChanges): Promise<CategoryGroup> {
    const group = await this.repo.update(id, changes);
    if (!group) throw new NotFoundError('Category group');
    return group;
  }
}
