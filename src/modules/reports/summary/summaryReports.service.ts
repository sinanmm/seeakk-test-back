import prisma from '../../../config/prisma';
import { Prisma } from '@prisma/client';
import moment from 'moment-timezone';
import { getWorkspaceTimeZone } from '../../../services/User/followupService';
import { formatTimeInTimezone, resolveWorkspaceTimezone } from '../../../utils/timezoneContext';
import { getAssignedSubordinateUserIds } from '../../../services/User/adminUserService';

const db = prisma as any;

export const MAX_ATTENDANCE_EXPORT_RECORDS = 50000;
export const DEFAULT_ATTENDANCE_EXPORT_BATCH_SIZE = 500;

export interface SummaryActor {
  id: string;
  roleId?: string | null;
  role?: { name?: string | null } | string | null;
  permissions?: string[];
  officeId?: string | null;
}

export interface SummaryFilterDto {
  workspaceId: string;
  startDate?: string;
  endDate?: string;
  userId?: string | string[];
  role?: string;
  leadSource?: string;
  leadStage?: string;
  branchId?: string;
  officeId?: string;
  departmentId?: string;
  supervisorId?: string;
  page?: number;
  limit?: number;
}

const normalizeSingleUserToken = (val: unknown): string | null => {
  const s = String(val ?? '').trim();
  if (!s) return null;
  const lower = s.toLowerCase();
  if (lower === 'all' || lower === 'all_users' || lower === 'undefined' || lower === 'null') {
    return null;
  }
  return s;
};

const getUserFilter = (userId?: string | string[]) => {
  const ids = getUserFilterIds(userId);
  if (!ids || ids.length === 0) return undefined;
  return ids.length === 1 ? ids[0] : { in: ids };
};

const getUserFilterIds = (userId?: string | string[]): string[] | undefined => {
  if (!userId) return undefined;
  const rawList = Array.isArray(userId) ? userId : String(userId).split(',');
  const cleaned = Array.from(
    new Set(rawList.map(normalizeSingleUserToken).filter((v): v is string => Boolean(v))),
  );
  return cleaned.length > 0 ? cleaned : undefined;
};

const getEffectiveUserFilter = async (filters: SummaryFilterDto) => {
  const officeId = filters.officeId || filters.branchId;
  const explicitUserIds = getUserFilterIds(filters.userId);
  if (!officeId) return getUserFilter(filters.userId);

  const officeUsers = await db.user.findMany({
    where: {
      workspaceId: filters.workspaceId,
      officeId,
      deletedAt: null,
    },
    select: { id: true },
  });
  const officeUserIds = officeUsers.map((user: { id: string }) => user.id);
  const scopedIds = explicitUserIds
    ? explicitUserIds.filter((id) => officeUserIds.includes(id))
    : officeUserIds;

  return { in: scopedIds };
};

export interface WorkspaceDateBounds {
  gte?: Date;
  lt?: Date;
  startStr?: string;
  endStr?: string;
  timeZone: string;
}

const normalizeDateOnlyString = (dateInput?: string, timeZone = 'Asia/Kolkata'): string | undefined => {
  if (!dateInput) return undefined;
  const trimmed = String(dateInput).trim();
  if (!trimmed) return undefined;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    const strict = moment.tz(trimmed, 'YYYY-MM-DD', true, timeZone);
    return strict.isValid() ? trimmed : undefined;
  }
  const m = moment.tz(trimmed, timeZone);
  return m.isValid() ? m.format('YYYY-MM-DD') : undefined;
};

export const getWorkspaceDateBounds = async (
  workspaceId: string,
  startDate?: string,
  endDate?: string,
): Promise<WorkspaceDateBounds> => {
  const timeZone = await resolveWorkspaceTimezone(workspaceId);
  const startStr = normalizeDateOnlyString(startDate, timeZone);
  const endStr = normalizeDateOnlyString(endDate, timeZone);

  const bounds: WorkspaceDateBounds = {
    startStr,
    endStr,
    timeZone,
  };

  if (startStr) {
    const startMoment = moment.tz(startStr, 'YYYY-MM-DD', true, timeZone);
    if (startMoment.isValid()) {
      bounds.gte = startMoment.startOf('day').toDate();
    }
  }
  if (endStr) {
    const endMoment = moment.tz(endStr, 'YYYY-MM-DD', true, timeZone);
    if (endMoment.isValid()) {
      bounds.lt = endMoment.add(1, 'day').startOf('day').toDate();
    }
  }

  return bounds;
};

const getDateFilter = async (workspaceId: string, startDate?: string, endDate?: string) => {
  if (startDate || endDate) {
    const bounds = await getWorkspaceDateBounds(workspaceId, startDate, endDate);
    const filter: any = {};
    if (bounds.gte) filter.gte = bounds.gte;
    if (bounds.lt) filter.lt = bounds.lt;
    if (filter.gte || filter.lt) {
      return filter;
    }
  }
  return undefined;
};

const parseCalendarDateForDb = (dateInput?: string, timeZone = 'Asia/Kolkata'): Date | undefined => {
  if (!dateInput) return undefined;
  let dateStr: string;
  if (/^\d{4}-\d{2}-\d{2}$/.test(dateInput)) {
    dateStr = dateInput;
  } else {
    const m = moment.tz(dateInput, timeZone);
    dateStr = m.isValid() ? m.format('YYYY-MM-DD') : dateInput.slice(0, 10);
  }
  return new Date(`${dateStr}T00:00:00.000Z`);
};

const normalizeActorRoleKey = (actor?: SummaryActor): string => {
  if (!actor?.role) return '';
  const raw = typeof actor.role === 'string' ? actor.role : actor.role.name || '';
  return raw.toLowerCase().trim().replace(/[\s_-]+/g, '');
};

const resolveActorPermissionsSet = async (actor: SummaryActor): Promise<Set<string>> => {
  if (Array.isArray(actor.permissions) && actor.permissions.length > 0) {
    return new Set(actor.permissions);
  }
  if (!actor.roleId) return new Set();
  const rolePermissions = await db.rolePermission.findMany({
    where: { roleId: actor.roleId },
    include: { permission: { select: { key: true } } },
  });
  return new Set(rolePermissions.map((rp: any) => rp.permission.key));
};

/**
 * Resolves the permitted workspace user IDs an actor can access in Attendance Reports.
 * Preserves existing workspace isolation and full report access for admins/managers while
 * strictly enforcing supervisor, own-office, and self-only boundaries for restricted roles.
 */
export const resolveAttendanceReportUserScope = async (
  workspaceId: string,
  actor?: SummaryActor,
): Promise<string[] | 'ALL'> => {
  if (!actor?.id) return 'ALL';

  const roleKey = normalizeActorRoleKey(actor);
  if (roleKey === 'superadmin' || roleKey === 'admin') {
    return 'ALL';
  }

  const ownedWorkspace = await db.workspace.findFirst({
    where: { id: workspaceId, ownerId: actor.id },
    select: { id: true },
  });
  if (ownedWorkspace) {
    return 'ALL';
  }

  const permissions = await resolveActorPermissionsSet(actor);

  const hasAllPermission =
    permissions.has('*') ||
    permissions.has('SYSTEM_CONFIG') ||
    permissions.has('view_all_attendance') ||
    permissions.has('view_all_attendance_calendar') ||
    permissions.has('manage_attendance') ||
    permissions.has('ATTENDANCE_APPROVE') ||
    permissions.has('USERS_VIEW') ||
    permissions.has('LEADS_VIEW_ALL') ||
    permissions.has('DASHBOARD_VIEW_ALL') ||
    permissions.has('DASHBOARD_VIEW_ALL_OFFICES');

  if (hasAllPermission) {
    return 'ALL';
  }

  const hasAssignedScope =
    permissions.has('ASSIGNED_USERS_VIEW') ||
    permissions.has('view_assigned_attendance_calendar') ||
    permissions.has('approve_attendance') ||
    permissions.has('LEADS_VIEW_TEAM') ||
    permissions.has('DASHBOARD_VIEW_ASSIGNED') ||
    permissions.has('DASHBOARD_VIEW_ASSIGNED_OFFICES');

  const hasOwnOfficeScope = permissions.has('DASHBOARD_VIEW_OWN_OFFICE');
  const hasOwnScope =
    permissions.has('DASHBOARD_VIEW_OWN') ||
    permissions.has('LEADS_VIEW_OWN') ||
    permissions.has('view_own_attendance') ||
    permissions.has('view_attendance') ||
    permissions.has('view_own_attendance_calendar');

  if (hasAssignedScope) {
    const allowedIds = new Set<string>([actor.id]);
    const subordinates = await getAssignedSubordinateUserIds(workspaceId, actor.id);
    subordinates.forEach((id) => allowedIds.add(id));

    if (hasOwnOfficeScope && actor.officeId) {
      const officeUsers = await db.user.findMany({
        where: { workspaceId, officeId: actor.officeId, deletedAt: null },
        select: { id: true },
      });
      officeUsers.forEach((u: { id: string }) => allowedIds.add(u.id));
    }

    return Array.from(allowedIds);
  }

  if (hasOwnOfficeScope && actor.officeId) {
    const officeUsers = await db.user.findMany({
      where: { workspaceId, officeId: actor.officeId, deletedAt: null },
      select: { id: true },
    });
    const allowedIds = new Set<string>([actor.id]);
    officeUsers.forEach((u: { id: string }) => allowedIds.add(u.id));
    return Array.from(allowedIds);
  }

  if (hasOwnScope) {
    return [actor.id];
  }

  return 'ALL';
};

const intersectIdLists = (a: string[] | null, b: string[]): string[] => {
  if (a === null) return b;
  const setB = new Set(b);
  return a.filter((id) => setB.has(id));
};

export const resolveAttendanceEffectiveUserFilter = async (
  filters: SummaryFilterDto,
  actor?: SummaryActor,
) => {
  let candidateIds: string[] | null = null;

  const rbacScope = await resolveAttendanceReportUserScope(filters.workspaceId, actor);
  if (rbacScope !== 'ALL') {
    candidateIds = intersectIdLists(candidateIds, rbacScope);
  }

  const explicitUserIds = getUserFilterIds(filters.userId);
  if (explicitUserIds && explicitUserIds.length > 0) {
    candidateIds = intersectIdLists(candidateIds, explicitUserIds);
  }

  const officeId = filters.officeId || filters.branchId;
  const departmentId = filters.departmentId;
  const role = filters.role;
  const supervisorId = filters.supervisorId;

  if (officeId || departmentId || role || supervisorId) {
    const userWhere: any = {
      workspaceId: filters.workspaceId,
      deletedAt: null,
    };
    if (officeId) userWhere.officeId = officeId;
    if (departmentId) userWhere.departmentId = departmentId;
    if (supervisorId) userWhere.supervisorId = supervisorId;
    if (role) {
      userWhere.OR = [
        { roleId: role },
        { role: { name: { equals: role, mode: 'insensitive' } } },
      ];
    }

    const matchingUsers = await db.user.findMany({
      where: userWhere,
      select: { id: true },
    });
    const matchingIds = matchingUsers.map((user: { id: string }) => user.id);
    candidateIds = intersectIdLists(candidateIds, matchingIds);
  }

  if (candidateIds === null) {
    return undefined;
  }

  return { in: candidateIds };
};

export const resolveSummaryEffectiveUserFilter = resolveAttendanceEffectiveUserFilter;

export const buildAttendanceSummaryWhere = async (
  filters: SummaryFilterDto,
  actor?: SummaryActor,
) => {
  const where: any = { workspaceId: filters.workspaceId };
  const timeZone = await resolveWorkspaceTimezone(filters.workspaceId);

  const startDbDate = parseCalendarDateForDb(filters.startDate, timeZone);
  const endDbDate = parseCalendarDateForDb(filters.endDate, timeZone);

  if (startDbDate || endDbDate) {
    where.date = {};
    if (startDbDate) where.date.gte = startDbDate;
    if (endDbDate) where.date.lte = endDbDate;
  }

  const userFilter = await resolveAttendanceEffectiveUserFilter(filters, actor);
  if (userFilter) where.userId = userFilter;

  return { where, timeZone };
};

// Activity Timeline
export const getTimeline = async (filters: SummaryFilterDto, actor?: SummaryActor) => {
  const page = Number(filters.page) || 1;
  const limit = Number(filters.limit) || 20;

  const where: any = { workspaceId: filters.workspaceId };
  const dateFilter = await getDateFilter(filters.workspaceId, filters.startDate, filters.endDate);
  if (dateFilter) where.createdAt = dateFilter;

  const userFilter = await resolveSummaryEffectiveUserFilter(filters, actor);
  if (userFilter) where.performedById = userFilter;

  const activities = await db.leadActivity.findMany({
    where,
    include: {
      lead: { select: { id: true, name: true, phone: true, email: true, stage: { select: { name: true } }, source: { select: { name: true } } } },
      performedBy: { select: { name: true, role: { select: { name: true } } } },
    },
    orderBy: { createdAt: 'desc' },
    skip: (page - 1) * limit,
    take: limit,
  });

  const total = await db.leadActivity.count({ where });

  return {
    data: activities.map((act: any) => ({ ...act, activityType: act.action, createdBy: act.performedBy })),
    pagination: { total, page, limit, totalPages: Math.ceil(total / limit) },
  };
};

export const getOverviewCard = async (filters: SummaryFilterDto, actor?: SummaryActor) => {
  const dateFilter = await getDateFilter(filters.workspaceId, filters.startDate, filters.endDate);
  const userFilter = await resolveSummaryEffectiveUserFilter(filters, actor);

  const leadWhere: any = { workspaceId: filters.workspaceId, deletedAt: null };
  if (dateFilter) leadWhere.createdAt = dateFilter;
  if (userFilter) leadWhere.createdById = userFilter;

  const followupWhere: any = { workspaceId: filters.workspaceId, status: 'COMPLETED' };
  if (dateFilter) followupWhere.completedAt = dateFilter;
  if (userFilter) followupWhere.userId = userFilter;

  const revenueWhere: any = { workspaceId: filters.workspaceId };
  if (dateFilter) revenueWhere.createdAt = dateFilter;
  if (userFilter) revenueWhere.userId = userFilter;

  const [leadsCreated, followupsCompleted, revenueItems] = await Promise.all([
    db.lead.count({ where: leadWhere }),
    db.followUp.count({ where: followupWhere }),
    db.revenueTransaction.aggregate({
      where: revenueWhere,
      _sum: { amount: true },
    }),
  ]);

  return {
    leadsCreated,
    followupsCompleted,
    revenueGenerated: revenueItems._sum.amount || 0,
    aiInsight: `During this period, ${leadsCreated} leads were created, ${followupsCompleted} follow-ups completed, and ₹${revenueItems._sum.amount || 0} in revenue was recorded.`
  };
};

export const getLeadsSummary = async (filters: SummaryFilterDto, actor?: SummaryActor) => {
  const page = Number(filters.page) || 1;
  const limit = Number(filters.limit) || 20;

  const where: any = { workspaceId: filters.workspaceId, deletedAt: null };
  const dateFilter = await getDateFilter(filters.workspaceId, filters.startDate, filters.endDate);
  if (dateFilter) where.createdAt = dateFilter;
  const userFilter = await resolveSummaryEffectiveUserFilter(filters, actor);
  if (userFilter) where.createdById = userFilter;

  const leads = await db.lead.findMany({
    where,
    include: {
      source: { select: { name: true } },
      stage: { select: { name: true } },
      createdBy: { select: { name: true } },
    },
    orderBy: { createdAt: 'desc' },
    skip: (page - 1) * limit,
    take: limit,
  });
  const total = await db.lead.count({ where });

  return { data: leads, pagination: { total, page, limit, totalPages: Math.ceil(total / limit) } };
};

export const getFollowupsSummary = async (filters: SummaryFilterDto, actor?: SummaryActor) => {
  const page = Number(filters.page) || 1;
  const limit = Number(filters.limit) || 20;

  const where: any = { workspaceId: filters.workspaceId, action: { contains: 'FOLLOWUP', mode: 'insensitive' } };
  const dateFilter = await getDateFilter(filters.workspaceId, filters.startDate, filters.endDate);
  if (dateFilter) where.createdAt = dateFilter;
  const userFilter = await resolveSummaryEffectiveUserFilter(filters, actor);
  if (userFilter) where.performedById = userFilter;

  const followups = await db.leadActivity.findMany({
    where,
    include: {
      lead: { select: { name: true, phone: true } },
      performedBy: { select: { name: true } },
    },
    orderBy: { createdAt: 'desc' },
    skip: (page - 1) * limit,
    take: limit,
  });
  const total = await db.leadActivity.count({ where });

  return {
    data: followups.map((act: any) => ({ ...act, activityType: act.action, createdBy: act.performedBy })),
    pagination: { total, page, limit, totalPages: Math.ceil(total / limit) }
  };
};

export const getRevenueSummary = async (filters: SummaryFilterDto, actor?: SummaryActor) => {
  const page = Number(filters.page) || 1;
  const limit = Number(filters.limit) || 20;

  const where: any = { workspaceId: filters.workspaceId };
  const dateFilter = await getDateFilter(filters.workspaceId, filters.startDate, filters.endDate);
  if (dateFilter) where.createdAt = dateFilter;
  const userFilter = await resolveSummaryEffectiveUserFilter(filters, actor);
  if (userFilter) where.userId = userFilter;

  const revenue = await db.revenueTransaction.findMany({
    where,
    include: {
      lead: { select: { name: true } },
      user: { select: { name: true } },
    },
    orderBy: { createdAt: 'desc' },
    skip: (page - 1) * limit,
    take: limit,
  });
  const total = await db.revenueTransaction.count({ where });

  return {
    data: revenue.map((r: any) => ({ ...r, createdBy: r.user })),
    pagination: { total, page, limit, totalPages: Math.ceil(total / limit) }
  };
};

export const getStageMovementsSummary = async (filters: SummaryFilterDto, actor?: SummaryActor) => {
  const page = Number(filters.page) || 1;
  const limit = Number(filters.limit) || 20;

  const where: any = { workspaceId: filters.workspaceId };
  const dateFilter = await getDateFilter(filters.workspaceId, filters.startDate, filters.endDate);
  if (dateFilter) where.changedAt = dateFilter;
  const userFilter = await resolveSummaryEffectiveUserFilter(filters, actor);
  if (userFilter) where.changedById = userFilter;

  const movements = await db.leadStageHistory.findMany({
    where,
    include: {
      lead: { select: { name: true } },
    },
    orderBy: { changedAt: 'desc' },
    skip: (page - 1) * limit,
    take: limit,
  });
  const total = await db.leadStageHistory.count({ where });

  return {
    data: movements.map((m: any) => ({ ...m, createdAt: m.changedAt, fromStage: { name: m.fromStageName }, toStage: { name: m.toStageName } })),
    pagination: { total, page, limit, totalPages: Math.ceil(total / limit) }
  };
};

const ATTENDANCE_REPORT_ORDER_BY = [
  { date: 'desc' as const },
  { createdAt: 'desc' as const },
  { id: 'asc' as const },
];

const enrichAttendanceSummaryRecords = async (records: any[], timeZone: string) => {
  if (!records || records.length === 0) return [];

  const approverIds = Array.from(
    new Set(records.map((r: any) => r.approvedBy).filter(Boolean)),
  ) as string[];

  const approvers =
    approverIds.length > 0
      ? await prisma.user.findMany({
        where: { id: { in: approverIds } },
        select: { id: true, name: true },
      })
      : [];
  const approverMap = new Map(approvers.map((a) => [a.id, a.name]));

  return records.map((r: any) => ({
    ...r,
    approvedByName: r.approvedBy ? approverMap.get(r.approvedBy) || 'Unknown' : null,
    checkInTime: r.checkInTime ? formatTimeInTimezone(r.checkInTime, timeZone) : null,
    checkOutTime: r.checkOutTime ? formatTimeInTimezone(r.checkOutTime, timeZone) : null,
    rawCheckInTime: r.checkInTime,
    rawCheckOutTime: r.checkOutTime,
    timeZone,
  }));
};

export const getAttendanceSummary = async (filters: SummaryFilterDto, actor?: SummaryActor) => {
  const page = Number(filters.page) || 1;
  const limit = Number(filters.limit) || 20;

  const { where, timeZone } = await buildAttendanceSummaryWhere(filters, actor);

  const [attendance, total] = await Promise.all([
    db.attendanceRecord.findMany({
      where,
      include: {
        user: {
          select: {
            name: true,
            attendanceSchedule: true,
          },
        },
      },
      orderBy: ATTENDANCE_REPORT_ORDER_BY,
      skip: (page - 1) * limit,
      take: limit,
    }),
    db.attendanceRecord.count({ where }),
  ]);

  const recordsWithApprover = await enrichAttendanceSummaryRecords(attendance, timeZone);

  return { data: recordsWithApprover, pagination: { total, page, limit, totalPages: Math.ceil(total / limit) } };
};

/**
 * Retrieves EVERY matching Attendance Report record across all pagination pages
 * using cursor-based batching and stable deterministic ordering, while sharing
 * the exact same filter, timezone, and actor visibility rules as getAttendanceSummary.
 */
export const fetchAllAttendanceSummaryBatched = async (
  filters: SummaryFilterDto,
  actor?: SummaryActor,
  options?: {
    batchSize?: number;
    maxRecords?: number;
    onBatch?: (rows: any[], meta: { total: number; timeZone: string }) => Promise<void> | void;
  },
): Promise<{ data: any[]; total: number; timeZone: string }> => {
  const batchSize = Math.max(50, Math.min(options?.batchSize || DEFAULT_ATTENDANCE_EXPORT_BATCH_SIZE, 2000));
  const maxRecords = options?.maxRecords || MAX_ATTENDANCE_EXPORT_RECORDS;

  const { where, timeZone } = await buildAttendanceSummaryWhere(filters, actor);
  const total: number = await db.attendanceRecord.count({ where });

  if (total > maxRecords) {
    const err: any = new Error(
      `Export exceeds maximum limit of ${maxRecords.toLocaleString()} records (${total.toLocaleString()} found). Please narrow your date range or employee filters.`,
    );
    err.statusCode = 422;
    throw err;
  }

  if (total === 0) {
    return { data: [], total: 0, timeZone };
  }

  const allRecords: any[] = [];
  const seenIds = new Set<string>();
  let cursorId: string | undefined = undefined;

  while (true) {
    const batch: any[] = await db.attendanceRecord.findMany({
      where,
      include: {
        user: {
          select: {
            name: true,
            attendanceSchedule: true,
          },
        },
      },
      orderBy: ATTENDANCE_REPORT_ORDER_BY,
      ...(cursorId ? { cursor: { id: cursorId }, skip: 1 } : {}),
      take: batchSize,
    });

    if (!batch || batch.length === 0) {
      break;
    }

    const dedupedBatch = batch.filter((item) => {
      if (!item?.id) return true;
      if (seenIds.has(item.id)) return false;
      seenIds.add(item.id);
      return true;
    });

    if (dedupedBatch.length > 0) {
      const enrichedBatch = await enrichAttendanceSummaryRecords(dedupedBatch, timeZone);
      if (options?.onBatch) {
        await options.onBatch(enrichedBatch, { total, timeZone });
      } else {
        allRecords.push(...enrichedBatch);
      }
    }

    if (batch.length < batchSize) {
      break;
    }

    cursorId = batch[batch.length - 1]?.id;
    if (!cursorId) {
      break;
    }
  }

  return { data: allRecords, total, timeZone };
};

export const getExtensionsSummary = async (filters: SummaryFilterDto, actor?: SummaryActor) => {
  const page = Number(filters.page) || 1;
  const limit = Number(filters.limit) || 20;

  const where: any = { workspaceId: filters.workspaceId, action: 'FOLLOWUP_EXTENDED' };
  const dateFilter = await getDateFilter(filters.workspaceId, filters.startDate, filters.endDate);
  if (dateFilter) where.createdAt = dateFilter;
  const userFilter = await resolveSummaryEffectiveUserFilter(filters, actor);
  if (userFilter) where.performedById = userFilter;

  const extensions = await db.leadActivity.findMany({
    where,
    include: {
      lead: { select: { name: true } },
      performedBy: { select: { name: true } },
    },
    orderBy: { createdAt: 'desc' },
    skip: (page - 1) * limit,
    take: limit,
  });
  const total = await db.leadActivity.count({ where });

  return {
    data: extensions.map((act: any) => ({ ...act, activityType: act.action, createdBy: act.performedBy })),
    pagination: { total, page, limit, totalPages: Math.ceil(total / limit) }
  };
};

export const getTargetsSummary = async (filters: SummaryFilterDto, actor?: SummaryActor) => {
  const page = Number(filters.page) || 1;
  const limit = Number(filters.limit) || 20;

  const where: any = { workspaceId: filters.workspaceId };
  const userFilter = await resolveSummaryEffectiveUserFilter(filters, actor);
  if (userFilter) where.userId = userFilter;

  const targets = await db.targetAssignment.findMany({
    where,
    include: {
      user: { select: { name: true } },
      targetCycle: { select: { name: true } },
    },
    orderBy: { updatedAt: 'desc' },
    skip: (page - 1) * limit,
    take: limit,
  });
  const total = await db.targetAssignment.count({ where });

  return { data: targets, pagination: { total, page, limit, totalPages: Math.ceil(total / limit) } };
};

export const getAuditSummary = async (filters: SummaryFilterDto, actor?: SummaryActor) => {
  const page = Number(filters.page) || 1;
  const limit = Number(filters.limit) || 20;

  const where: any = { workspaceId: filters.workspaceId };
  const dateFilter = await getDateFilter(filters.workspaceId, filters.startDate, filters.endDate);
  if (dateFilter) where.createdAt = dateFilter;
  const userFilter = await resolveSummaryEffectiveUserFilter(filters, actor);
  if (userFilter) where.performedById = userFilter;

  const audits = await db.leadActivity.findMany({
    where,
    include: {
      lead: { select: { name: true } },
      performedBy: { select: { name: true } },
    },
    orderBy: { createdAt: 'desc' },
    skip: (page - 1) * limit,
    take: limit,
  });
  const total = await db.leadActivity.count({ where });

  return {
    data: audits.map((act: any) => ({ ...act, activityType: act.action, createdBy: act.performedBy })),
    pagination: { total, page, limit, totalPages: Math.ceil(total / limit) }
  };
};

export const getLeadUpdates = async (filters: SummaryFilterDto, actor?: SummaryActor) => {
  const page = Number(filters.page) || 1;
  const limit = Number(filters.limit) || 20;

  const where: any = { workspaceId: filters.workspaceId, action: 'LEAD_UPDATED' };
  const dateFilter = await getDateFilter(filters.workspaceId, filters.startDate, filters.endDate);
  if (dateFilter) where.createdAt = dateFilter;
  const userFilter = await resolveSummaryEffectiveUserFilter(filters, actor);
  if (userFilter) where.performedById = userFilter;

  const updates = await db.leadActivity.findMany({
    where,
    include: {
      lead: { select: { name: true } },
      performedBy: { select: { name: true } },
    },
    orderBy: { createdAt: 'desc' },
    skip: (page - 1) * limit,
    take: limit,
  });
  const total = await db.leadActivity.count({ where });

  return {
    data: updates.map((act: any) => ({ ...act, activityType: act.action, createdBy: act.performedBy })),
    pagination: { total, page, limit, totalPages: Math.ceil(total / limit) }
  };
};

export const getApprovalsSummary = async (filters: SummaryFilterDto, actor?: SummaryActor) => {
  const page = Number(filters.page) || 1;
  const limit = Number(filters.limit) || 20;

  const where: any = { workspaceId: filters.workspaceId };
  const dateFilter = await getDateFilter(filters.workspaceId, filters.startDate, filters.endDate);
  if (dateFilter) where.createdAt = dateFilter;
  const userFilter = await resolveSummaryEffectiveUserFilter(filters, actor);
  if (userFilter) where.requestedById = userFilter;

  // Assume LeadStageApproval is standard
  const approvals = await db.leadStageApproval.findMany({
    where,
    include: {
      requestedBy: { select: { name: true } },
      approvedBy: { select: { name: true } },
      lead: { select: { name: true } },
    },
    orderBy: { createdAt: 'desc' },
    skip: (page - 1) * limit,
    take: limit,
  });
  const total = await db.leadStageApproval.count({ where });

  return { data: approvals, pagination: { total, page, limit, totalPages: Math.ceil(total / limit) } };
};

export const getCompanySummary = async (filters: SummaryFilterDto, actor?: SummaryActor) => {
  const dateFilter = await getDateFilter(filters.workspaceId, filters.startDate, filters.endDate);
  const userFilter = await resolveSummaryEffectiveUserFilter(filters, actor);

  const leadWhere: any = { workspaceId: filters.workspaceId, deletedAt: null };
  if (dateFilter) leadWhere.createdAt = dateFilter;
  if (userFilter) leadWhere.createdById = userFilter;

  const revenueWhere: any = { workspaceId: filters.workspaceId };
  if (dateFilter) revenueWhere.createdAt = dateFilter;
  if (userFilter) revenueWhere.userId = userFilter;

  const usersWhere: any = { workspaceId: filters.workspaceId, deletedAt: null };
  if (userFilter) usersWhere.id = userFilter;

  // Group leads by User
  const leadsByUser = await db.lead.groupBy({
    by: ['createdById'],
    where: leadWhere,
    _count: { id: true },
  });

  // Group revenue by User
  const revenueByUser = await db.revenueTransaction.groupBy({
    by: ['userId'],
    where: revenueWhere,
    _sum: { amount: true },
  });

  // Fetch permitted users details
  const users = await db.user.findMany({
    where: usersWhere,
    select: { id: true, name: true, role: { select: { name: true } }, department: { select: { name: true } }, office: { select: { name: true } } },
  });

  const userStats = users.map((u: any) => {
    const leads = leadsByUser.find((l: any) => l.createdById === u.id)?._count.id || 0;
    const rev = revenueByUser.find((r: any) => r.userId === u.id)?._sum.amount || 0;
    return {
      userId: u.id,
      name: u.name,
      role: u.role?.name || '-',
      department: u.department?.name || '-',
      branch: u.office?.name || '-',
      leadsCreated: leads,
      revenueGenerated: rev,
    };
  });

  return {
    userStats: userStats.sort((a: any, b: any) => b.revenueGenerated - a.revenueGenerated),
  };
};
