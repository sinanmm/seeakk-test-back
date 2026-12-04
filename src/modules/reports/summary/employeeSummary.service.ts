import moment from 'moment-timezone';
import prisma from '../../../config/prisma';
import { formatTimeInTimezone } from '../../../utils/timezoneContext';
import { resolveVisibleLeadUserScope } from '../../leads/leads.service';
import {
  getWorkspaceDateBounds,
  resolveSummaryEffectiveUserFilter,
  SummaryActor,
  SummaryFilterDto,
} from './summaryReports.service';

const db = prisma;

export interface EmployeeSummaryFilters extends SummaryFilterDto {
  substageIds?: string[];
  timelinePage?: number;
  timelineLimit?: number;
  includeFullTimeline?: boolean;
}

export type ActivityTimelineCategory =
  | 'LEAD_CREATED'
  | 'STAGE_CHANGED'
  | 'CONVERSION'
  | 'LOB_MOVED'
  | 'LEAD_UPDATED'
  | 'REMARK_ADDED'
  | 'FOLLOWUP_COMPLETED'
  | 'FOLLOWUP_EXTENDED'
  | 'CALL_RECORDED'
  | 'ASSIGNMENT_CHANGED'
  | 'APPROVAL_EVENT'
  | 'ATTENDANCE';

export interface FieldChangeEntry {
  fieldKey: string;
  fieldLabel: string;
  oldValue: string | null;
  newValue: string | null;
}

export interface ActivityTimelineItem {
  id: string;
  sourceEventIds: string[];
  timestamp: string;
  formattedTime: string;
  formattedDate: string;
  localDateKey: string;
  actorId: string;
  actorName: string;
  category: ActivityTimelineCategory;
  title: string;
  leadId: string | null;
  leadName: string | null;
  canOpenLead: boolean;
  fromValue?: string | null;
  toValue?: string | null;
  changes?: FieldChangeEntry[];
  remarkOrNote?: string | null;
  metadata?: Record<string, any>;
}

export interface WorkingHoursDayRecord {
  id: string;
  date: string;
  formattedDate: string;
  checkInTime: string | null;
  checkOutTime: string | null;
  workingHours: number | null;
  workingHoursFormatted: string;
  attendanceType: string;
  status: string;
  approvalStatus: string;
  lateMinutes: number;
  isHoliday: boolean;
  holidayName: string | null;
  isInProgress: boolean;
}

export interface EmployeeAttendanceSummary {
  totalWorkingHours: number;
  approvedHours: number;
  pendingHours: number;
  totalWorkingHoursFormatted: string;
  approvedHoursFormatted: string;
  pendingHoursFormatted: string;
  daysAttended: number;
  inProgressCount: number;
  rejectedCount: number;
  primaryStatus: string;
  primaryApprovalStatus: string;
  firstCheckIn: string | null;
  lastCheckOut: string | null;
  hasMissingCheckOut: boolean;
  dayRecords: WorkingHoursDayRecord[];
}

export interface EmployeeFollowupSummary {
  dueInPeriod: number;
  createdInPeriod: number;
  completed: number;
  extended: number;
  missed: number;
  overdueBacklog: number;
  completionRate: number;
  completedItems: Array<{
    id: string;
    leadId: string;
    leadName: string;
    followupType: string;
    scheduledAt: string;
    completedAt: string;
    completionNote: string | null;
    completedById: string;
    completedByName: string;
  }>;
  extendedItems: Array<{
    id: string;
    followUpId: string;
    leadId: string;
    leadName: string;
    followupType: string;
    previousDueAt: string;
    newDueAt: string;
    extendedAt: string;
    reason: string | null;
    note: string | null;
    extendedById: string;
    extendedByName: string;
  }>;
  notesInPeriod: Array<{
    id: string;
    leadId: string;
    leadName: string;
    note: string;
    createdAt: string;
    addedById: string;
    addedByName: string;
  }>;
}

export interface EmployeeLeadActivitySummary {
  leadsCreated: number;
  leadsEdited: number;
  fieldChangesCount: number;
  stageChangesCount: number;
  conversionsCount: number;
  lobMovementsCount: number;
  assignmentActionsCount: number;
  remarksAddedCount: number;
  approvalsRequestedCount: number;
  approvalsDecidedCount: number;
  revenueGenerated: number | null;
}

export interface EmployeeCallPerformanceSummary {
  totalAttempts: number;
  uniqueLeadsContacted: number;
  attendedCalls: number;
  notAttendedCalls: number;
  connectionRate: number;
  recentCalls: Array<{
    id: string;
    leadId: string;
    leadName: string;
    connectionStatus: string;
    durationSeconds: number | null;
    substageName: string | null;
    targetStageName: string | null;
    outcomeNotes: string | null;
    submittedAt: string;
    actorId: string;
    actorName: string;
  }>;
}

export interface EmployeeProfileSummary {
  userId: string;
  name: string;
  email: string | null;
  roleName: string;
  departmentName: string;
  officeName: string;
  attendance: EmployeeAttendanceSummary;
  followups: EmployeeFollowupSummary;
  leadActivity: EmployeeLeadActivitySummary;
  calls: EmployeeCallPerformanceSummary;
  timelineCount: number;
}

export interface EmployeeActivitySummaryResponse {
  period: {
    startDate: string;
    endDate: string;
    timeZone: string;
    isMultiDay: boolean;
    totalDays: number;
  };
  scope: {
    userMode: 'single' | 'multiple' | 'all';
    selectedUserCount: number;
    canViewRevenue: boolean;
  };
  combined: {
    attendance: EmployeeAttendanceSummary;
    followups: EmployeeFollowupSummary;
    leadActivity: EmployeeLeadActivitySummary;
    calls: EmployeeCallPerformanceSummary;
  };
  employees: EmployeeProfileSummary[];
  timeline: {
    items: ActivityTimelineItem[];
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  };
}

const STANDARD_FIELD_LABELS: Record<string, string> = {
  name: 'Lead Name',
  email: 'Email',
  phone: 'Phone',
  companyName: 'Company Name',
  address: 'Address',
  remarks: 'Remarks',
  expectedRevenue: 'Expected Revenue',
  assignedToId: 'Assigned User',
  stageId: 'Stage',
  substageId: 'Substage',
  sourceId: 'Lead Source',
  nextFollowUpAt: 'Next Follow-Up',
  totalAmount: 'Total Amount',
  isClosed: 'Closure Status',
  priority: 'Priority',
  lifecycleId: 'Lead Life Cycle',
};

const resolveDisplayName = (user?: { name?: string | null; username?: string | null; email?: string | null } | null): string => {
  if (!user) return 'Unknown User';
  if (user.name?.trim()) return user.name.trim();
  if (user.username?.trim()) return user.username.trim();
  return user.email || 'Unknown User';
};

export const formatHoursMinutes = (hoursValue: number | null | undefined): string => {
  if (hoursValue === null || hoursValue === undefined || Number.isNaN(hoursValue)) return '—';
  const totalMinutes = Math.max(0, Math.round(Number(hoursValue) * 60));
  const hrs = Math.floor(totalMinutes / 60);
  const mins = totalMinutes % 60;
  return `${hrs}h ${String(mins).padStart(2, '0')}m`;
};

const roundTwoDecimals = (val: number): number => Math.round(val * 100) / 100;

const calculateAttendanceHoursInRange = (
  record: any,
  boundsStart?: Date,
  boundsEnd?: Date,
  startStr?: string,
  endStr?: string,
): number | null => {
  const checkIn = record.checkInTime ? new Date(record.checkInTime) : null;
  const checkOut = record.checkOutTime ? new Date(record.checkOutTime) : null;
  if (!checkIn || !checkOut || Number.isNaN(checkIn.getTime()) || Number.isNaN(checkOut.getTime())) {
    return null;
  }

  // If the record's calendar date falls squarely within [startStr, endStr] and it doesn't cross report end,
  // reuse authoritative persisted AttendanceRecord.workingHours directly.
  const recordDateStr = record.date ? new Date(record.date).toISOString().slice(0, 10) : '';
  const isInsideCalendarRange =
    (!startStr || recordDateStr >= startStr) && (!endStr || recordDateStr <= endStr);

  const crossesStart = boundsStart ? checkIn.getTime() < boundsStart.getTime() : false;
  const crossesEnd = boundsEnd ? checkOut.getTime() > boundsEnd.getTime() : false;

  if (isInsideCalendarRange && !crossesStart && !crossesEnd && typeof record.workingHours === 'number') {
    return record.workingHours;
  }

  // Clip overnight interval accurately against report boundary [boundsStart, boundsEnd)
  const effectiveStartMs = boundsStart ? Math.max(checkIn.getTime(), boundsStart.getTime()) : checkIn.getTime();
  const effectiveEndMs = boundsEnd ? Math.min(checkOut.getTime(), boundsEnd.getTime()) : checkOut.getTime();
  const diffMs = effectiveEndMs - effectiveStartMs;
  if (diffMs <= 0) return 0;
  return roundTwoDecimals(diffMs / (1000 * 60 * 60));
};

const resolveActorPermissions = async (actor?: SummaryActor): Promise<Set<string>> => {
  if (!actor) return new Set();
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

const canActorViewTotalRevenue = async (actor?: SummaryActor): Promise<boolean> => {
  if (!actor) return true;
  const roleStr = typeof actor.role === 'string' ? actor.role : actor.role?.name || '';
  const normalizedRole = roleStr.toLowerCase().trim().replace(/[\s_-]+/g, '');
  if (normalizedRole === 'superadmin' || normalizedRole === 'admin') return true;

  const perms = await resolveActorPermissions(actor);
  // If restricted explicitly to own revenue only
  if (perms.has('VIEW_OWN_REVENUE') && !perms.has('VIEW_TOTAL_REVENUE') && !perms.has('FINANCE_VIEW')) {
    return false;
  }

  if (
    perms.has('*') ||
    perms.has('SYSTEM_CONFIG') ||
    perms.has('FINANCE_VIEW') ||
    perms.has('VIEW_TOTAL_REVENUE') ||
    perms.has('DASHBOARD_VIEW_ALL') ||
    perms.has('DASHBOARD_VIEW_ALL_OFFICES') ||
    perms.has('REPORTS_GENERATE')
  ) {
    return true;
  }

  return false;
};

const extractResolvedIds = (userFilter: any): string[] | null => {
  if (!userFilter) return null;
  if (typeof userFilter === 'string') return [userFilter];
  if (Array.isArray(userFilter.in)) return userFilter.in;
  return null;
};

const emptyAttendanceSummary = (): EmployeeAttendanceSummary => ({
  totalWorkingHours: 0,
  approvedHours: 0,
  pendingHours: 0,
  totalWorkingHoursFormatted: '0h 00m',
  approvedHoursFormatted: '0h 00m',
  pendingHoursFormatted: '0h 00m',
  daysAttended: 0,
  inProgressCount: 0,
  rejectedCount: 0,
  primaryStatus: 'Not Recorded',
  primaryApprovalStatus: 'NONE',
  firstCheckIn: null,
  lastCheckOut: null,
  hasMissingCheckOut: false,
  dayRecords: [],
});

const emptyFollowupSummary = (): EmployeeFollowupSummary => ({
  dueInPeriod: 0,
  createdInPeriod: 0,
  completed: 0,
  extended: 0,
  missed: 0,
  overdueBacklog: 0,
  completionRate: 0,
  completedItems: [],
  extendedItems: [],
  notesInPeriod: [],
});

const emptyLeadActivitySummary = (canViewRevenue: boolean): EmployeeLeadActivitySummary => ({
  leadsCreated: 0,
  leadsEdited: 0,
  fieldChangesCount: 0,
  stageChangesCount: 0,
  conversionsCount: 0,
  lobMovementsCount: 0,
  assignmentActionsCount: 0,
  remarksAddedCount: 0,
  approvalsRequestedCount: 0,
  approvalsDecidedCount: 0,
  revenueGenerated: canViewRevenue ? 0 : null,
});

const emptyCallSummary = (): EmployeeCallPerformanceSummary => ({
  totalAttempts: 0,
  uniqueLeadsContacted: 0,
  attendedCalls: 0,
  notAttendedCalls: 0,
  connectionRate: 0,
  recentCalls: [],
});

const buildLeadActivityStatsSummary = (
  records: WorkingHoursDayRecord[],
): EmployeeAttendanceSummary => {
  if (records.length === 0) return emptyAttendanceSummary();

  let approvedHours = 0;
  let pendingHours = 0;
  let inProgressCount = 0;
  let rejectedCount = 0;
  let hasMissingCheckOut = false;
  const attendedDates = new Set<string>();

  records.forEach((rec) => {
    if (rec.isInProgress || (rec.checkInTime && !rec.checkOutTime)) {
      inProgressCount += 1;
      hasMissingCheckOut = true;
    }
    if (rec.approvalStatus === 'REJECTED') {
      rejectedCount += 1;
    }
    if (rec.workingHours !== null && rec.workingHours !== undefined) {
      if (rec.approvalStatus === 'APPROVED') {
        approvedHours += rec.workingHours;
      } else if (rec.approvalStatus !== 'REJECTED') {
        pendingHours += rec.workingHours;
      }
    }
    if (['PRESENT', 'HALF_DAY', 'WORK_FROM_HOME', 'APPROVED', 'PENDING', 'MARKED'].includes(rec.attendanceType) || rec.checkInTime) {
      if (rec.approvalStatus !== 'REJECTED') {
        attendedDates.add(rec.date);
      }
    }
  });

  approvedHours = roundTwoDecimals(approvedHours);
  pendingHours = roundTwoDecimals(pendingHours);
  const totalWorkingHours = roundTwoDecimals(approvedHours + pendingHours);

  const sortedByCheckIn = [...records].sort((a, b) => a.date.localeCompare(b.date));
  const firstCheckIn = sortedByCheckIn.find((r) => r.checkInTime)?.checkInTime || null;
  const lastCheckOut = [...sortedByCheckIn].reverse().find((r) => r.checkOutTime)?.checkOutTime || null;

  const latest = sortedByCheckIn[sortedByCheckIn.length - 1];

  return {
    totalWorkingHours,
    approvedHours,
    pendingHours,
    totalWorkingHoursFormatted: formatHoursMinutes(totalWorkingHours),
    approvedHoursFormatted: formatHoursMinutes(approvedHours),
    pendingHoursFormatted: formatHoursMinutes(pendingHours),
    daysAttended: attendedDates.size,
    inProgressCount,
    rejectedCount,
    primaryStatus: latest?.attendanceType || latest?.status || 'PRESENT',
    primaryApprovalStatus: latest?.approvalStatus || 'APPROVED',
    firstCheckIn,
    lastCheckOut,
    hasMissingCheckOut,
    dayRecords: records,
  };
};

/**
 * Consolidates atomic actions committed in the same transaction window
 * (e.g. a single Lead Update that updated fields + stage + remark, or a Call Outcome
 * that simultaneously moved stage/substage) without merging distinct user actions.
 */
export const groupCorrelatedTimelineEvents = (events: ActivityTimelineItem[]): ActivityTimelineItem[] => {
  const sorted = [...events].sort(
    (a, b) => new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime(),
  );

  const result: ActivityTimelineItem[] = [];
  const consumed = new Set<number>();

  const WINDOW_MS = 1500;

  for (let i = 0; i < sorted.length; i++) {
    if (consumed.has(i)) continue;
    const base = { ...sorted[i], sourceEventIds: [...sorted[i].sourceEventIds] };

    // Only correlate lead-scoped mutation events by the same actor within 1.5 seconds
    if (
      base.leadId &&
      ['CALL_RECORDED', 'LEAD_UPDATED', 'STAGE_CHANGED', 'CONVERSION'].includes(base.category)
    ) {
      const baseMs = new Date(base.timestamp).getTime();

      for (let j = i + 1; j < sorted.length; j++) {
        if (consumed.has(j)) continue;
        const next = sorted[j];
        const diffMs = Math.abs(new Date(next.timestamp).getTime() - baseMs);
        if (diffMs > WINDOW_MS) break;

        if (next.leadId !== base.leadId || next.actorId !== base.actorId) continue;

        if (
          base.category === 'CALL_RECORDED' &&
          (next.category === 'STAGE_CHANGED' ||
            next.category === 'CONVERSION' ||
            next.category === 'REMARK_ADDED')
        ) {
          consumed.add(j);
          base.sourceEventIds.push(...next.sourceEventIds);
          if (next.fromValue && next.toValue) {
            base.fromValue = next.fromValue;
            base.toValue = next.toValue;
          }
          if (next.remarkOrNote && !base.remarkOrNote) {
            base.remarkOrNote = next.remarkOrNote;
          }
          continue;
        }

        if (
          (base.category === 'LEAD_UPDATED' || base.category === 'STAGE_CHANGED' || base.category === 'CONVERSION') &&
          (next.category === 'LEAD_UPDATED' ||
            next.category === 'STAGE_CHANGED' ||
            next.category === 'CONVERSION' ||
            next.category === 'REMARK_ADDED' ||
            next.category === 'ASSIGNMENT_CHANGED')
        ) {
          consumed.add(j);
          base.sourceEventIds.push(...next.sourceEventIds);

          if (next.category === 'CONVERSION') {
            base.category = 'CONVERSION';
            base.title = next.title;
            base.fromValue = next.fromValue;
            base.toValue = next.toValue;
          } else if (next.category === 'STAGE_CHANGED' && base.category === 'LEAD_UPDATED') {
            base.category = 'STAGE_CHANGED';
            base.title = next.title;
            base.fromValue = next.fromValue;
            base.toValue = next.toValue;
          } else if (next.fromValue && next.toValue && !base.fromValue) {
            base.fromValue = next.fromValue;
            base.toValue = next.toValue;
          }

          if (next.changes && next.changes.length > 0) {
            const existingKeys = new Set((base.changes || []).map((c) => c.fieldKey));
            const merged = [...(base.changes || [])];
            next.changes.forEach((c) => {
              if (!existingKeys.has(c.fieldKey)) {
                merged.push(c);
                existingKeys.add(c.fieldKey);
              }
            });
            base.changes = merged;
          }

          if (next.remarkOrNote && !base.remarkOrNote) {
            base.remarkOrNote = next.remarkOrNote;
          }
        }
      }
    }

    result.push(base);
  }

  // Return newest first for executive report reading
  return result.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
};

/**
 * Computes the complete, timezone-accurate, actor-attributed Employee Activity & Performance Summary
 * across Working Hours, Follow-Up Performance, Lead Activity, Call Performance, and Timeline.
 */
export const getEmployeeActivitySummary = async (
  filters: EmployeeSummaryFilters,
  actor?: SummaryActor,
): Promise<EmployeeActivitySummaryResponse> => {
  const rawPage = filters.timelinePage as unknown;
  const parsedPage =
    rawPage === undefined || rawPage === null || String(rawPage).trim() === ''
      ? 1
      : Number(rawPage);
  if (!Number.isFinite(parsedPage) || parsedPage < 1 || !Number.isInteger(parsedPage)) {
    const err: any = new Error('Invalid timelinePage parameter: must be a positive integer');
    err.statusCode = 400;
    throw err;
  }

  const rawLimit = filters.timelineLimit as unknown;
  const parsedLimit =
    rawLimit === undefined || rawLimit === null || String(rawLimit).trim() === ''
      ? 50
      : Number(rawLimit);
  if (!Number.isFinite(parsedLimit) || parsedLimit < 1 || !Number.isInteger(parsedLimit)) {
    const err: any = new Error('Invalid timelineLimit parameter: must be a positive integer');
    err.statusCode = 400;
    throw err;
  }
  const boundedLimit = Math.min(200, Math.max(1, parsedLimit));

  const bounds = await getWorkspaceDateBounds(
    filters.workspaceId,
    filters.startDate || moment().format('YYYY-MM-DD'),
    filters.endDate || filters.startDate || moment().format('YYYY-MM-DD'),
  );
  const timeZone = bounds.timeZone;
  const startStr = bounds.startStr || moment().tz(timeZone).format('YYYY-MM-DD');
  const endStr = bounds.endStr || startStr;

  const startMoment = moment.tz(startStr, 'YYYY-MM-DD', true, timeZone).startOf('day');
  const endMoment = moment.tz(endStr, 'YYYY-MM-DD', true, timeZone).add(1, 'day').startOf('day');
  const gteDate = bounds.gte || startMoment.toDate();
  const ltDate = bounds.lt || endMoment.toDate();
  const dateFilter = { gte: gteDate, lt: ltDate };

  const startDbDate = new Date(`${startStr}T00:00:00.000Z`);
  const endDbDate = new Date(`${endStr}T00:00:00.000Z`);

  const canViewRevenue = await canActorViewTotalRevenue(actor);

  // Resolve actor's permitted employees intersected with selected user/office/dept/role/supervisor filters
  const userFilter = await resolveSummaryEffectiveUserFilter(filters, actor);
  const scopedIds = extractResolvedIds(userFilter);

  const userWhere: any = {
    workspaceId: filters.workspaceId,
    deletedAt: null,
  };
  if (scopedIds !== null) {
    userWhere.id = { in: scopedIds };
  }

  const targetUsers: any[] = await db.user.findMany({
    where: userWhere,
    select: {
      id: true,
      name: true,
      username: true,
      email: true,
      role: { select: { id: true, name: true } },
      department: { select: { id: true, name: true } },
      office: { select: { id: true, name: true } },
    },
    orderBy: { name: 'asc' },
  });

  const targetUserIds = targetUsers.map((u) => u.id);
  const userMap = new Map<string, any>(targetUsers.map((u) => [u.id, u]));

  const normalizedExplicitUserIds = (Array.isArray(filters.userId)
    ? filters.userId
    : typeof filters.userId === 'string'
      ? filters.userId.split(',')
      : []
  )
    .map((v) => String(v ?? '').trim())
    .filter((v) => {
      const lower = v.toLowerCase();
      return Boolean(v) && lower !== 'all' && lower !== 'all_users' && lower !== 'null' && lower !== 'undefined';
    });
  const explicitCount = normalizedExplicitUserIds.length;
  const userMode: 'single' | 'multiple' | 'all' =
    explicitCount === 1 || (explicitCount === 0 && targetUserIds.length === 1)
      ? 'single'
      : explicitCount > 1
        ? 'multiple'
        : 'all';

  const diffDays = Math.max(1, endMoment.diff(startMoment, 'days'));
  const periodMeta = {
    startDate: startStr,
    endDate: endStr,
    timeZone,
    isMultiDay: diffDays > 1,
    totalDays: diffDays,
  };

  if (targetUserIds.length === 0) {
    return {
      period: periodMeta,
      scope: { userMode, selectedUserCount: 0, canViewRevenue },
      combined: {
        attendance: emptyAttendanceSummary(),
        followups: emptyFollowupSummary(),
        leadActivity: emptyLeadActivitySummary(canViewRevenue),
        calls: emptyCallSummary(),
      },
      employees: [],
      timeline: {
        items: [],
        total: 0,
        page: parsedPage,
        limit: boundedLimit,
        totalPages: 1,
      },
    };
  }

  // Lead visibility scope (controls clickable links / visibility where applicable)
  let leadVisibleScope: string[] | 'ALL' = 'ALL';
  if (actor) {
    leadVisibleScope = await resolveVisibleLeadUserScope(filters.workspaceId, {
      id: actor.id,
      roleId: actor.roleId ?? null,
      role: typeof actor.role === 'string' ? { name: actor.role } : actor.role ?? null,
    });
  }
  const canActorOpenLead = (lead: any): boolean => {
    if (!lead || lead.deletedAt) return false;
    if (leadVisibleScope === 'ALL') return true;
    const allowedSet = new Set(leadVisibleScope);
    return allowedSet.has(lead.assignedToId) || allowedSet.has(lead.createdById);
  };

  // Optional Lead-specific filters (apply strictly to lead/call records, NEVER to attendance)
  const leadSourceFilter = filters.leadSource?.trim() || undefined;
  const leadStageFilter = filters.leadStage?.trim() || undefined;
  const normalizedSubstageIds = Array.isArray(filters.substageIds)
    ? filters.substageIds.map((s) => String(s).trim()).filter(Boolean)
    : typeof filters.substageIds === 'string'
      ? String(filters.substageIds)
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : [];
  const matchesLeadFilter = (lead?: any): boolean => {
    if (!leadSourceFilter && !leadStageFilter) return true;
    if (!lead) return false;
    if (leadSourceFilter && lead.sourceId !== leadSourceFilter) return false;
    if (leadStageFilter && lead.stageId !== leadStageFilter) return false;
    return true;
  };

  // Fetch all authoritative sources concurrently (zero N+1 queries)
  const [
    attendanceRecords,
    scheduledFollowups,
    completedFollowups,
    extensionLogs,
    overdueFollowups,
    followupsCreated,
    createdLeads,
    updateAuditLogs,
    fieldEditHistories,
    amountHistories,
    stageHistories,
    lobLogs,
    stageApprovalsRequested,
    stageApprovalsDecided,
    leadRemarks,
    bulkAssignActivities,
    callOutcomes,
    callSessionsCount,
    revenueTransactions,
    allStages,
    allSources,
    dynamicFields,
    workspaceUsers,
  ] = await Promise.all([
    // 1. Attendance
    db.attendanceRecord.findMany({
      where: {
        workspaceId: filters.workspaceId,
        userId: { in: targetUserIds },
        OR: [
          { date: { gte: startDbDate, lte: endDbDate } },
          {
            checkInTime: { lt: ltDate },
            checkOutTime: { gte: gteDate },
          },
        ],
      },
      orderBy: [{ date: 'asc' }, { checkInTime: 'asc' }],
    }),
    // 2. Follow-ups due / scheduled in period
    db.followUp.findMany({
      where: {
        workspaceId: filters.workspaceId,
        userId: { in: targetUserIds },
        scheduledAt: dateFilter,
      },
      select: { id: true, userId: true, status: true, scheduledAt: true },
    }),
    // 3. Follow-ups completed in period
    db.followUp.findMany({
      where: {
        workspaceId: filters.workspaceId,
        userId: { in: targetUserIds },
        status: 'COMPLETED',
        completedAt: dateFilter,
      },
      include: {
        lead: { select: { id: true, name: true, sourceId: true, stageId: true, assignedToId: true, createdById: true, deletedAt: true } },
        user: { select: { id: true, name: true, username: true, email: true } },
      },
      orderBy: { completedAt: 'desc' },
    }),
    // 4. Follow-up extensions actually performed in period (attributed to snoozedById!)
    db.followupActivityLog.findMany({
      where: {
        workspaceId: filters.workspaceId,
        snoozedById: { in: targetUserIds },
        snoozedAt: dateFilter,
      },
      include: {
        followUp: {
          select: {
            id: true,
            type: true,
            leadId: true,
            lead: { select: { id: true, name: true, sourceId: true, stageId: true, assignedToId: true, createdById: true, deletedAt: true } },
          },
        },
        snoozedByUser: { select: { id: true, name: true, username: true, email: true } },
      },
      orderBy: { snoozedAt: 'desc' },
    }),
    // 5. Overdue pending backlog as of end of period
    db.followUp.findMany({
      where: {
        workspaceId: filters.workspaceId,
        userId: { in: targetUserIds },
        status: 'PENDING',
        isOverdue: true,
        scheduledAt: { lt: ltDate },
      },
      select: { id: true, userId: true },
    }),
    // 6. Follow-ups created in period (including notes added at creation)
    db.followUp.findMany({
      where: {
        workspaceId: filters.workspaceId,
        userId: { in: targetUserIds },
        createdAt: dateFilter,
      },
      include: {
        lead: { select: { id: true, name: true, assignedToId: true, createdById: true, deletedAt: true } },
        user: { select: { id: true, name: true, username: true, email: true } },
      },
    }),
    // 7. Leads created by selected users in period
    db.lead.findMany({
      where: {
        workspaceId: filters.workspaceId,
        deletedAt: null,
        createdById: { in: targetUserIds },
        createdAt: dateFilter,
        ...(leadSourceFilter ? { sourceId: leadSourceFilter } : {}),
        ...(leadStageFilter ? { stageId: leadStageFilter } : {}),
      },
      include: {
        source: { select: { id: true, name: true } },
        stage: { select: { id: true, name: true, isClosed: true, isLOB: true } },
        createdBy: { select: { id: true, name: true, username: true, email: true } },
      },
      orderBy: { createdAt: 'desc' },
    }),
    // 8. Audited Lead field edits from AuditLog (LEAD_UPDATED / LEAD_ASSIGNED)
    db.auditLog.findMany({
      where: {
        workspaceId: filters.workspaceId,
        entityType: 'Lead',
        action: { in: ['LEAD_UPDATED', 'LEAD_ASSIGNED'] },
        userId: { in: targetUserIds },
        createdAt: dateFilter,
      },
      orderBy: { createdAt: 'desc' },
    }),
    // 9. LeadFieldEditHistory (tracks fields enabled in FieldHighlightConfig)
    db.leadFieldEditHistory.findMany({
      where: {
        changedById: { in: targetUserIds },
        changedAt: dateFilter,
        lead: { workspaceId: filters.workspaceId },
      },
      include: {
        lead: { select: { id: true, name: true, sourceId: true, stageId: true, assignedToId: true, createdById: true, deletedAt: true } },
      },
      orderBy: { changedAt: 'desc' },
    }),
    // 10. LeadTotalAmountHistory (model stores createdAt, not changedAt)
    db.leadTotalAmountHistory.findMany({
      where: {
        changedById: { in: targetUserIds },
        createdAt: dateFilter,
        lead: { workspaceId: filters.workspaceId },
      },
      include: {
        lead: { select: { id: true, name: true, sourceId: true, stageId: true, assignedToId: true, createdById: true, deletedAt: true } },
      },
      orderBy: { createdAt: 'desc' },
    }),
    // 11. LeadStageHistory (actual stage transitions attributed to changedById!)
    db.leadStageHistory.findMany({
      where: {
        workspaceId: filters.workspaceId,
        changedById: { in: targetUserIds },
        changedAt: dateFilter,
      },
      include: {
        lead: { select: { id: true, name: true, sourceId: true, stageId: true, assignedToId: true, createdById: true, deletedAt: true } },
      },
      orderBy: { changedAt: 'desc' },
    }),
    // 12. LeadLOBLog
    db.leadLOBLog.findMany({
      where: {
        workspaceId: filters.workspaceId,
        changedById: { in: targetUserIds },
        changedAt: dateFilter,
      },
      include: {
        reason: { select: { name: true } },
        lead: { select: { id: true, name: true, sourceId: true, stageId: true, assignedToId: true, createdById: true, deletedAt: true } },
      },
      orderBy: { changedAt: 'desc' },
    }),
    // 13. Stage Approval Requests created in period
    db.leadStageApproval.findMany({
      where: {
        workspaceId: filters.workspaceId,
        requestedById: { in: targetUserIds },
        createdAt: dateFilter,
      },
      include: {
        lead: { select: { id: true, name: true, sourceId: true, stageId: true, assignedToId: true, createdById: true, deletedAt: true } },
        fromStage: { select: { id: true, name: true } },
        toStage: { select: { id: true, name: true } },
        requestedBy: { select: { id: true, name: true, username: true, email: true } },
      },
      orderBy: { createdAt: 'desc' },
    }),
    // 14. Stage Approval Decisions performed by actor in period
    db.leadStageApproval.findMany({
      where: {
        workspaceId: filters.workspaceId,
        approvedById: { in: targetUserIds },
        approvedAt: dateFilter,
        status: { in: ['APPROVED', 'DENIED'] },
      },
      include: {
        lead: { select: { id: true, name: true, sourceId: true, stageId: true, assignedToId: true, createdById: true, deletedAt: true } },
        fromStage: { select: { id: true, name: true } },
        toStage: { select: { id: true, name: true } },
        approvedBy: { select: { id: true, name: true, username: true, email: true } },
      },
      orderBy: { approvedAt: 'desc' },
    }),
    // 15. LeadRemarks added in period
    db.leadRemark.findMany({
      where: {
        workspaceId: filters.workspaceId,
        createdById: { in: targetUserIds },
        createdAt: dateFilter,
      },
      include: {
        lead: { select: { id: true, name: true, sourceId: true, stageId: true, assignedToId: true, createdById: true, deletedAt: true } },
        createdBy: { select: { id: true, name: true, username: true, email: true } },
      },
      orderBy: { createdAt: 'desc' },
    }),
    // 16. Bulk assign lead activity
    db.leadActivity.findMany({
      where: {
        workspaceId: filters.workspaceId,
        action: { in: ['BULK_ASSIGN', 'BULK_ASSIGNED'] },
        performedById: { in: targetUserIds },
        createdAt: dateFilter,
      },
      include: {
        lead: { select: { id: true, name: true, sourceId: true, stageId: true, assignedToId: true, createdById: true, deletedAt: true } },
        performedBy: { select: { id: true, name: true, username: true, email: true } },
      },
      orderBy: { createdAt: 'desc' },
    }),
    // 17. Call Outcomes in period
    db.leadCallOutcome.findMany({
      where: {
        workspaceId: filters.workspaceId,
        userId: { in: targetUserIds },
        submittedAt: dateFilter,
        ...(normalizedSubstageIds.length > 0 ? { substageId: { in: normalizedSubstageIds } } : {}),
        ...(leadStageFilter ? { targetStageId: leadStageFilter } : {}),
      },
      include: {
        lead: { select: { id: true, name: true, sourceId: true, stageId: true, assignedToId: true, createdById: true, deletedAt: true } },
        user: { select: { id: true, name: true, username: true, email: true } },
        substage: { select: { id: true, name: true } },
        previousStage: { select: { id: true, name: true } },
        targetStage: { select: { id: true, name: true } },
        callSession: { select: { id: true, localCallDate: true, duration: true, recordingDuration: true, direction: true, provider: true } },
      },
      orderBy: { submittedAt: 'desc' },
    }),
    // 18. Call Sessions initiated in period (fallback if call recorded without outcome)
    db.leadCallSession.findMany({
      where: {
        workspaceId: filters.workspaceId,
        initiatedById: { in: targetUserIds },
        initiatedAt: dateFilter,
      },
      select: { id: true, initiatedById: true, leadId: true, localCallDate: true },
    }),
    // 19. Revenue transactions (only used if canViewRevenue)
    canViewRevenue
      ? db.revenueTransaction.findMany({
          where: {
            workspaceId: filters.workspaceId,
            userId: { in: targetUserIds },
            createdAt: dateFilter,
          },
          select: { id: true, userId: true, leadId: true, amount: true },
        })
      : Promise.resolve([]),
    // Metadata maps to resolve IDs to readable labels
    db.leadStage.findMany({ where: { workspaceId: filters.workspaceId }, select: { id: true, name: true, isClosed: true, isLOB: true } }),
    db.leadSource.findMany({ where: { workspaceId: filters.workspaceId }, select: { id: true, name: true } }),
    db.leadDynamicField.findMany({ where: { workspaceId: filters.workspaceId }, select: { id: true, name: true } }),
    db.user.findMany({ where: { workspaceId: filters.workspaceId }, select: { id: true, name: true, username: true, email: true } }),
  ]);

  // Build metadata lookup maps
  const stageMap = new Map<string, any>(allStages.map((s: any) => [s.id, s]));
  const sourceMap = new Map<string, string>(allSources.map((s: any) => [s.id, s.name]));
  const dynamicFieldMap = new Map<string, string>(dynamicFields.map((f: any) => [f.id, f.name]));
  const allUserNameMap = new Map<string, string>(
    workspaceUsers.map((u: any) => [u.id, resolveDisplayName(u)]),
  );

  // Batch-load leads referenced only in AuditLog (to get lead name & check lead filters)
  const auditLeadIds = Array.from(
    new Set(updateAuditLogs.map((l: any) => l.entityId).filter(Boolean)),
  ) as string[];
  const auditLeads =
    auditLeadIds.length > 0
      ? await db.lead.findMany({
          where: { id: { in: auditLeadIds }, workspaceId: filters.workspaceId },
          select: { id: true, name: true, sourceId: true, stageId: true, assignedToId: true, createdById: true, deletedAt: true },
        })
      : [];
  const auditLeadMap = new Map<string, any>(auditLeads.map((l: any) => [l.id, l]));

  const resolveFieldLabel = (key: string): string =>
    STANDARD_FIELD_LABELS[key] || dynamicFieldMap.get(key) || key;

  const formatFieldValue = (key: string, val: any): string | null => {
    if (val === null || val === undefined || val === '') return null;
    const str = String(val).trim();
    if (!str) return null;
    if (key === 'stageId') return stageMap.get(str)?.name || str;
    if (key === 'sourceId') return sourceMap.get(str) || str;
    if (key === 'assignedToId') return allUserNameMap.get(str) || str;
    if (key === 'nextFollowUpAt') {
      const m = moment(str).tz(timeZone);
      return m.isValid() ? m.format('DD MMM YYYY, hh:mm A') : str;
    }
    if (key === 'isClosed') return str === 'true' ? 'Closed' : 'Open';
    return str;
  };

  // Per-employee accumulators
  const empAttendanceMap = new Map<string, WorkingHoursDayRecord[]>();
  const empFollowupMap = new Map<string, EmployeeFollowupSummary>();
  const empLeadStatsMap = new Map<string, EmployeeLeadActivitySummary>();
  const empEditedLeadSets = new Map<string, Set<string>>();
  const combinedEditedLeads = new Set<string>();
  const empCallMap = new Map<string, EmployeeCallPerformanceSummary>();
  const empCallUniqueKeys = new Map<string, Set<string>>();
  const combinedCallUniqueKeys = new Set<string>();

  targetUserIds.forEach((uid) => {
    empAttendanceMap.set(uid, []);
    empFollowupMap.set(uid, emptyFollowupSummary());
    empLeadStatsMap.set(uid, emptyLeadActivitySummary(canViewRevenue));
    empEditedLeadSets.set(uid, new Set<string>());
    empCallMap.set(uid, emptyCallSummary());
    empCallUniqueKeys.set(uid, new Set<string>());
  });

  const timelineEvents: ActivityTimelineItem[] = [];
  const makeTimelineBase = (ts: Date | string, actorId: string) => {
    const m = moment(ts).tz(timeZone);
    const iso = m.isValid() ? m.toDate().toISOString() : new Date().toISOString();
    const actorUser = userMap.get(actorId);
    return {
      timestamp: iso,
      formattedTime: m.isValid() ? m.format('hh:mm A') : '—',
      formattedDate: m.isValid() ? m.format('DD MMM YYYY') : '—',
      localDateKey: m.isValid() ? m.format('YYYY-MM-DD') : startStr,
      actorId,
      actorName: actorUser ? resolveDisplayName(actorUser) : allUserNameMap.get(actorId) || 'Unknown User',
    };
  };

  // ---------------------------------------------------------------------------
  // A. Process Attendance & Working Hours (authoritative AttendanceRecord)
  // ---------------------------------------------------------------------------
  const seenAttendanceIds = new Set<string>();
  attendanceRecords.forEach((rec: any) => {
    if (seenAttendanceIds.has(rec.id)) return;
    seenAttendanceIds.add(rec.id);

    const dateStr = rec.date ? new Date(rec.date).toISOString().slice(0, 10) : startStr;
    const formattedDate = new Intl.DateTimeFormat('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(new Date(`${dateStr}T00:00:00.000Z`));

    const checkInFormatted = rec.checkInTime ? formatTimeInTimezone(rec.checkInTime, timeZone) : null;
    const checkOutFormatted = rec.checkOutTime ? formatTimeInTimezone(rec.checkOutTime, timeZone) : null;
    const isInProgress = Boolean(rec.checkInTime && !rec.checkOutTime && !rec.checkoutCompleted);
    const hours = calculateAttendanceHoursInRange(rec, gteDate, ltDate, startStr, endStr);

    const dayRec: WorkingHoursDayRecord = {
      id: rec.id,
      date: dateStr,
      formattedDate,
      checkInTime: checkInFormatted,
      checkOutTime: checkOutFormatted,
      workingHours: hours,
      workingHoursFormatted: isInProgress ? 'In Progress' : formatHoursMinutes(hours),
      attendanceType: rec.attendanceType || 'PRESENT',
      status: rec.status || 'MARKED',
      approvalStatus: rec.approvalStatus || 'PENDING',
      lateMinutes: Number(rec.lateMinutes || 0),
      isHoliday: Boolean(rec.isHoliday),
      holidayName: rec.holidayName || null,
      isInProgress,
    };

    const list = empAttendanceMap.get(rec.userId);
    if (list) list.push(dayRec);

    // Emit check-in / check-out timeline events strictly inside [gteDate, ltDate)
    if (rec.checkInTime && new Date(rec.checkInTime) >= gteDate && new Date(rec.checkInTime) < ltDate) {
      timelineEvents.push({
        id: `att-in-${rec.id}`,
        sourceEventIds: [`att-in-${rec.id}`],
        ...makeTimelineBase(rec.checkInTime, rec.userId),
        category: 'ATTENDANCE',
        title: 'Checked In',
        leadId: null,
        leadName: null,
        canOpenLead: false,
        remarkOrNote: `${rec.attendanceType || 'PRESENT'}${rec.lateMinutes > 0 ? ` (${rec.lateMinutes}m late)` : ''}`,
      });
    }
    if (rec.checkOutTime && new Date(rec.checkOutTime) >= gteDate && new Date(rec.checkOutTime) < ltDate) {
      timelineEvents.push({
        id: `att-out-${rec.id}`,
        sourceEventIds: [`att-out-${rec.id}`],
        ...makeTimelineBase(rec.checkOutTime, rec.userId),
        category: 'ATTENDANCE',
        title: 'Checked Out',
        leadId: null,
        leadName: null,
        canOpenLead: false,
        remarkOrNote: `Working hours: ${formatHoursMinutes(hours)}`,
      });
    }
  });

  // ---------------------------------------------------------------------------
  // B. Process Follow-Ups (Strict period timestamps & actor attribution)
  // ---------------------------------------------------------------------------
  scheduledFollowups.forEach((f: any) => {
    const stats = empFollowupMap.get(f.userId);
    if (!stats) return;
    stats.dueInPeriod += 1;
    if (f.status === 'MISSED') stats.missed += 1;
  });

  overdueFollowups.forEach((f: any) => {
    const stats = empFollowupMap.get(f.userId);
    if (!stats) return;
    stats.overdueBacklog += 1;
  });

  followupsCreated.forEach((f: any) => {
    const stats = empFollowupMap.get(f.userId);
    if (!stats) return;
    stats.createdInPeriod += 1;
    if (f.description?.trim()) {
      stats.notesInPeriod.push({
        id: `fu-create-${f.id}`,
        leadId: f.leadId,
        leadName: f.lead?.name || 'Unknown Lead',
        note: f.description.trim(),
        createdAt: new Date(f.createdAt).toISOString(),
        addedById: f.userId,
        addedByName: resolveDisplayName(f.user),
      });
    }
  });

  completedFollowups.forEach((f: any) => {
    const stats = empFollowupMap.get(f.userId);
    if (!stats || !f.completedAt) return;
    stats.completed += 1;

    const actorName = resolveDisplayName(f.user);
    const completionNote = f.completionDescription?.trim() || null;

    stats.completedItems.push({
      id: f.id,
      leadId: f.leadId,
      leadName: f.lead?.name || 'Unknown Lead',
      followupType: String(f.type || 'CALL').replace(/_/g, ' '),
      scheduledAt: f.scheduledAt && !Number.isNaN(new Date(f.scheduledAt).getTime()) ? new Date(f.scheduledAt).toISOString() : '',
      completedAt: new Date(f.completedAt).toISOString(),
      completionNote,
      completedById: f.userId,
      completedByName: actorName,
    });

    if (completionNote) {
      stats.notesInPeriod.push({
        id: `fu-comp-${f.id}`,
        leadId: f.leadId,
        leadName: f.lead?.name || 'Unknown Lead',
        note: completionNote,
        createdAt: new Date(f.completedAt).toISOString(),
        addedById: f.userId,
        addedByName: actorName,
      });
    }

    timelineEvents.push({
      id: `followup-completed-${f.id}`,
      sourceEventIds: [`followup-completed-${f.id}`],
      ...makeTimelineBase(f.completedAt, f.userId),
      category: 'FOLLOWUP_COMPLETED',
      title: 'Follow-Up Completed',
      leadId: f.leadId,
      leadName: f.lead?.name || 'Unknown Lead',
      canOpenLead: canActorOpenLead(f.lead),
      remarkOrNote: completionNote,
      metadata: {
        followUpType: String(f.type || 'CALL').replace(/_/g, ' '),
        scheduledAt: f.scheduledAt && moment(f.scheduledAt).isValid() ? moment(f.scheduledAt).tz(timeZone).format('DD MMM YYYY, hh:mm A') : 'Not recorded',
        completedAt: moment(f.completedAt).tz(timeZone).format('DD MMM YYYY, hh:mm A'),
      },
    });
  });

  extensionLogs.forEach((log: any) => {
    const actorId = log.snoozedById;
    const stats = empFollowupMap.get(actorId);
    if (!stats) return;
    stats.extended += 1;

    const actorName = resolveDisplayName(log.snoozedByUser);
    const leadObj = log.followUp?.lead;
    const leadId = log.followUp?.leadId || null;
    const leadName = leadObj?.name || 'Unknown Lead';
    const noteText = log.recentDescription?.trim() || null;
    const prevDate = log.previousFollowupDate ?? log.previousDate ?? null;
    const prevFormatted = prevDate ? moment(prevDate).tz(timeZone).format('DD MMM YYYY, hh:mm A') : '—';
    const newFormatted = log.newFollowupDate
      ? moment(log.newFollowupDate).tz(timeZone).format('DD MMM YYYY, hh:mm A')
      : '—';

    stats.extendedItems.push({
      id: log.id,
      followUpId: log.followUpId,
      leadId: leadId || '',
      leadName,
      followupType: String(log.followUp?.type || 'CALL').replace(/_/g, ' '),
      previousDueAt: prevDate ? new Date(prevDate).toISOString() : '',
      newDueAt: log.newFollowupDate ? new Date(log.newFollowupDate).toISOString() : '',
      extendedAt: new Date(log.snoozedAt).toISOString(),
      reason: log.extensionReasonName || null,
      note: noteText,
      extendedById: actorId,
      extendedByName: actorName,
    });

    if (noteText) {
      stats.notesInPeriod.push({
        id: `fu-ext-${log.id}`,
        leadId: leadId || '',
        leadName,
        note: noteText,
        createdAt: new Date(log.snoozedAt).toISOString(),
        addedById: actorId,
        addedByName: actorName,
      });
    }

    timelineEvents.push({
      id: `followup-extended-${log.id}`,
      sourceEventIds: [`followup-extended-${log.id}`],
      ...makeTimelineBase(log.snoozedAt, actorId),
      category: 'FOLLOWUP_EXTENDED',
      title: 'Follow-Up Extended',
      leadId,
      leadName,
      canOpenLead: canActorOpenLead(leadObj),
      fromValue: prevFormatted,
      toValue: newFormatted,
      remarkOrNote: noteText,
      metadata: {
        followUpType: String(log.followUp?.type || 'CALL').replace(/_/g, ' '),
        extensionReason: log.extensionReasonName || null,
      },
    });
  });

  // ---------------------------------------------------------------------------
  // C. Process Lead Creation, Stage Changes, Conversions, LOB, Edits & Remarks
  // ---------------------------------------------------------------------------
  createdLeads.forEach((lead: any) => {
    const stats = empLeadStatsMap.get(lead.createdById);
    if (!stats) return;
    stats.leadsCreated += 1;

    timelineEvents.push({
      id: `lead-created-${lead.id}`,
      sourceEventIds: [`lead-created-${lead.id}`],
      ...makeTimelineBase(lead.createdAt, lead.createdById),
      category: 'LEAD_CREATED',
      title: 'Lead Created',
      leadId: lead.id,
      leadName: lead.name,
      canOpenLead: canActorOpenLead(lead),
      metadata: {
        sourceName: lead.source?.name || 'Direct',
        initialStageName: lead.stage?.name || 'New',
      },
    });
  });

  // Track stage changes from LeadStageHistory
  const stageChangeLeadTimeSet = new Set<string>();
  const lobStageHistoryLeadTimeSet = new Set<string>();

  stageHistories.forEach((hist: any) => {
    if (!matchesLeadFilter(hist.lead)) return;
    const stats = empLeadStatsMap.get(hist.changedById);
    if (!stats) return;

    const toStage = hist.toStageId ? stageMap.get(hist.toStageId) : null;
    const isConversion = Boolean(toStage?.isClosed && !toStage?.isLOB && hist.fromStageId !== hist.toStageId);
    const isLob = Boolean(toStage?.isLOB);

    if (hist.fromStageId !== hist.toStageId) {
      stats.stageChangesCount += 1;
    }
    if (isConversion) {
      stats.conversionsCount += 1;
    }

    const secBucket = Math.floor(new Date(hist.changedAt).getTime() / 2000);
    stageChangeLeadTimeSet.add(`${hist.leadId}_${hist.changedById}_${secBucket}`);
    if (isLob) {
      lobStageHistoryLeadTimeSet.add(`${hist.leadId}_${hist.changedById}_${secBucket}`);
    }

    timelineEvents.push({
      id: `stage-${hist.id}`,
      sourceEventIds: [`stage-${hist.id}`],
      ...makeTimelineBase(hist.changedAt, hist.changedById),
      category: isConversion ? 'CONVERSION' : 'STAGE_CHANGED',
      title: isConversion ? 'Lead Converted' : 'Lead Stage Changed',
      leadId: hist.leadId,
      leadName: hist.lead?.name || 'Unknown Lead',
      canOpenLead: canActorOpenLead(hist.lead),
      fromValue: hist.fromStageName || (hist.fromStageId ? stageMap.get(hist.fromStageId)?.name : null) || 'Not recorded',
      toValue: hist.toStageName || toStage?.name || 'Not recorded',
    });
  });

  lobLogs.forEach((lob: any) => {
    if (!matchesLeadFilter(lob.lead)) return;
    const stats = empLeadStatsMap.get(lob.changedById);
    if (!stats) return;
    stats.lobMovementsCount += 1;

    timelineEvents.push({
      id: `lob-${lob.id}`,
      sourceEventIds: [`lob-${lob.id}`],
      ...makeTimelineBase(lob.changedAt, lob.changedById),
      category: 'LOB_MOVED',
      title: 'Lead Moved to LOB',
      leadId: lob.leadId,
      leadName: lob.lead?.name || 'Unknown Lead',
      canOpenLead: canActorOpenLead(lob.lead),
      fromValue: lob.previousStageName || 'Pipeline',
      toValue: lob.reason?.name || 'Loss of Business',
      remarkOrNote: lob.remarks || null,
    });
  });

  stageApprovalsRequested.forEach((app: any) => {
    if (!matchesLeadFilter(app.lead)) return;
    const stats = empLeadStatsMap.get(app.requestedById);
    if (!stats) return;
    stats.approvalsRequestedCount += 1;

    timelineEvents.push({
      id: `approval-req-${app.id}`,
      sourceEventIds: [`approval-req-${app.id}`],
      ...makeTimelineBase(app.createdAt, app.requestedById),
      category: 'APPROVAL_EVENT',
      title: 'Stage Approval Requested',
      leadId: app.leadId,
      leadName: app.lead?.name || 'Unknown Lead',
      canOpenLead: canActorOpenLead(app.lead),
      fromValue: app.fromStage?.name || 'Current',
      toValue: app.toStage?.name || 'Target',
      remarkOrNote: app.comment || null,
      metadata: { approvalStatus: app.status },
    });
  });

  stageApprovalsDecided.forEach((app: any) => {
    if (!app.approvedById || !app.approvedAt || !matchesLeadFilter(app.lead)) return;
    const stats = empLeadStatsMap.get(app.approvedById);
    if (!stats) return;
    stats.approvalsDecidedCount += 1;

    timelineEvents.push({
      id: `approval-dec-${app.id}`,
      sourceEventIds: [`approval-dec-${app.id}`],
      ...makeTimelineBase(app.approvedAt, app.approvedById),
      category: 'APPROVAL_EVENT',
      title: app.status === 'APPROVED' ? 'Stage Approval Approved' : 'Stage Approval Rejected',
      leadId: app.leadId,
      leadName: app.lead?.name || 'Unknown Lead',
      canOpenLead: canActorOpenLead(app.lead),
      fromValue: app.fromStage?.name || null,
      toValue: app.toStage?.name || null,
      remarkOrNote: app.comment || null,
      metadata: { approvalStatus: app.status },
    });
  });

  // Track exact field changes, deduping AuditLog vs LeadFieldEditHistory within 2s
  const seenFieldKeys = new Set<string>();

  const recordLeadEdit = (
    eventId: string,
    actorId: string,
    lead: any,
    timestamp: Date,
    rawChanges: Array<{ fieldKey: string; oldValue: any; newValue: any }>,
    remark?: string | null,
  ) => {
    if (!lead || !matchesLeadFilter(lead)) return;
    const stats = empLeadStatsMap.get(actorId);
    if (!stats) return;

    const secBucket = Math.floor(timestamp.getTime() / 2000);
    const hasStageHistNearby = stageChangeLeadTimeSet.has(`${lead.id}_${actorId}_${secBucket}`);

    const formattedChanges: FieldChangeEntry[] = [];
    rawChanges.forEach((c) => {
      if (!c.fieldKey) return;
      // Avoid duplicating stageId inside Lead Updated card when LeadStageHistory handles it
      if (c.fieldKey === 'stageId' && hasStageHistNearby) return;

      const dedupKey = `${lead.id}_${actorId}_${c.fieldKey}_${secBucket}`;
      if (seenFieldKeys.has(dedupKey)) return;
      seenFieldKeys.add(dedupKey);

      const oldFormatted = formatFieldValue(c.fieldKey, c.oldValue);
      const newFormatted = formatFieldValue(c.fieldKey, c.newValue);
      if (oldFormatted === newFormatted) return;

      formattedChanges.push({
        fieldKey: c.fieldKey,
        fieldLabel: resolveFieldLabel(c.fieldKey),
        oldValue: oldFormatted,
        newValue: newFormatted,
      });

      if (c.fieldKey === 'assignedToId') {
        stats.assignmentActionsCount += 1;
      }
    });

    if (formattedChanges.length === 0) return;

    empEditedLeadSets.get(actorId)?.add(lead.id);
    combinedEditedLeads.add(lead.id);
    stats.fieldChangesCount += formattedChanges.length;

    const isAssignmentOnly =
      formattedChanges.length === 1 && formattedChanges[0].fieldKey === 'assignedToId';

    timelineEvents.push({
      id: eventId,
      sourceEventIds: [eventId],
      ...makeTimelineBase(timestamp, actorId),
      category: isAssignmentOnly ? 'ASSIGNMENT_CHANGED' : 'LEAD_UPDATED',
      title: isAssignmentOnly ? 'Lead Assigned / Reassigned' : 'Lead Details Updated',
      leadId: lead.id,
      leadName: lead.name,
      canOpenLead: canActorOpenLead(lead),
      changes: formattedChanges,
      remarkOrNote: remark || null,
    });
  };

  updateAuditLogs.forEach((log: any) => {
    const lead = auditLeadMap.get(log.entityId);
    const details = (log.details || {}) as any;

    if (log.action === 'LEAD_ASSIGNED') {
      const stats = empLeadStatsMap.get(log.userId);
      if (stats && matchesLeadFilter(lead)) {
        // Avoid double counting if updateLead also logged LEAD_UPDATED within 2s
        const secBucket = Math.floor(new Date(log.createdAt).getTime() / 2000);
        const dedupKey = `${log.entityId}_${log.userId}_assignedToId_${secBucket}`;
        if (!seenFieldKeys.has(dedupKey)) {
          recordLeadEdit(
            `audit-${log.id}`,
            log.userId,
            lead,
            new Date(log.createdAt),
            [{ fieldKey: 'assignedToId', oldValue: null, newValue: details.assignedToId }],
          );
        }
      }
      return;
    }

    const changes = Array.isArray(details.changes) ? details.changes : [];
    recordLeadEdit(`audit-${log.id}`, log.userId, lead, new Date(log.createdAt), changes);
  });

  fieldEditHistories.forEach((hist: any) => {
    recordLeadEdit(
      `fhist-${hist.id}`,
      hist.changedById,
      hist.lead,
      new Date(hist.changedAt),
      [{ fieldKey: hist.fieldKey, oldValue: hist.oldValue, newValue: hist.newValue }],
      hist.reason || null,
    );
  });

  amountHistories.forEach((hist: any) => {
    const histTimestamp = hist.createdAt ?? hist.changedAt;
    if (!histTimestamp || Number.isNaN(new Date(histTimestamp).getTime())) return;
    recordLeadEdit(
      `amt-${hist.id}`,
      hist.changedById,
      hist.lead,
      new Date(histTimestamp),
      [{ fieldKey: 'totalAmount', oldValue: hist.oldAmount, newValue: hist.newAmount }],
      hist.reason || null,
    );
  });

  bulkAssignActivities.forEach((act: any) => {
    if (!act.performedById || !matchesLeadFilter(act.lead)) return;
    const stats = empLeadStatsMap.get(act.performedById);
    if (!stats) return;
    stats.assignmentActionsCount += 1;

    const meta = (act.metadata || {}) as any;
    timelineEvents.push({
      id: `bulk-assign-${act.id}`,
      sourceEventIds: [`bulk-assign-${act.id}`],
      ...makeTimelineBase(act.createdAt, act.performedById),
      category: 'ASSIGNMENT_CHANGED',
      title: 'Lead Assigned (Bulk)',
      leadId: act.leadId,
      leadName: act.lead?.name || 'Unknown Lead',
      canOpenLead: canActorOpenLead(act.lead),
      toValue: meta.assignToName || allUserNameMap.get(meta.assignTo) || 'Assignee',
    });
  });

  leadRemarks.forEach((rem: any) => {
    if (!matchesLeadFilter(rem.lead)) return;
    const stats = empLeadStatsMap.get(rem.createdById);
    if (!stats) return;
    stats.remarksAddedCount += 1;

    timelineEvents.push({
      id: `remark-${rem.id}`,
      sourceEventIds: [`remark-${rem.id}`],
      ...makeTimelineBase(rem.createdAt, rem.createdById),
      category: 'REMARK_ADDED',
      title: 'Remark Added',
      leadId: rem.leadId,
      leadName: rem.lead?.name || 'Unknown Lead',
      canOpenLead: canActorOpenLead(rem.lead),
      remarkOrNote: rem.text,
    });
  });

  revenueTransactions.forEach((rev: any) => {
    const stats = empLeadStatsMap.get(rev.userId);
    if (!stats || stats.revenueGenerated === null) return;
    stats.revenueGenerated += Number(rev.amount || 0);
  });

  // ---------------------------------------------------------------------------
  // D. Process Calls & Outcomes (strictly submittedAt / initiatedAt in period)
  // ---------------------------------------------------------------------------
  callOutcomes.forEach((out: any) => {
    if (!matchesLeadFilter(out.lead)) return;
    const callStats = empCallMap.get(out.userId);
    const uniqueSet = empCallUniqueKeys.get(out.userId);
    if (!callStats || !uniqueSet) return;

    callStats.totalAttempts += 1;
    if (out.connectionStatus === 'CONNECTED') {
      callStats.attendedCalls += 1;
    } else {
      callStats.notAttendedCalls += 1;
    }

    const dateStr = out.callSession?.localCallDate || moment(out.submittedAt).tz(timeZone).format('YYYY-MM-DD');
    uniqueSet.add(`${out.leadId}_${dateStr}`);
    combinedCallUniqueKeys.add(`${out.userId}_${out.leadId}_${dateStr}`);

    // Use reliable duration only when recorded and > 0 (never fabricate)
    const rawDuration = out.callSession?.duration ?? out.callSession?.durationSeconds ?? out.callSession?.recordingDuration ?? null;
    const reliableDuration = typeof rawDuration === 'number' && rawDuration > 0 ? rawDuration : null;
    const actorName = resolveDisplayName(out.user);

    callStats.recentCalls.push({
      id: out.id,
      leadId: out.leadId,
      leadName: out.lead?.name || 'Unknown Lead',
      connectionStatus: out.connectionStatus,
      durationSeconds: reliableDuration,
      substageName: out.substage?.name || null,
      targetStageName: out.targetStage?.name || null,
      outcomeNotes: out.outcomeNotes || null,
      submittedAt: new Date(out.submittedAt).toISOString(),
      actorId: out.userId,
      actorName,
    });

    timelineEvents.push({
      id: `call-${out.id}`,
      sourceEventIds: [`call-${out.id}`],
      ...makeTimelineBase(out.submittedAt, out.userId),
      category: 'CALL_RECORDED',
      title: 'Call Outcome Recorded',
      leadId: out.leadId,
      leadName: out.lead?.name || 'Unknown Lead',
      canOpenLead: canActorOpenLead(out.lead),
      remarkOrNote: out.outcomeNotes || null,
      metadata: {
        connectionStatus: out.connectionStatus,
        durationSeconds: reliableDuration,
        substageName: out.substage?.name || null,
        targetStageName: out.targetStage?.name || null,
      },
    });
  });

  // If sessions exist without outcomes, reflect attempt totals cleanly per user
  if (callOutcomes.length === 0 && callSessionsCount.length > 0) {
    callSessionsCount.forEach((sess: any) => {
      const callStats = empCallMap.get(sess.initiatedById);
      const uniqueSet = empCallUniqueKeys.get(sess.initiatedById);
      if (!callStats || !uniqueSet) return;
      callStats.totalAttempts += 1;
      uniqueSet.add(`${sess.leadId}_${sess.localCallDate}`);
      combinedCallUniqueKeys.add(`${sess.initiatedById}_${sess.leadId}_${sess.localCallDate}`);
    });
  }

  // Finalize per-employee summaries & roll up combined KPIs without duplication
  const employees: EmployeeProfileSummary[] = [];
  const allAttendanceDayRecords: WorkingHoursDayRecord[] = [];
  const combinedFollowups = emptyFollowupSummary();
  const combinedLeadActivity = emptyLeadActivitySummary(canViewRevenue);
  const combinedCalls = emptyCallSummary();

  const timelineCountsByActor = new Map<string, number>();
  const groupedTimeline = groupCorrelatedTimelineEvents(timelineEvents);
  groupedTimeline.forEach((ev) => {
    timelineCountsByActor.set(ev.actorId, (timelineCountsByActor.get(ev.actorId) || 0) + 1);
  });

  targetUsers.forEach((u: any) => {
    const uid = u.id;
    const attRecords = empAttendanceMap.get(uid) || [];
    allAttendanceDayRecords.push(...attRecords);
    const attSummary = buildLeadActivityStatsSummary(attRecords);

    const fu = empFollowupMap.get(uid)!;
    const fuDenom = fu.dueInPeriod > 0 ? fu.dueInPeriod : fu.completed;
    fu.completionRate = fuDenom > 0 ? Math.min(100, Math.round((fu.completed / fuDenom) * 100)) : 0;

    combinedFollowups.dueInPeriod += fu.dueInPeriod;
    combinedFollowups.createdInPeriod += fu.createdInPeriod;
    combinedFollowups.completed += fu.completed;
    combinedFollowups.extended += fu.extended;
    combinedFollowups.missed += fu.missed;
    combinedFollowups.overdueBacklog += fu.overdueBacklog;
    combinedFollowups.completedItems.push(...fu.completedItems);
    combinedFollowups.extendedItems.push(...fu.extendedItems);
    combinedFollowups.notesInPeriod.push(...fu.notesInPeriod);

    const leadStats = empLeadStatsMap.get(uid)!;
    leadStats.leadsEdited = empEditedLeadSets.get(uid)?.size || 0;

    combinedLeadActivity.leadsCreated += leadStats.leadsCreated;
    combinedLeadActivity.fieldChangesCount += leadStats.fieldChangesCount;
    combinedLeadActivity.stageChangesCount += leadStats.stageChangesCount;
    combinedLeadActivity.conversionsCount += leadStats.conversionsCount;
    combinedLeadActivity.lobMovementsCount += leadStats.lobMovementsCount;
    combinedLeadActivity.assignmentActionsCount += leadStats.assignmentActionsCount;
    combinedLeadActivity.remarksAddedCount += leadStats.remarksAddedCount;
    combinedLeadActivity.approvalsRequestedCount += leadStats.approvalsRequestedCount;
    combinedLeadActivity.approvalsDecidedCount += leadStats.approvalsDecidedCount;
    if (canViewRevenue && leadStats.revenueGenerated !== null) {
      combinedLeadActivity.revenueGenerated = (combinedLeadActivity.revenueGenerated || 0) + leadStats.revenueGenerated;
    }

    const callStats = empCallMap.get(uid)!;
    callStats.uniqueLeadsContacted = empCallUniqueKeys.get(uid)?.size || 0;
    callStats.connectionRate =
      callStats.totalAttempts > 0
        ? Number(((callStats.attendedCalls / callStats.totalAttempts) * 100).toFixed(1))
        : 0;

    combinedCalls.totalAttempts += callStats.totalAttempts;
    combinedCalls.attendedCalls += callStats.attendedCalls;
    combinedCalls.notAttendedCalls += callStats.notAttendedCalls;
    combinedCalls.recentCalls.push(...callStats.recentCalls);

    employees.push({
      userId: uid,
      name: resolveDisplayName(u),
      email: u.email || null,
      roleName: u.role?.name || '-',
      departmentName: u.department?.name || '-',
      officeName: u.office?.name || '-',
      attendance: attSummary,
      followups: fu,
      leadActivity: leadStats,
      calls: callStats,
      timelineCount: timelineCountsByActor.get(uid) || 0,
    });
  });

  const combinedAttendance = buildLeadActivityStatsSummary(allAttendanceDayRecords);
  const combinedFuDenom = combinedFollowups.dueInPeriod > 0 ? combinedFollowups.dueInPeriod : combinedFollowups.completed;
  combinedFollowups.completionRate =
    combinedFuDenom > 0 ? Math.min(100, Math.round((combinedFollowups.completed / combinedFuDenom) * 100)) : 0;
  combinedFollowups.completedItems.sort((a, b) => new Date(b.completedAt).getTime() - new Date(a.completedAt).getTime());
  combinedFollowups.extendedItems.sort((a, b) => new Date(b.extendedAt).getTime() - new Date(a.extendedAt).getTime());
  combinedFollowups.notesInPeriod.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  combinedLeadActivity.leadsEdited = combinedEditedLeads.size;

  combinedCalls.uniqueLeadsContacted = combinedCallUniqueKeys.size;
  combinedCalls.connectionRate =
    combinedCalls.totalAttempts > 0
      ? Number(((combinedCalls.attendedCalls / combinedCalls.totalAttempts) * 100).toFixed(1))
      : 0;
  combinedCalls.recentCalls.sort((a, b) => new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime());

  const totalTimeline = groupedTimeline.length;
  const page = parsedPage;
  const limit = filters.includeFullTimeline
    ? Math.max(1, totalTimeline)
    : boundedLimit;
  const pagedTimeline = filters.includeFullTimeline
    ? groupedTimeline
    : groupedTimeline.slice((page - 1) * limit, page * limit);

  return {
    period: periodMeta,
    scope: {
      userMode,
      selectedUserCount: targetUsers.length,
      canViewRevenue,
    },
    combined: {
      attendance: combinedAttendance,
      followups: combinedFollowups,
      leadActivity: combinedLeadActivity,
      calls: combinedCalls,
    },
    employees,
    timeline: {
      items: pagedTimeline,
      total: totalTimeline,
      page,
      limit,
      totalPages: Math.max(1, Math.ceil(totalTimeline / limit)),
    },
  };
};
