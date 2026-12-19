import { firstName, shortRef } from '../../../shared/kernel/index.js';
import { showsExactAddress, type Job } from '../domain/job.js';
import { progressPercent } from '../domain/work.js';
import type { JobsContext } from './context.js';

// The job as agency staff see it on site: where to go, when, the tasks and updates. No customer phone
// number, no money and no quotes.
export async function toWorkView(ctx: JobsContext, job: Job) {
  const [project, customer, category, tasks, updates] = await Promise.all([
    ctx.projects.get(job.projectId),
    ctx.identity.getUser(job.customerId),
    ctx.catalog.getCategory(job.categoryId),
    ctx.work.tasks(job.id),
    ctx.work.updates(job.id),
  ]);
  const exact = showsExactAddress(job.status);
  return {
    id: job.id,
    reference: shortRef('JB', job.id),
    title: job.title,
    status: job.status,
    category: category ? { id: category.id, name: category.name } : null,
    customer: { firstName: customer ? firstName(customer.fullName) : null },
    place: project
      ? {
          area: project.area,
          state: project.state,
          siteAccess: project.siteAccess,
          address: exact ? await ctx.projects.exactAddress(job.projectId) : null,
        }
      : null,
    visit: { startsAt: job.visitStartsAt, endsAt: job.visitEndsAt, checkedInAt: job.visitCheckedInAt },
    tasks: tasks.map((task) => ({
      id: task.id,
      title: task.title,
      estimateMinutes: task.estimateMinutes,
      done: task.doneAt !== null,
      note: task.note,
    })),
    progress: {
      done: tasks.filter((task) => task.doneAt).length,
      total: tasks.length,
      percent: progressPercent(tasks),
    },
    updates: updates.map((update) => ({ id: update.id, note: update.note, createdAt: update.createdAt })),
    team: job.team,
  };
}
