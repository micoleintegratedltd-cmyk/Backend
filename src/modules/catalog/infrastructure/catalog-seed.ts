import type { PrismaClient } from '../../../shared/database/client.js';
import { newId } from '../../../shared/kernel/index.js';
import { slugify } from '../domain/catalog.js';

// The categories customers pick from when setting their preferences, in display order, each with a few
// starter services.
export const CATALOG_SEED: ReadonlyArray<{ name: string; description: string; services: string[] }> = [
  {
    name: 'Plumbing',
    description: 'Leaks, pipes, drains and water systems',
    services: [
      'Leak repair',
      'Pipe installation',
      'Drain unblocking',
      'Toilet and sink fitting',
      'Water heater installation',
      'Borehole and pumping machine',
    ],
  },
  {
    name: 'Electrical',
    description: 'Wiring, faults, lighting and power backup',
    services: [
      'House wiring',
      'Fault finding and repair',
      'Socket and switch installation',
      'Lighting installation',
      'Inverter and solar installation',
      'Prepaid meter installation',
    ],
  },
  {
    name: 'Carpentry',
    description: 'Carpentry and custom furniture',
    services: [
      'Custom cabinetry',
      'Wardrobes',
      'Furniture restoration',
      'Architectural millwork',
      'Deck construction',
      'Door fitting',
    ],
  },
  {
    name: 'Cleaning',
    description: 'Homes, offices and post-construction',
    services: [
      'Home cleaning',
      'Deep cleaning',
      'Post-construction cleaning',
      'Office cleaning',
      'Upholstery and rug cleaning',
      'Fumigation and pest control',
    ],
  },
  {
    name: 'AC & appliances',
    description: 'Air conditioners and home appliances',
    services: [
      'AC installation',
      'AC servicing and gas refill',
      'Refrigerator repair',
      'Washing machine repair',
      'Cooker and oven repair',
    ],
  },
  {
    name: 'Painting',
    description: 'Interior, exterior and decorative finishes',
    services: [
      'Interior painting',
      'Exterior painting',
      'POP ceiling',
      'Wallpaper installation',
      'Texture and decorative finishes',
    ],
  },
  {
    name: 'Moving & haulage',
    description: 'Relocation, trucks and waste removal',
    services: [
      'Home relocation',
      'Office relocation',
      'Truck hire',
      'Packing and unpacking',
      'Waste evacuation',
    ],
  },
  {
    name: 'Tiling & masonry',
    description: 'Tiles, blocks, plaster and paving',
    services: [
      'Floor tiling',
      'Wall tiling',
      'Blockwork',
      'Plastering and screeding',
      'Interlocking paving',
      'Concrete work',
    ],
  },
  {
    name: 'Beauty & wellness',
    description: 'Hair, makeup, nails and massage',
    services: ['Hair styling', 'Barbing', 'Makeup', 'Nail care', 'Massage', 'Skincare and facials'],
  },
  {
    name: 'Events & catering',
    description: 'Food, decor, sound and coverage',
    services: [
      'Catering',
      'Event decoration',
      'Cakes and small chops',
      'Event planning',
      'DJ and sound',
      'Photography and video',
    ],
  },
  {
    name: 'Auto care',
    description: 'Repairs, electrics, body work and tyres',
    services: [
      'Mechanic and diagnostics',
      'Auto electrical',
      'Panel beating and spraying',
      'Vulcanizing and tyres',
      'Car wash and detailing',
      'Car AC repair',
    ],
  },
  {
    name: 'Tech repairs',
    description: 'Phones, computers, electronics and networks',
    services: [
      'Phone repair',
      'Laptop and computer repair',
      'TV and electronics repair',
      'CCTV and security installation',
      'Networking and Wi-Fi setup',
      'Printer repair',
    ],
  },
];

// Adds the starter catalog without touching rows that already exist. You can run it as often as you like.
export async function seedCatalog(prisma: PrismaClient): Promise<number> {
  for (const [index, entry] of CATALOG_SEED.entries()) {
    const slug = slugify(entry.name);
    const category = await prisma.category.upsert({
      where: { slug },
      create: { id: newId(), slug, name: entry.name, description: entry.description, sortOrder: index },
      update: {},
    });
    for (const [position, name] of entry.services.entries()) {
      const serviceSlug = slugify(name);
      await prisma.service.upsert({
        where: { categoryId_slug: { categoryId: category.id, slug: serviceSlug } },
        create: { id: newId(), categoryId: category.id, slug: serviceSlug, name, sortOrder: position },
        update: {},
      });
    }
  }
  return CATALOG_SEED.length;
}

// The shop's sections at launch, in display order. Admin can rename, reorder and retire them afterwards.
export const SHOP_CATEGORY_SEED: ReadonlyArray<{ slug: string; name: string }> = [
  { slug: 'hardware-fittings', name: 'Hardware & fittings' },
  { slug: 'timber', name: 'Timber' },
  { slug: 'tools', name: 'Tools' },
  { slug: 'paint-finishes', name: 'Paint & finishes' },
  { slug: 'plumbing-supplies', name: 'Plumbing supplies' },
  { slug: 'electrical', name: 'Electrical' },
  { slug: 'building-materials', name: 'Building materials' },
  { slug: 'cleaning-supplies', name: 'Cleaning supplies' },
];

// Adds any launch shop category that is missing. Admin's changes to existing ones are left alone.
export async function seedShopCategories(prisma: PrismaClient): Promise<number> {
  await prisma.shopCategory.createMany({
    data: SHOP_CATEGORY_SEED.map((category, index) => ({ id: newId(), ...category, sortOrder: index })),
    skipDuplicates: true,
  });
  return SHOP_CATEGORY_SEED.length;
}
