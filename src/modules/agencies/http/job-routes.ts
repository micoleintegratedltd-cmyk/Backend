import { Router } from 'express';
import { currentAuth } from '../../../shared/http/auth.js';
import type { Uploads } from '../../../shared/storage/index.js';
import type { AuthGuards } from '../../identity/index.js';
import type { WorkSubmission } from '../domain/assignments.js';
import type { AgenciesServices } from '../application/services.js';
import { toAssignmentView, toStaffView, toSubmissionView } from '../application/views.js';
import * as schema from './schemas.js';

const submissionView = async (uploads: Uploads, submission: WorkSubmission) =>
  toSubmissionView(
    submission,
    await Promise.all(submission.photoKeys.map((key) => uploads.downloadUrl(key))),
  );

// /agency/jobs: the owner's and admins' side of staffing a job and reviewing the work.
export function agencyJobRoutes(services: AgenciesServices, guards: AuthGuards, uploads: Uploads): Router {
  const router = Router();
  const { access, assigning, reviews, staffRepo } = services;
  router.use(guards.authenticate, guards.requireRole('agency', 'agency_staff'));

  const member = (agencyId: string, staffId: string) => staffRepo.find(agencyId, staffId);

  router.get('/:jobId', async (req, res) => {
    const me = await access.require(currentAuth(req).userId, 'assign_jobs', 'review_work');
    const { jobId } = schema.jobParam.parse(req.params);
    const { job, team, work, problems } = await reviews.overview(me, jobId);
    res.json({
      data: {
        job,
        team: await Promise.all(
          team.map(async (a) => toAssignmentView(a, await member(me.agencyId, a.staffId))),
        ),
        work: await Promise.all(work.map((submission) => submissionView(uploads, submission))),
        problems: problems.map((p) => ({
          id: p.id,
          staffId: p.staffId,
          body: p.body,
          createdAt: p.createdAt,
        })),
      },
    });
  });

  router.get('/:jobId/suitable-staff', async (req, res) => {
    const me = await access.require(currentAuth(req).userId, 'assign_jobs');
    const { jobId } = schema.jobParam.parse(req.params);
    const { rows } = await assigning.suitable(me, jobId);
    res.json({
      data: rows.map((row) => ({
        ...toStaffView(row.member, row.role),
        suitable: row.reason === null,
        reason: row.reason,
        liveJobs: row.liveJobs,
      })),
    });
  });

  router.post('/:jobId/team', async (req, res) => {
    const me = await access.require(currentAuth(req).userId, 'assign_jobs');
    const { jobId } = schema.jobParam.parse(req.params);
    const { team } = schema.teamSchema.parse(req.body);
    const created = await assigning.assign(me, jobId, team);
    res.status(201).json({
      data: await Promise.all(
        created.map(async (a) => toAssignmentView(a, await member(me.agencyId, a.staffId))),
      ),
    });
  });

  // Takes someone off and puts someone else on in their place, keeping the lead if they had it.
  router.post('/:jobId/team/:assignmentId/replace', async (req, res) => {
    const me = await access.require(currentAuth(req).userId, 'assign_jobs');
    const { jobId, assignmentId } = schema.assignmentParams.parse(req.params);
    const { staffId } = schema.replaceSchema.parse(req.body);
    const created = await assigning.replace(me, jobId, assignmentId, staffId);
    res.status(201).json({ data: toAssignmentView(created, await member(me.agencyId, staffId)) });
  });

  router.post('/:jobId/team/:assignmentId/release', async (req, res) => {
    const me = await access.require(currentAuth(req).userId, 'assign_jobs');
    const { jobId, assignmentId } = schema.assignmentParams.parse(req.params);
    const released = await assigning.release(me, jobId, assignmentId);
    res.json({ data: toAssignmentView(released, await member(me.agencyId, released.staffId)) });
  });

  router.post('/:jobId/work/approve', async (req, res) => {
    const me = await access.require(currentAuth(req).userId, 'review_work');
    const { jobId } = schema.jobParam.parse(req.params);
    const { note } = schema.reviewNoteSchema.parse(req.body);
    res.json({ data: await submissionView(uploads, await reviews.approve(me, jobId, note)) });
  });

  router.post('/:jobId/work/return', async (req, res) => {
    const me = await access.require(currentAuth(req).userId, 'review_work');
    const { jobId } = schema.jobParam.parse(req.params);
    const { note } = schema.returnSchema.parse(req.body);
    res.json({ data: await submissionView(uploads, await reviews.sendBack(me, jobId, note)) });
  });

  return router;
}

// /agency/me/jobs: the staff app. People see only the jobs they are on, and never money or phone numbers.
export function staffJobRoutes(services: AgenciesServices, guards: AuthGuards, uploads: Uploads): Router {
  const router = Router();
  const { assigning, work } = services;
  router.use(guards.authenticate, guards.requireRole('agency_staff'));

  router.get('/', async (req, res) => {
    const list = await work.myJobs(currentAuth(req).userId);
    res.json({
      data: list.map(({ assignment, job }) => ({
        assignment: toAssignmentView(assignment, null),
        job: job
          ? { id: job.id, title: job.title, status: job.status, visitStartsAt: job.visitStartsAt }
          : null,
      })),
    });
  });

  router.get('/:jobId', async (req, res) => {
    const { jobId } = schema.jobParam.parse(req.params);
    const view = await work.view(currentAuth(req).userId, jobId);
    res.json({
      data: {
        assignment: toAssignmentView(view.assignment, null),
        job: view.job,
        work: await Promise.all(view.work.map((submission) => submissionView(uploads, submission))),
      },
    });
  });

  router.post('/:jobId/acknowledge', async (req, res) => {
    const { jobId } = schema.jobParam.parse(req.params);
    res.json({ data: toAssignmentView(await assigning.acknowledge(currentAuth(req).userId, jobId), null) });
  });

  router.post('/:jobId/decline', async (req, res) => {
    const { jobId } = schema.jobParam.parse(req.params);
    const { reason } = schema.declineSchema.parse(req.body);
    res.json({
      data: toAssignmentView(await assigning.decline(currentAuth(req).userId, jobId, reason), null),
    });
  });

  router.post('/:jobId/files/upload', async (req, res) => {
    const { jobId } = schema.jobParam.parse(req.params);
    const file = schema.uploadSchema.parse(req.body);
    res.status(201).json({ data: await work.beginUpload(currentAuth(req).userId, jobId, file) });
  });

  router.post('/:jobId/check-in', async (req, res) => {
    const { jobId } = schema.jobParam.parse(req.params);
    await work.checkIn(currentAuth(req).userId, jobId);
    res.json({ data: (await work.view(currentAuth(req).userId, jobId)).job });
  });

  router.put('/:jobId/tasks', async (req, res) => {
    const { jobId } = schema.jobParam.parse(req.params);
    const { tasks } = schema.tasksSchema.parse(req.body);
    await work.setTasks(currentAuth(req).userId, jobId, tasks);
    res.json({ data: (await work.view(currentAuth(req).userId, jobId)).job });
  });

  router.post('/:jobId/start', async (req, res) => {
    const { jobId } = schema.jobParam.parse(req.params);
    await work.start(currentAuth(req).userId, jobId);
    res.json({ data: (await work.view(currentAuth(req).userId, jobId)).job });
  });

  router.patch('/:jobId/tasks/:taskId', async (req, res) => {
    const { jobId, taskId } = schema.taskParams.parse(req.params);
    await work.tick(currentAuth(req).userId, jobId, taskId, schema.tickSchema.parse(req.body));
    res.json({ data: (await work.view(currentAuth(req).userId, jobId)).job });
  });

  router.post('/:jobId/updates', async (req, res) => {
    const { jobId } = schema.jobParam.parse(req.params);
    await work.postUpdate(currentAuth(req).userId, jobId, schema.progressSchema.parse(req.body));
    res.status(201).json({ data: (await work.view(currentAuth(req).userId, jobId)).job });
  });

  router.post('/:jobId/problems', async (req, res) => {
    const { jobId } = schema.jobParam.parse(req.params);
    const { body } = schema.problemSchema.parse(req.body);
    await work.reportProblem(currentAuth(req).userId, jobId, body);
    res.status(201).json({ data: { reported: true } });
  });

  // Sends the finished work to the agency for review.
  router.post('/:jobId/complete', async (req, res) => {
    const { jobId } = schema.jobParam.parse(req.params);
    const submission = await work.submit(
      currentAuth(req).userId,
      jobId,
      schema.submitWorkSchema.parse(req.body),
    );
    res.status(201).json({ data: { id: submission.id, status: submission.status } });
  });

  return router;
}
