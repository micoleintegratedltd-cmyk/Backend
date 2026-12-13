import { DomainRuleError, newId, type Clock } from '../kernel/index.js';
import type { ObjectStorage, PresignedUpload } from './object-storage.js';

export type UploadContentType =
  | 'image/jpeg'
  | 'image/png'
  | 'image/webp'
  | 'application/pdf'
  | 'video/mp4'
  | 'audio/mp4'
  | 'audio/mpeg'
  | 'audio/webm'
  | 'audio/ogg';

// What can be uploaded for one purpose, like a customer's profile photo.
export interface UploadKind {
  prefix: string;
  maxBytes: number;
  contentTypes: readonly UploadContentType[];
}

export interface ConfirmedUpload {
  key: string;
  contentType: UploadContentType;
  size: number;
}

const EXTENSIONS: Record<UploadContentType, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
  'video/mp4': 'mp4',
  'audio/mp4': 'm4a',
  'audio/mpeg': 'mp3',
  'audio/webm': 'webm',
  'audio/ogg': 'ogg',
};

// MP4 and M4A files carry "ftyp" at byte 4.
const isIsoMedia = (h: Buffer) => h.subarray(4, 8).toString('latin1') === 'ftyp';

const SIGNATURES: Record<UploadContentType, (head: Buffer) => boolean> = {
  'image/jpeg': (h) => h.length >= 3 && h[0] === 0xff && h[1] === 0xd8 && h[2] === 0xff,
  'image/png': (h) => h.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  'image/webp': (h) =>
    h.subarray(0, 4).toString('latin1') === 'RIFF' && h.subarray(8, 12).toString('latin1') === 'WEBP',
  'application/pdf': (h) => h.subarray(0, 5).toString('latin1') === '%PDF-',
  'video/mp4': isIsoMedia,
  'audio/mp4': isIsoMedia,
  'audio/mpeg': (h) =>
    h.subarray(0, 3).toString('latin1') === 'ID3' ||
    (h.length >= 2 && h[0] === 0xff && (h[1]! & 0xe0) === 0xe0),
  'audio/webm': (h) => h.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3])),
  'audio/ogg': (h) => h.subarray(0, 4).toString('latin1') === 'OggS',
};

const UPLOAD_TTL_SECONDS = 10 * 60;
const DOWNLOAD_TTL_SECONDS = 60 * 60;

const invalidUpload = (message: string) => new DomainRuleError('upload_invalid', message);

// Hands out signed upload URLs tied to one owner, and checks the stored file before it's attached to
// anything.
export class Uploads {
  constructor(
    private readonly storage: ObjectStorage,
    private readonly clock: Clock,
  ) {}

  async begin(
    kind: UploadKind,
    ownerId: string,
    file: { contentType: string; size: number },
  ): Promise<PresignedUpload> {
    const contentType = this.allowedType(kind, file.contentType);
    if (!Number.isInteger(file.size) || file.size <= 0 || file.size > kind.maxBytes) {
      throw invalidUpload(`Files must be smaller than ${Math.floor(kind.maxBytes / 1024 / 1024)} MB.`);
    }
    const key = `${kind.prefix}/${ownerId}/${newId()}.${EXTENSIONS[contentType]}`;
    const upload = await this.storage.presignUpload({
      key,
      contentType,
      contentLength: file.size,
      expiresInSeconds: UPLOAD_TTL_SECONDS,
    });
    return { ...upload, expiresAt: new Date(this.clock.now().getTime() + UPLOAD_TTL_SECONDS * 1000) };
  }

  // Makes sure the file belongs to this owner and its actual bytes match an allowed type and size.
  async confirm(kind: UploadKind, ownerId: string, key: string): Promise<ConfirmedUpload> {
    if (!key.startsWith(`${kind.prefix}/${ownerId}/`) || key.includes('..')) {
      throw invalidUpload('This upload does not belong to you.');
    }
    const stored = await this.storage.head(key);
    if (!stored) throw new DomainRuleError('upload_not_found', 'We could not find that upload. Try again.');
    const contentType = this.allowedType(kind, stored.contentType ?? '');
    if (stored.size <= 0 || stored.size > kind.maxBytes)
      throw invalidUpload('The uploaded file is too large.');
    if (!SIGNATURES[contentType](await this.storage.readStart(key, 16))) {
      await this.storage.delete(key);
      throw invalidUpload('The uploaded file is not a valid image, document or media file.');
    }
    return { key, contentType, size: stored.size };
  }

  downloadUrl(key: string): Promise<string> {
    return this.storage.presignDownload(key, DOWNLOAD_TTL_SECONDS);
  }

  // Deletes a file that was replaced. If that fails, the bucket's cleanup rules remove it later.
  async discard(key: string | null | undefined): Promise<void> {
    if (!key) return;
    await this.storage.delete(key).catch(() => undefined);
  }

  private allowedType(kind: UploadKind, contentType: string): UploadContentType {
    const type = contentType.split(';')[0]!.trim().toLowerCase() as UploadContentType;
    if (!kind.contentTypes.includes(type)) {
      throw invalidUpload(
        `Upload a ${kind.contentTypes.map((t) => EXTENSIONS[t].toUpperCase()).join(', ')} file.`,
      );
    }
    return type;
  }
}
