import {
  AppError,
  ConflictError,
  DomainRuleError,
  ForbiddenError,
  ServiceUnavailableError,
  UnauthorizedError,
} from '../../../shared/kernel/index.js';

export const invalidMovement = (amount: number) =>
  new AppError(500, 'ledger_invalid_movement', `A ledger movement of ${amount} kobo is not allowed.`);

export const insufficientFunds = () =>
  new ConflictError('insufficient_funds', 'There is not enough money in this account for that.');

export const paymentNotYours = () => new ForbiddenError('payment_not_yours', 'This payment is not yours.');

export const paymentClosed = () =>
  new ConflictError('payment_closed', 'This payment is already paid or no longer needed.');

export const phoneRequired = () =>
  new ForbiddenError('phone_required', 'Verify your phone number before you pay. It takes about a minute.');

export const gatewayOff = () =>
  new ServiceUnavailableError(
    'payments_unavailable',
    'Online payments are not available right now. Try again later.',
  );

export const bankLookupFailed = () =>
  new DomainRuleError(
    'bank_account_not_found',
    'We could not find that account. Check the bank and number.',
    [{ path: 'accountNumber', message: 'No account found at this bank.' }],
  );

export const unknownBank = () =>
  new DomainRuleError('bank_unknown', 'Pick a bank from the list.', [
    { path: 'bankCode', message: 'Unknown bank.' },
  ]);

export const invalidWebhookSignature = () =>
  new UnauthorizedError('invalid_signature', 'The webhook signature did not match.');

export const payoutNotRetryable = () =>
  new ConflictError('payout_not_retryable', 'Only failed payouts can be sent again.');
