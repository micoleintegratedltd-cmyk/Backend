export interface Service {
  id: string;
  categoryId: string;
  slug: string;
  name: string;
  sortOrder: number;
  active: boolean;
}

// A heading that gathers related categories, like Home repairs.
export interface CategoryGroup {
  id: string;
  slug: string;
  name: string;
  sortOrder: number;
  active: boolean;
}

export interface Category {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  groupId: string | null;
  sortOrder: number;
  active: boolean;
  licenceRequired: boolean;
  fieldCheckRequired: boolean;
  imageKey: string | null;
  services: Service[];
}

// A section of the shop, like Timber. Vendors and products refer to it by slug.
export interface ShopCategory {
  id: string;
  slug: string;
  name: string;
  sortOrder: number;
  active: boolean;
}

// Turns a display name into a stable URL slug, like "AC & appliances" -> "ac-and-appliances".
export function slugify(name: string): string {
  return name
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}
