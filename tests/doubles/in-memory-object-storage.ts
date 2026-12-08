import type {
  ObjectStorage,
  PresignedUpload,
  StoredObject,
  UploadRequest,
} from '../../src/shared/storage/index.js';

export const JPEG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(2048, 1)]);
export const PNG = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.alloc(2048, 1),
]);
export const PDF = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(2048, 1)]);

// A fake bucket. Tests "upload" by calling put() with the key from a signed upload request.
export class InMemoryObjectStorage implements ObjectStorage {
  readonly objects = new Map<string, { body: Buffer; contentType: string }>();
  readonly deleted: string[] = [];

  presignUpload(request: UploadRequest): Promise<PresignedUpload> {
    return Promise.resolve({
      key: request.key,
      url: `https://uploads.test/${request.key}?signed=1`,
      method: 'PUT',
      headers: { 'Content-Type': request.contentType, 'Content-Length': String(request.contentLength) },
      expiresAt: new Date(Date.now() + request.expiresInSeconds * 1000),
    });
  }

  presignDownload(key: string): Promise<string> {
    return Promise.resolve(`https://downloads.test/${key}?signed=1`);
  }

  head(key: string): Promise<StoredObject | null> {
    const object = this.objects.get(key);
    return Promise.resolve(object ? { size: object.body.length, contentType: object.contentType } : null);
  }

  readStart(key: string, length: number): Promise<Buffer> {
    return Promise.resolve(this.objects.get(key)?.body.subarray(0, length) ?? Buffer.alloc(0));
  }

  delete(key: string): Promise<void> {
    this.objects.delete(key);
    this.deleted.push(key);
    return Promise.resolve();
  }

  put(key: string, body: Buffer, contentType: string): void {
    this.objects.set(key, { body, contentType });
  }

  clear(): void {
    this.objects.clear();
    this.deleted.length = 0;
  }
}
