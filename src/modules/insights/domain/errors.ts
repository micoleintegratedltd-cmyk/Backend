import { ForbiddenError } from '../../../shared/kernel/index.js';

export const reportsNotOnPlan = () =>
  new ForbiddenError('plan_required', 'Reports and insights come with Business Premium and Business Plus.');
