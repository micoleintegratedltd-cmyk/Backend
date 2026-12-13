declare module '../../../shared/events/event-bus.js' {
  interface EventMap {
    // Someone reviewed the other side of a job.
    'reviews.posted': {
      reviewId: string;
      jobId: string;
      authorId: string;
      subjectId: string;
      direction: 'customer_to_provider' | 'provider_to_customer';
      overall: number;
    };
    // An artisan's average rating changed after a customer's review.
    'reviews.provider_rated': { providerId: string; rating: number; reviewCount: number };
  }
}

export {};
