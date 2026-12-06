/** A Buffer backed by a plain ArrayBuffer, which is what Prisma's Bytes columns accept. */
export type Bytes = Buffer<ArrayBuffer>;

/** Copies any byte view into a Bytes value. */
export const toBytes = (data: Uint8Array): Bytes => Buffer.from(Uint8Array.prototype.slice.call(data).buffer);

/** Bytes as Prisma returns them from a Bytes column. */
export type StoredBytes = Uint8Array<ArrayBuffer>;
