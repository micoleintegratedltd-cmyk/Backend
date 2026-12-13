import type { Kobo } from '../../../shared/kernel/index.js';

export const CHARGE_KINDS = ['workmanship', 'transport', 'disposal', 'inspection', 'other'] as const;
export type ChargeKind = (typeof CHARGE_KINDS)[number];

export const QUOTE_REJECT_REASONS = [
  'too_expensive',
  'found_someone_else',
  'timeline_too_long',
  'changed_my_mind',
  'other',
] as const;
export type QuoteRejectReason = (typeof QUOTE_REJECT_REASONS)[number];

export type QuoteKind = 'initial' | 'revised';
export type QuoteStatus = 'sent' | 'changes_requested' | 'accepted' | 'rejected' | 'superseded';

export interface ChargeLine {
  kind: ChargeKind;
  label: string;
  amountKobo: Kobo;
}

// Materials are listed without prices because the customer buys them.
export interface MaterialLine {
  name: string;
  quantity: number;
  unit: string | null;
}

export interface Quote {
  id: string;
  jobId: string;
  version: number;
  kind: QuoteKind;
  status: QuoteStatus;
  charges: ChargeLine[];
  materials: MaterialLine[];
  totalKobo: Kobo;
  transportKobo: Kobo;
  durationDays: number | null;
  warrantyMonths: number | null;
  approach: string | null;
  note: string | null;
  validUntil: string;
  sentAt: Date;
  viewedAt: Date | null;
  respondedAt: Date | null;
  responseNote: string | null;
  rejectReason: QuoteRejectReason | null;
  flaggedLines: string[];
}

export const sumCharges = (charges: ChargeLine[]): Kobo =>
  charges.reduce((total, line) => total + line.amountKobo, 0);

export const transportOf = (charges: ChargeLine[]): Kobo =>
  sumCharges(charges.filter((line) => line.kind === 'transport'));

// Every quote must price the workmanship and the transport fare. Transport can be zero.
export const missingCharges = (charges: ChargeLine[]): ChargeKind[] =>
  (['workmanship', 'transport'] as const).filter((kind) => !charges.some((line) => line.kind === kind));

// A line's key for comparing versions: its kind, plus the label for kinds that can appear more than once.
const lineKey = (line: ChargeLine) =>
  line.kind === 'other' ? `other:${line.label.toLowerCase()}` : line.kind;

export interface ChargeChange {
  key: string;
  label: string;
  beforeKobo: Kobo | null;
  afterKobo: Kobo | null;
}

// What changed in the charges between two versions of a quote, so the customer can see it at a glance.
export function compareCharges(before: ChargeLine[], after: ChargeLine[]): ChargeChange[] {
  const old = new Map(before.map((line) => [lineKey(line), line]));
  const changes: ChargeChange[] = [];
  for (const line of after) {
    const previous = old.get(lineKey(line));
    old.delete(lineKey(line));
    if (previous?.amountKobo !== line.amountKobo) {
      changes.push({
        key: lineKey(line),
        label: line.label,
        beforeKobo: previous?.amountKobo ?? null,
        afterKobo: line.amountKobo,
      });
    }
  }
  for (const [key, line] of old) {
    changes.push({ key, label: line.label, beforeKobo: line.amountKobo, afterKobo: null });
  }
  return changes;
}

// The last day a quote can be accepted, counted in Lagos time.
export const isExpired = (quote: Pick<Quote, 'validUntil'>, now: Date): boolean =>
  new Date(`${quote.validUntil}T23:59:59+01:00`).getTime() < now.getTime();
