import { ConflictError, DomainRuleError, ForbiddenError } from '../../../shared/kernel/index.js';
import { FREE_LEADS_PER_MONTH } from './plan.js';

export const notABusiness = () =>
  new ForbiddenError('role_required', 'Premium plans are for sole businesses and agencies.');

export const notVerified = () =>
  new DomainRuleError('not_verified', 'Get your business verified before you choose a premium plan.');

export const alreadyOnPlan = () =>
  new ConflictError('already_on_plan', 'You are already on this plan. It renews at the end of the period.');

export const downgradeAtPeriodEnd = () =>
  new DomainRuleError(
    'downgrade_at_period_end',
    'You can move to a cheaper plan when your current period ends. Cancel now and choose the new plan then.',
  );

export const nothingToCancel = () =>
  new ConflictError('subscription_status', 'You have no paid plan to change.');

export const plusRequired = () =>
  new ConflictError('plan_required', 'An account manager comes with an active Business Plus plan.');

export const notAnAdmin = () =>
  new DomainRuleError('not_an_admin', 'Pick an active AskMico admin as the account manager.');

export const leadLimitReached = () =>
  new DomainRuleError(
    'lead_limit',
    `The Free plan takes up to ${FREE_LEADS_PER_MONTH} leads a month. Upgrade to Business Premium for unlimited leads.`,
  );
