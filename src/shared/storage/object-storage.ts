export interface PresignedUpload {
  key: string;
  url: string;
  method: 'PUT';
  headers: Record<string, string>;
  expiresAt: Date;
}

export interface StoredObject {
  size: number;
  contentType: string | null;
}

export interface UploadRequest {
  key: string;
  contentType: string;
  contentLength: number;
  expiresInSeconds: number;
}

// Private file storage. Uploads and downloads go straight between the app and the bucket using signed URLs,
// never through our API.
export interface ObjectStorage {
  presignUpload(request: UploadRequest): Promise<PresignedUpload>;
  presignDownload(key: string, expiresInSeconds: number): Promise<string>;
  head(key: string): Promise<StoredObject | null>;
  readStart(key: string, length: number): Promise<Buffer>;
  delete(key: string): Promise<void>;
}
