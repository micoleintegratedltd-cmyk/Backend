import { maskName, shortRef, type Clock } from '../../../shared/kernel/index.js';
import type { Uploads } from '../../../shared/storage/index.js';
import type { CatalogApi } from '../../catalog/index.js';
import type { DiscoveryApi } from '../../discovery/index.js';
import type { IdentityApi } from '../../identity/index.js';
import { isUrgent, type Attachment, type Project, type ProjectRequest } from '../domain/project.js';
import type { ProjectRepository, RequestRepository } from '../domain/repositories.js';

export interface ViewDeps {
  projects: ProjectRepository;
  requests: RequestRepository;
  uploads: Uploads;
  catalog: CatalogApi;
  discovery: DiscoveryApi;
  identity: IdentityApi;
  clock: Clock;
}

// What the customer sees about a request: who it went to and whether they are interested. Why someone
// declined is never shown.
const CUSTOMER_REQUEST_STATUS = {
  pending: 'waiting',
  accepted: 'accepted',
  declined: 'unavailable',
  withdrawn: 'withdrawn',
} as const;

async function names(catalog: CatalogApi, project: Project) {
  const [category, services] = await Promise.all([
    catalog.getCategory(project.categoryId),
    project.serviceId ? catalog.getServices([project.serviceId]) : Promise.resolve([]),
  ]);
  return {
    category: category ? { id: category.id, name: category.name, slug: category.slug } : null,
    service: services[0] ? { id: services[0].id, name: services[0].name } : null,
  };
}

const attachmentViews = (uploads: Uploads, attachments: Attachment[]) =>
  Promise.all(
    attachments.map(async (file) => ({
      id: file.id,
      kind: file.kind,
      contentType: file.contentType,
      size: file.size,
      durationSeconds: file.durationSeconds,
      url: await uploads.downloadUrl(file.key),
    })),
  );

const projectBasics = (project: Project) => ({
  id: project.id,
  reference: shortRef('PJ', project.id),
  kind: project.kind,
  status: project.status,
  title: project.title,
  description: project.description,
  siteAccess: project.siteAccess,
  preferredDate: project.preferredDate,
  timeSlot: project.timeSlot,
  budget: project.budget,
  createdAt: project.createdAt,
});

export async function toProjectSummary(deps: ViewDeps, project: Project, counts?: Record<string, number>) {
  return {
    ...projectBasics(project),
    ...(await names(deps.catalog, project)),
    location: { state: project.state, area: project.area },
    providers: counts
      ? {
          sent: (counts['pending'] ?? 0) + (counts['accepted'] ?? 0) + (counts['declined'] ?? 0),
          accepted: counts['accepted'] ?? 0,
        }
      : undefined,
  };
}

// The customer's full view of their own project, with the exact address and every artisan it went to.
export async function toProjectView(deps: ViewDeps, project: Project) {
  const [address, attachments, requests, labels] = await Promise.all([
    deps.projects.address(project.id),
    deps.projects.attachments(project.id),
    deps.requests.listForProject(project.id),
    names(deps.catalog, project),
  ]);
  const shown = requests.filter((request) => request.status !== 'withdrawn');
  const cards = new Map(
    (
      await deps.discovery.cards(
        shown.map((request) => request.providerId),
        project.approxPoint,
      )
    ).map((card) => [card.id, card]),
  );
  return {
    ...projectBasics(project),
    ...labels,
    address,
    attachments: await attachmentViews(deps.uploads, attachments),
    matchRounds: project.matchRounds,
    canFindMore: project.kind === 'posted' && project.status === 'open',
    requests: shown.map((request) => ({
      id: request.id,
      status: CUSTOMER_REQUEST_STATUS[request.status],
      round: request.round,
      respondedAt: request.status === 'accepted' ? request.respondedAt : null,
      provider: cards.get(request.providerId) ?? { id: request.providerId, name: null },
    })),
  };
}

// One row in the artisan's request list. The customer's surname and street stay hidden until they hire.
export async function toRequestCard(
  deps: ViewDeps,
  request: ProjectRequest,
  project: Project,
  files?: { photos: number; total: number },
) {
  const customer = await deps.identity.getUser(project.customerId);
  return {
    id: request.id,
    reference: shortRef('RQ', request.id),
    status: request.status,
    title: project.title,
    description: project.description,
    ...(await names(deps.catalog, project)),
    customer: { name: customer ? maskName(customer.fullName) : null, state: project.state },
    area: project.area,
    distanceKm: request.distanceKm,
    preferredDate: project.preferredDate,
    timeSlot: project.timeSlot,
    budget: project.budget,
    urgent: isUrgent(project, deps.clock.now()),
    photos: files?.photos ?? 0,
    attachments: files?.total ?? 0,
    viewed: request.viewedAt !== null,
    createdAt: request.createdAt,
  };
}

// The artisan's full view of one request.
export async function toRequestView(deps: ViewDeps, request: ProjectRequest, project: Project) {
  const [card, attachments, customer, posted] = await Promise.all([
    toRequestCard(deps, request, project),
    deps.projects.attachments(project.id),
    deps.identity.getUser(project.customerId),
    deps.projects.countForCustomer(project.customerId),
  ]);
  return {
    ...card,
    siteAccess: project.siteAccess,
    materials: 'client_buys' as const,
    attachments: await attachmentViews(deps.uploads, attachments),
    customer: {
      ...card.customer,
      memberSince: customer?.createdAt ?? null,
      projectsPosted: posted,
    },
    location: {
      state: project.state,
      area: project.area,
      approxPoint: project.approxPoint,
      distanceKm: request.distanceKm,
      exactAddressShared: false,
    },
  };
}
