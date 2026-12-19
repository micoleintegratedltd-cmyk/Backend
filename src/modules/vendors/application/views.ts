import { maskPhone } from '../../../shared/kernel/index.js';
import { missingForPublish, SHOP_CATEGORY_NAMES, isPublic, type Vendor } from '../domain/vendor.js';
import type { StoreService } from './store-service.js';

const categoryViews = (vendor: Vendor) =>
  vendor.categories.map((slug) => ({ slug, name: SHOP_CATEGORY_NAMES[slug] }));

// The vendor's own view of their store, with everything they can edit.
export async function toStoreView(store: StoreService, vendor: Vendor) {
  const [logoUrl, coverUrl] = await Promise.all([
    store.fileUrl(vendor.logoKey),
    store.fileUrl(vendor.coverKey),
  ]);
  return {
    ownerId: vendor.ownerId,
    name: vendor.name,
    description: vendor.description,
    categories: categoryViews(vendor),
    contact: vendor.contact,
    baseState: vendor.baseState,
    baseArea: vendor.baseArea,
    basePoint: vendor.basePoint,
    pickupHours: vendor.pickupHours,
    delivery: {
      offersPickup: vendor.offersPickup,
      areas: vendor.deliveryAreas,
      sameDayFeeKobo: vendor.sameDayFeeKobo,
      standardFeeKobo: vendor.standardFeeKobo,
    },
    logoUrl,
    coverUrl,
    status: vendor.status,
    publishedAt: vendor.publishedAt,
    verifiedAt: vendor.verifiedAt,
    visibleToCustomers: isPublic(vendor),
    missingForPublish: missingForPublish(vendor),
  };
}

// The store page customers see. The street address and email stay private; customers message the vendor
// in the app and see the area for pickup.
export async function toPublicStore(store: StoreService, vendor: Vendor) {
  const [logoUrl, coverUrl] = await Promise.all([
    store.fileUrl(vendor.logoKey),
    store.fileUrl(vendor.coverKey),
  ]);
  return {
    id: vendor.ownerId,
    name: vendor.name,
    description: vendor.description,
    categories: categoryViews(vendor),
    phone: vendor.contact.phone ? maskPhone(vendor.contact.phone) : null,
    location: { state: vendor.baseState, area: vendor.baseArea },
    pickupHours: vendor.offersPickup ? vendor.pickupHours : [],
    delivery: {
      offersPickup: vendor.offersPickup,
      areas: vendor.deliveryAreas,
      sameDayFeeKobo: vendor.sameDayFeeKobo,
      standardFeeKobo: vendor.standardFeeKobo,
    },
    logoUrl,
    coverUrl,
    verified: true,
    rating: {
      average: vendor.ratingCount > 0 ? Math.round((vendor.ratingSum / vendor.ratingCount) * 10) / 10 : null,
      count: vendor.ratingCount,
    },
    verifiedAt: vendor.verifiedAt,
    memberSince: vendor.createdAt,
  };
}
