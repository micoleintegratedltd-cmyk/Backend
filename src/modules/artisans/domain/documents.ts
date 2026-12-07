import type { IdDocumentType } from './verification.js';

export const DOCUMENT_KINDS = ['id_front', 'id_back', 'certificate'] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

export const MAX_CERTIFICATES = 5;

export interface ArtisanDocument {
  id: string;
  userId: string;
  kind: DocumentKind;
  key: string;
  contentType: string;
  size: number;
  fileName: string | null;
  createdAt: Date;
}

/** The back of the ID is optional for a NIN slip (P3) and a passport, which has none. */
export const needsIdBack = (idType: IdDocumentType | null): boolean =>
  idType !== 'nin_slip' && idType !== 'international_passport';

/** ID front and back are single slots that a new upload replaces; certificates accumulate. */
export const isSingleSlot = (kind: DocumentKind): boolean => kind !== 'certificate';
