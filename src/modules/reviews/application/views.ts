import { maskName } from '../../../shared/kernel/index.js';
import type { Uploads } from '../../../shared/storage/index.js';
import type { IdentityApi } from '../../identity/index.js';
import type { Review } from '../domain/review.js';

// A review as people see it. The author's surname is shortened.
export async function toReviewView(uploads: Uploads, identity: IdentityApi, review: Review) {
  const [author, photos, voiceNote] = await Promise.all([
    identity.getUser(review.authorId),
    Promise.all(review.photoKeys.map((key) => uploads.downloadUrl(key))),
    review.voiceNoteKey ? uploads.downloadUrl(review.voiceNoteKey) : Promise.resolve(null),
  ]);
  return {
    id: review.id,
    jobId: review.jobId,
    direction: review.direction,
    author: { id: review.authorId, name: author ? maskName(author.fullName) : null },
    overall: review.overall,
    aspects: review.aspects,
    tags: review.tags,
    text: review.text,
    photos,
    voiceNote: voiceNote ? { url: voiceNote, seconds: review.voiceNoteSeconds } : null,
    createdAt: review.createdAt,
  };
}
