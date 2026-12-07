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

/** Private object storage; uploads and downloads go directly between the client and the bucket via signed URLs. */
export interface ObjectStorage {
  presignUpload(request: UploadRequest): Promise<PresignedUpload>;
  presignDownload(key: string, expiresInSeconds: number): Promise<string>;
  head(key: string): Promise<StoredObject | null>;
  readStart(key: string, length: number): Promise<Buffer>;
  delete(key: string): Promise<void>;
}
