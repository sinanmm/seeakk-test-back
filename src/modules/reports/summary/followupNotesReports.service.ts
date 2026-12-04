import prisma from '../../../config/prisma';
import {
  getWorkspaceDateBounds,
  resolveSummaryEffectiveUserFilter,
  SummaryActor,
  SummaryFilterDto,
  WorkspaceDateBounds,
} from './summaryReports.service';
import moment from 'moment-timezone';

const db = prisma as any;

const resolveDisplayName = (user?: { name?: string | null; username?: string | null; email?: string } | null): string => {
  if (!user) return 'Unknown';
  if (user.name?.trim()) return user.name.trim();
  if (user.username?.trim()) return user.username.trim();
  return user.email || 'Unknown';
};

const isWithinBounds = (value: Date | string | null | undefined, bounds?: WorkspaceDateBounds): boolean => {
  if (!value) return false;
  if (!bounds || (!bounds.gte && !bounds.lt)) return true;
  const ts = value instanceof Date ? value.getTime() : new Date(value).getTime();
  if (Number.isNaN(ts)) return false;
  if (bounds.gte && ts < bounds.gte.getTime()) return false;
  if (bounds.lt && ts >= bounds.lt.getTime()) return false;
  return true;
};

const toPrismaDateFilter = (bounds: WorkspaceDateBounds) => {
  if (!bounds.gte && !bounds.lt) return undefined;
  const filter: any = {};
  if (bounds.gte) filter.gte = bounds.gte;
  if (bounds.lt) filter.lt = bounds.lt;
  return filter;
};

const extractAllowedUserIds = (userFilter: any): Set<string> | null => {
  if (!userFilter) return null;
  if (typeof userFilter === 'string') return new Set([userFilter]);
  if (Array.isArray(userFilter.in)) return new Set(userFilter.in);
  return null;
};

const isActorIncluded = (actorId: string | null | undefined, allowedSet: Set<string> | null): boolean => {
  if (!allowedSet) return true;
  if (!actorId) return false;
  return allowedSet.has(actorId);
};

const followUpReportInclude = {
  user: {
    select: { id: true, name: true, username: true, email: true },
  },
  lead: {
    select: {
      id: true,
      name: true,
      phone: true,
      assignedTo: {
        select: { id: true, name: true, username: true, email: true },
      },
    },
  },
  activityLogs: {
    orderBy: { snoozedAt: 'asc' as const },
    include: {
      snoozedByUser: {
        select: { id: true, name: true, username: true, email: true },
      },
    },
  },
};

const buildFollowUpReportContext = async (filters: SummaryFilterDto, actor?: SummaryActor) => {
  const bounds = await getWorkspaceDateBounds(filters.workspaceId, filters.startDate, filters.endDate);
  const dateFilter = toPrismaDateFilter(bounds);
  const userFilter = await resolveSummaryEffectiveUserFilter(filters, actor);
  const allowedUserSet = extractAllowedUserIds(userFilter);

  const where: any = { workspaceId: filters.workspaceId };

  if (dateFilter && userFilter) {
    where.OR = [
      { userId: userFilter, scheduledAt: dateFilter },
      { userId: userFilter, createdAt: dateFilter },
      { userId: userFilter, completedAt: dateFilter },
      { userId: userFilter, snoozedAt: dateFilter },
      {
        activityLogs: {
          some: {
            snoozedById: userFilter,
            snoozedAt: dateFilter,
          },
        },
      },
    ];
  } else if (dateFilter) {
    where.OR = [
      { scheduledAt: dateFilter },
      { createdAt: dateFilter },
      { completedAt: dateFilter },
      { snoozedAt: dateFilter },
      {
        activityLogs: {
          some: {
            snoozedAt: dateFilter,
          },
        },
      },
    ];
  } else if (userFilter) {
    where.OR = [
      { userId: userFilter },
      { activityLogs: { some: { snoozedById: userFilter } } },
    ];
  }

  return { where, bounds, dateFilter, userFilter, allowedUserSet };
};

export type FollowupNoteEntry = {
  noteNumber: number;
  date: string;
  time: string;
  addedBy: string;
  note: string;
};

export type FollowupExtensionEntry = {
  originalDate: string;
  extendedTo: string;
  reason: string | null;
  description: string;
  extendedBy: string;
  extendedAt: string;
};

export type FollowupTimelineEntry = {
  date: string;
  time: string;
  event: string;
  detail?: string;
  reason?: string;
};

export type FollowupDetailReportItem = {
  id: string;
  leadId: string;
  leadName: string;
  assignedUser: string;
  followupType: string;
  createdDate: string;
  scheduledDate: string;
  status: string;
  notes: FollowupNoteEntry[];
  completion?: {
    note: string;
    completedAt: string;
    completedBy: string;
  };
  extensions: FollowupExtensionEntry[];
  timeline: FollowupTimelineEntry[];
};

const formatDateParts = (value: Date | string, timeZone = 'Asia/Kolkata') => {
  const date = value instanceof Date ? value : new Date(value);
  const m = moment(date).tz(timeZone);
  return {
    date: m.isValid() ? m.format('DD/MM/YYYY') : date.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric' }),
    time: m.isValid() ? m.format('hh:mm A') : date.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true }),
    iso: date.toISOString(),
  };
};

const mapExtensions = (
  record: any,
  bounds?: WorkspaceDateBounds,
  allowedUserSet?: Set<string> | null,
): FollowupExtensionEntry[] => {
  const timeZone = bounds?.timeZone || 'Asia/Kolkata';
  const logs = Array.isArray(record.activityLogs) ? record.activityLogs : [];
  const mapped = logs
    .filter(
      (log: any) =>
        isWithinBounds(log.snoozedAt, bounds) &&
        isActorIncluded(log.snoozedById, allowedUserSet ?? null),
    )
    .map((log: any) => {
      const parts = formatDateParts(log.snoozedAt, timeZone);
      return {
        originalDate: formatDateParts(log.previousFollowupDate, timeZone).date,
        extendedTo: formatDateParts(log.newFollowupDate, timeZone).date,
        reason: log.extensionReasonName || null,
        description: log.recentDescription || '',
        extendedBy: resolveDisplayName(log.snoozedByUser),
        extendedAt: parts.iso,
      };
    });

  if (
    logs.length === 0 &&
    record.previousFollowupDate &&
    record.newFollowupDate &&
    record.snoozedAt &&
    isWithinBounds(record.snoozedAt, bounds) &&
    isActorIncluded(record.userId, allowedUserSet ?? null)
  ) {
    mapped.push({
      originalDate: formatDateParts(record.previousFollowupDate, timeZone).date,
      extendedTo: formatDateParts(record.newFollowupDate, timeZone).date,
      reason: record.extensionReasonName || null,
      description: record.recentDescription || '',
      extendedBy: resolveDisplayName(record.user),
      extendedAt: formatDateParts(record.snoozedAt, timeZone).iso,
    });
  }

  return mapped;
};

const mapNotes = (
  record: any,
  bounds?: WorkspaceDateBounds,
  allowedUserSet?: Set<string> | null,
): FollowupNoteEntry[] => {
  const timeZone = bounds?.timeZone || 'Asia/Kolkata';
  const notes: FollowupNoteEntry[] = [];

  if (
    record.description?.trim() &&
    isWithinBounds(record.createdAt, bounds) &&
    isActorIncluded(record.userId, allowedUserSet ?? null)
  ) {
    const parts = formatDateParts(record.createdAt, timeZone);
    notes.push({
      noteNumber: notes.length + 1,
      date: parts.date,
      time: parts.time,
      addedBy: resolveDisplayName(record.user),
      note: record.description.trim(),
    });
  }

  const logs = Array.isArray(record.activityLogs) ? record.activityLogs : [];
  logs.forEach((log: any) => {
    if (!log.recentDescription?.trim()) return;
    if (!isWithinBounds(log.snoozedAt, bounds)) return;
    if (!isActorIncluded(log.snoozedById, allowedUserSet ?? null)) return;
    const parts = formatDateParts(log.snoozedAt, timeZone);
    notes.push({
      noteNumber: notes.length + 1,
      date: parts.date,
      time: parts.time,
      addedBy: resolveDisplayName(log.snoozedByUser),
      note: log.recentDescription.trim(),
    });
  });

  return notes;
};

const mapTimeline = (
  record: any,
  bounds?: WorkspaceDateBounds,
  allowedUserSet?: Set<string> | null,
): FollowupTimelineEntry[] => {
  const timeZone = bounds?.timeZone || 'Asia/Kolkata';
  const events: Array<FollowupTimelineEntry & { sortMs: number }> = [];

  if (isWithinBounds(record.createdAt, bounds) && isActorIncluded(record.userId, allowedUserSet ?? null)) {
    const createdParts = formatDateParts(record.createdAt, timeZone);
    events.push({
      sortMs: new Date(record.createdAt).getTime(),
      date: createdParts.date,
      time: createdParts.time,
      event: 'Followup Created',
    });

    if (record.description?.trim()) {
      events.push({
        sortMs: new Date(record.createdAt).getTime(),
        date: createdParts.date,
        time: createdParts.time,
        event: 'Note Added',
        detail: record.description.trim(),
      });
    }
  }

  const logs = Array.isArray(record.activityLogs) ? record.activityLogs : [];
  logs.forEach((log: any) => {
    if (!isWithinBounds(log.snoozedAt, bounds)) return;
    if (!isActorIncluded(log.snoozedById, allowedUserSet ?? null)) return;
    const parts = formatDateParts(log.snoozedAt, timeZone);
    if (log.recentDescription?.trim()) {
      events.push({
        sortMs: new Date(log.snoozedAt).getTime(),
        date: parts.date,
        time: parts.time,
        event: 'Note Added',
        detail: log.recentDescription.trim(),
      });
    }
    events.push({
      sortMs: new Date(log.snoozedAt).getTime(),
      date: parts.date,
      time: parts.time,
      event: 'Followup Extended',
      reason: log.extensionReasonName || undefined,
      detail: log.recentDescription?.trim() || undefined,
    });
  });

  if (
    logs.length === 0 &&
    record.previousFollowupDate &&
    record.newFollowupDate &&
    record.snoozedAt &&
    isWithinBounds(record.snoozedAt, bounds) &&
    isActorIncluded(record.userId, allowedUserSet ?? null)
  ) {
    const parts = formatDateParts(record.snoozedAt, timeZone);
    events.push({
      sortMs: new Date(record.snoozedAt).getTime(),
      date: parts.date,
      time: parts.time,
      event: 'Followup Extended',
      reason: record.extensionReasonName || undefined,
      detail: record.recentDescription?.trim() || undefined,
    });
  }

  if (
    record.status === 'COMPLETED' &&
    record.completedAt &&
    isWithinBounds(record.completedAt, bounds) &&
    isActorIncluded(record.userId, allowedUserSet ?? null)
  ) {
    const parts = formatDateParts(record.completedAt, timeZone);
    events.push({
      sortMs: new Date(record.completedAt).getTime(),
      date: parts.date,
      time: parts.time,
      event: 'Followup Completed',
      detail: record.completionDescription?.trim() || undefined,
    });
  }

  return events
    .sort((a, b) => a.sortMs - b.sortMs)
    .map(({ sortMs: _sortMs, ...entry }) => entry);
};

const mapFollowUpDetail = (
  record: any,
  bounds?: WorkspaceDateBounds,
  allowedUserSet?: Set<string> | null,
): FollowupDetailReportItem => {
  const timeZone = bounds?.timeZone || 'Asia/Kolkata';
  const notes = mapNotes(record, bounds, allowedUserSet);
  const extensions = mapExtensions(record, bounds, allowedUserSet);
  const createdParts = formatDateParts(record.createdAt, timeZone);
  const scheduledParts = formatDateParts(record.scheduledAt, timeZone);

  const detail: FollowupDetailReportItem = {
    id: record.id,
    leadId: record.leadId,
    leadName: record.lead?.name || 'Unknown Lead',
    assignedUser: resolveDisplayName(record.lead?.assignedTo || record.user),
    followupType: String(record.type || 'CALL').replace(/_/g, ' '),
    createdDate: createdParts.date,
    scheduledDate: scheduledParts.date,
    status: String(record.status || 'PENDING'),
    notes,
    extensions,
    timeline: mapTimeline(record, bounds, allowedUserSet),
  };

  if (
    record.status === 'COMPLETED' &&
    record.completedAt &&
    isWithinBounds(record.completedAt, bounds) &&
    isActorIncluded(record.userId, allowedUserSet ?? null)
  ) {
    detail.completion = {
      note: record.completionDescription?.trim() || '',
      completedAt: formatDateParts(record.completedAt, timeZone).iso,
      completedBy: resolveDisplayName(record.user),
    };
  }

  return detail;
};

export const getFollowupsDetailReport = async (filters: SummaryFilterDto, actor?: SummaryActor) => {
  const page = Number(filters.page) || 1;
  const limit = Number(filters.limit) || 20;
  const { where, bounds, allowedUserSet } = await buildFollowUpReportContext(filters, actor);

  const [total, records] = await Promise.all([
    db.followUp.count({ where }),
    db.followUp.findMany({
      where,
      include: followUpReportInclude,
      orderBy: [{ scheduledAt: 'desc' }, { createdAt: 'desc' }],
      skip: (page - 1) * limit,
      take: limit,
    }),
  ]);

  return {
    data: records.map((record: any) => mapFollowUpDetail(record, bounds, allowedUserSet)),
    pagination: { total, page, limit, totalPages: Math.max(1, Math.ceil(total / limit)) },
  };
};

export type FollowupPerformanceItem = {
  userId: string;
  userName: string;
  assignedFollowups: number;
  completedFollowups: number;
  extendedFollowups: number;
  missedFollowups: number;
  overdueFollowups: number;
  completionRate: number;
};

export const getFollowupsPerformanceReport = async (
  filters: SummaryFilterDto,
  actor?: SummaryActor,
): Promise<FollowupPerformanceItem[]> => {
  const { bounds, dateFilter, userFilter } = await buildFollowUpReportContext(filters, actor);

  // Query each authoritative follow-up metric strictly by its actual timestamp and actor
  const scheduledWhere: any = {
    workspaceId: filters.workspaceId,
    ...(dateFilter ? { scheduledAt: dateFilter } : {}),
    ...(userFilter ? { userId: userFilter } : {}),
  };

  const completedWhere: any = {
    workspaceId: filters.workspaceId,
    status: 'COMPLETED',
    ...(dateFilter ? { completedAt: dateFilter } : {}),
    ...(userFilter ? { userId: userFilter } : {}),
  };

  const extensionLogWhere: any = {
    workspaceId: filters.workspaceId,
    ...(dateFilter ? { snoozedAt: dateFilter } : {}),
    ...(userFilter ? { snoozedById: userFilter } : {}),
  };

  const overdueBacklogWhere: any = {
    workspaceId: filters.workspaceId,
    status: 'PENDING',
    isOverdue: true,
    ...(bounds.lt ? { scheduledAt: { lt: bounds.lt } } : {}),
    ...(userFilter ? { userId: userFilter } : {}),
  };

  const [scheduledRecords, completedRecords, extensionLogs, overdueRecords] = await Promise.all([
    db.followUp.findMany({
      where: scheduledWhere,
      select: {
        id: true,
        userId: true,
        status: true,
        user: { select: { name: true, username: true, email: true } },
      },
    }),
    db.followUp.findMany({
      where: completedWhere,
      select: {
        id: true,
        userId: true,
        user: { select: { name: true, username: true, email: true } },
      },
    }),
    db.followupActivityLog.findMany({
      where: extensionLogWhere,
      select: {
        id: true,
        snoozedById: true,
        snoozedByUser: { select: { name: true, username: true, email: true } },
      },
    }),
    db.followUp.findMany({
      where: overdueBacklogWhere,
      select: {
        id: true,
        userId: true,
        user: { select: { name: true, username: true, email: true } },
      },
    }),
  ]);

  const byUser = new Map<string, FollowupPerformanceItem>();
  const ensureUser = (uid: string, userObj?: any): FollowupPerformanceItem => {
    let existing = byUser.get(uid);
    if (!existing) {
      existing = {
        userId: uid,
        userName: resolveDisplayName(userObj),
        assignedFollowups: 0,
        completedFollowups: 0,
        extendedFollowups: 0,
        missedFollowups: 0,
        overdueFollowups: 0,
        completionRate: 0,
      };
      byUser.set(uid, existing);
    }
    return existing;
  };

  scheduledRecords.forEach((record: any) => {
    const entry = ensureUser(record.userId, record.user);
    entry.assignedFollowups += 1;
    if (record.status === 'MISSED') {
      entry.missedFollowups += 1;
    }
  });

  completedRecords.forEach((record: any) => {
    const entry = ensureUser(record.userId, record.user);
    entry.completedFollowups += 1;
  });

  extensionLogs.forEach((log: any) => {
    if (!log.snoozedById) return;
    const entry = ensureUser(log.snoozedById, log.snoozedByUser);
    entry.extendedFollowups += 1;
  });

  overdueRecords.forEach((record: any) => {
    const entry = ensureUser(record.userId, record.user);
    entry.overdueFollowups += 1;
  });

  const result = Array.from(byUser.values()).map((entry) => {
    const denominator = entry.assignedFollowups > 0 ? entry.assignedFollowups : entry.completedFollowups;
    return {
      ...entry,
      completionRate: denominator > 0 ? Math.min(100, Math.round((entry.completedFollowups / denominator) * 100)) : 0,
    };
  });

  return result.sort((a, b) => b.assignedFollowups - a.assignedFollowups || b.completedFollowups - a.completedFollowups);
};

export type FollowupLatestNoteItem = {
  leadId: string;
  leadName: string;
  latestNote: string;
  latestNoteAt: string;
  addedBy: string;
};

export const getFollowupsLatestNotesReport = async (
  filters: SummaryFilterDto,
  actor?: SummaryActor,
): Promise<FollowupLatestNoteItem[]> => {
  const { bounds, dateFilter, userFilter, allowedUserSet } = await buildFollowUpReportContext(filters, actor);

  // Narrow DB query to follow-ups that actually have a note/event within [bounds.gte, bounds.lt)
  const noteWhere: any = { workspaceId: filters.workspaceId };
  if (dateFilter && userFilter) {
    noteWhere.OR = [
      { userId: userFilter, createdAt: dateFilter },
      { userId: userFilter, completedAt: dateFilter },
      { activityLogs: { some: { snoozedById: userFilter, snoozedAt: dateFilter } } },
    ];
  } else if (dateFilter) {
    noteWhere.OR = [
      { createdAt: dateFilter },
      { completedAt: dateFilter },
      { activityLogs: { some: { snoozedAt: dateFilter } } },
    ];
  } else if (userFilter) {
    noteWhere.OR = [
      { userId: userFilter },
      { activityLogs: { some: { snoozedById: userFilter } } },
    ];
  }

  const records = await db.followUp.findMany({
    where: noteWhere,
    include: followUpReportInclude,
    orderBy: [{ updatedAt: 'desc' }, { createdAt: 'desc' }],
  });

  const latestByLead = new Map<string, FollowupLatestNoteItem>();

  records.forEach((record: any) => {
    const candidates: Array<{ text: string; at: Date; by: string }> = [];

    if (
      record.description?.trim() &&
      isWithinBounds(record.createdAt, bounds) &&
      isActorIncluded(record.userId, allowedUserSet)
    ) {
      candidates.push({
        text: record.description.trim(),
        at: new Date(record.createdAt),
        by: resolveDisplayName(record.user),
      });
    }

    if (
      record.completionDescription?.trim() &&
      record.completedAt &&
      isWithinBounds(record.completedAt, bounds) &&
      isActorIncluded(record.userId, allowedUserSet)
    ) {
      candidates.push({
        text: record.completionDescription.trim(),
        at: new Date(record.completedAt),
        by: resolveDisplayName(record.user),
      });
    }

    const activityLogs = Array.isArray(record.activityLogs) ? record.activityLogs : [];
    if (
      activityLogs.length === 0 &&
      record.recentDescription?.trim() &&
      record.snoozedAt &&
      isWithinBounds(record.snoozedAt, bounds) &&
      isActorIncluded(record.userId, allowedUserSet)
    ) {
      candidates.push({
        text: record.recentDescription.trim(),
        at: new Date(record.snoozedAt),
        by: resolveDisplayName(record.user),
      });
    }

    activityLogs.forEach((log: any) => {
      if (!log.recentDescription?.trim()) return;
      if (!isWithinBounds(log.snoozedAt, bounds)) return;
      if (!isActorIncluded(log.snoozedById, allowedUserSet)) return;
      candidates.push({
        text: log.recentDescription.trim(),
        at: new Date(log.snoozedAt),
        by: resolveDisplayName(log.snoozedByUser),
      });
    });

    if (candidates.length === 0) return;

    const newest = candidates.sort((a, b) => b.at.getTime() - a.at.getTime())[0];
    const existing = latestByLead.get(record.leadId);
    if (existing && new Date(existing.latestNoteAt).getTime() >= newest.at.getTime()) return;

    latestByLead.set(record.leadId, {
      leadId: record.leadId,
      leadName: record.lead?.name || 'Unknown Lead',
      latestNote: newest.text,
      latestNoteAt: newest.at.toISOString(),
      addedBy: newest.by,
    });
  });

  return Array.from(latestByLead.values()).sort(
    (a, b) => new Date(b.latestNoteAt).getTime() - new Date(a.latestNoteAt).getTime(),
  );
};
