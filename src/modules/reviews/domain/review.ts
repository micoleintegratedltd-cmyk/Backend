export const PROVIDER_TAGS = [
  'on_time',
  'professional',
  'quality_work',
  'clean_and_tidy',
  'fair_price',
  'good_communication',
  'would_hire_again',
] as const;
export type ProviderTag = (typeof PROVIDER_TAGS)[number];

export const CUSTOMER_TAGS = [
  'clear_instructions',
  'respectful',
  'easy_site_access',
  'quick_responses',
  'would_work_again',
] as const;
export type CustomerTag = (typeof CUSTOMER_TAGS)[number];

export type ReviewDirection = 'customer_to_provider' | 'provider_to_customer';

// Reviews can be left for this many days after the job is completed.
export const REVIEW_WINDOW_DAYS = 30;

export interface Aspects {
  quality: number;
  punctuality: number;
  communication: number;
  value: number;
}

export interface Review {
  id: string;
  jobId: string;
  authorId: string;
  subjectId: string;
  direction: ReviewDirection;
  overall: number;
  aspects: Aspects | null;
  tags: string[];
  text: string | null;
  photoKeys: string[];
  voiceNoteKey: string | null;
  voiceNoteSeconds: number | null;
  createdAt: Date;
}

export interface RatingSummary {
  rating: number;
  reviewCount: number;
  aspects: Aspects | null;
  tags: { tag: string; count: number }[];
}
