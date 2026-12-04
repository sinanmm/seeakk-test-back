import prisma from '../../config/prisma';
import moment from 'moment-timezone';
import { resolveWorkspaceTimezone } from '../../utils/timezoneContext';

export interface CallReportFilters {
  startDate?: string;
  endDate?: string;
  userIds?: string[];
  supervisorId?: string;
  officeId?: string;
  departmentId?: string;
  leadStageId?: string;
  substageId?: string;
  substageIds?: string[];
  connectionStatus?: 'CONNECTED' | 'NOT_CONNECTED';
  sourceContext?: string;
  search?: string;
  page?: number;
  limit?: number;
}

export const parseDateFilter = (val: string | undefined, isEnd: boolean, timeZone?: string): Date | undefined => {
  if (!val) return undefined;
  const str = String(val).trim();
  if (!str) return undefined;

  if (str.includes('T')) {
    const parsed = new Date(str);
    return Number.isNaN(parsed.getTime()) ? undefined : parsed;
  }

  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
    if (timeZone) {
      const m = moment.tz(str, timeZone);
      if (m.isValid()) {
        return isEnd ? m.add(1, 'day').startOf('day').toDate() : m.startOf('day').toDate();
      }
    }
    const formatted = `${str}${isEnd ? 'T23:59:59.999Z' : 'T00:00:00.000Z'}`;
    const parsed = new Date(formatted);
    return Number.isNaN(parsed.getTime()) ? undefined : parsed;
  }

  const fallback = new Date(str);
  return Number.isNaN(fallback.getTime()) ? undefined : fallback;
};

export const getCallSummaryReport = async (
  workspaceId: string,
  requestingUserId: string,
  permissions: { viewAll: boolean; viewAssigned: boolean; viewOwn: boolean },
  filters: CallReportFilters,
) => {
  // 1. Determine user scope & resolve target user list
  let allowedUserIds: string[] | null = null;

  if (!permissions.viewAll) {
    if (permissions.viewAssigned) {
      const subordinates = await (prisma as any).user.findMany({
        where: { supervisorId: requestingUserId, workspaceId, deletedAt: null },
        select: { id: true },
      });
      allowedUserIds = [requestingUserId, ...subordinates.map((s: any) => s.id)];
    } else {
      allowedUserIds = [requestingUserId];
    }
  }

  const userQueryWhere: any = { workspaceId, deletedAt: null };
  if (allowedUserIds) {
    userQueryWhere.id = { in: allowedUserIds };
  }
  if (filters.userIds && filters.userIds.length > 0) {
    const requested = allowedUserIds
      ? filters.userIds.filter((id) => allowedUserIds!.includes(id))
      : filters.userIds;
    userQueryWhere.id = { in: requested };
  }
  if (filters.supervisorId) userQueryWhere.supervisorId = filters.supervisorId;
  if (filters.departmentId) userQueryWhere.departmentId = filters.departmentId;
  if (filters.officeId) userQueryWhere.officeId = filters.officeId;

  const targetUsers = await (prisma as any).user.findMany({
    where: userQueryWhere,
    select: {
      id: true,
      name: true,
      email: true,
      office: { select: { id: true, name: true } },
      department: { select: { id: true, name: true } },
    },
    orderBy: { name: 'asc' },
  });

  const targetUserIds = targetUsers.map((u: any) => u.id);

  // 2. Resolve requested filter substages metadata
  let selectedSubstages: Array<{ id: string; name: string; parentStageId?: string; parentStageName?: string; color: string }> = [];
  if (filters.substageIds && filters.substageIds.length > 0) {
    const dbSubstages = await (prisma as any).leadSubstage.findMany({
      where: {
        id: { in: filters.substageIds },
        workspaceId,
      },
      include: {
        leadStage: { select: { id: true, name: true, color: true } },
      },
    });

    selectedSubstages = filters.substageIds
      .map((id) => dbSubstages.find((s: any) => s.id === id))
      .filter(Boolean)
      .map((s: any) => ({
        id: s.id,
        name: s.name,
        parentStageId: s.leadStage?.id || undefined,
        parentStageName: s.leadStage?.name || 'General',
        color: s.leadStage?.color || '#3b82f6',
      }));
  }

  // 3. Build where clause for Call Sessions & Outcomes
  const sessionWhere: any = {
    workspaceId,
    initiatedById: { in: targetUserIds },
  };

  const outcomeWhere: any = {
    workspaceId,
    userId: { in: targetUserIds },
  };

  // Date Filter (Workspace-timezone-aware inclusive start, exclusive next-day end)
  const timeZone = await resolveWorkspaceTimezone(workspaceId);
  const gteDate = parseDateFilter(filters.startDate, false, timeZone);
  const ltDate = parseDateFilter(filters.endDate, true, timeZone);
  if (gteDate || ltDate) {
    const dateFilter: any = {};
    if (gteDate) dateFilter.gte = gteDate;
    if (ltDate) {
      if (filters.endDate && /^\d{4}-\d{2}-\d{2}$/.test(String(filters.endDate).trim())) {
        dateFilter.lt = ltDate;
      } else {
        dateFilter.lte = ltDate;
      }
    }
    sessionWhere.initiatedAt = dateFilter;
    outcomeWhere.submittedAt = dateFilter;
  }

  // Connection Status / LeadStage Filters
  if (filters.connectionStatus) outcomeWhere.connectionStatus = filters.connectionStatus;
  if (filters.leadStageId) outcomeWhere.targetStageId = filters.leadStageId;
  if (filters.sourceContext) sessionWhere.sourceContext = filters.sourceContext;

  // 4. Query Call Outcomes & Sessions
  const outcomes = await (prisma as any).leadCallOutcome.findMany({
    where: outcomeWhere,
    include: {
      user: {
        select: {
          id: true,
          name: true,
          email: true,
          office: { select: { id: true, name: true } },
          department: { select: { id: true, name: true } },
        },
      },
      substage: {
        select: {
          id: true,
          name: true,
          outcomeCategory: true,
          leadStage: { select: { id: true, name: true, color: true } },
        },
      },
      callSession: { select: { localCallDate: true } },
    },
  });

  const totalSessions = await (prisma as any).leadCallSession.count({ where: sessionWhere });

  // 5. Calculate Aggregate Metrics
  const totalCalls = outcomes.length || totalSessions;
  const connectedCalls = outcomes.filter((o: any) => o.connectionStatus === 'CONNECTED').length;
  const notConnectedCalls = outcomes.filter((o: any) => o.connectionStatus === 'NOT_CONNECTED').length;
  const connectionRate = totalCalls > 0 ? Number(((connectedCalls / totalCalls) * 100).toFixed(1)) : 0;

  let positiveOutcomes = 0;
  let negativeOutcomes = 0;
  let followUpsCreated = 0;
  let leadsMoved = 0;

  outcomes.forEach((o: any) => {
    if (o.substage?.outcomeCategory === 'POSITIVE') positiveOutcomes += 1;
    if (o.substage?.outcomeCategory === 'NEGATIVE') negativeOutcomes += 1;
    if (o.followUpId) followUpsCreated += 1;
    if (o.previousStageId && o.targetStageId && o.previousStageId !== o.targetStageId) leadsMoved += 1;
  });

  // Calculate Unique Calls: unique combination of (userId + leadId + localCallDate)
  const uniqueKeySet = new Set<string>();
  outcomes.forEach((o: any) => {
    const dateStr = o.callSession?.localCallDate || getLocalDateStr(new Date(o.submittedAt));
    uniqueKeySet.add(`${o.userId}_${o.leadId}_${dateStr}`);
  });
  const uniqueCalls = uniqueKeySet.size;

  // 6. Build User Performance Matrix initialized with ALL target users (including 0-call users)
  const userMap = new Map<string, any>();
  targetUsers.forEach((u: any) => {
    const initialSubstageCounts: Record<string, number> = {};
    selectedSubstages.forEach((sub) => {
      initialSubstageCounts[sub.id] = 0;
    });

    userMap.set(u.id, {
      userId: u.id,
      userName: u.name || u.email || 'Unknown User',
      userEmail: u.email || '',
      officeName: u.office?.name || 'N/A',
      departmentName: u.department?.name || 'N/A',
      totalAttempts: 0,
      uniqueCallsSet: new Set<string>(),
      connectedCalls: 0,
      notConnectedCalls: 0,
      positiveOutcomes: 0,
      negativeOutcomes: 0,
      followUpsCreated: 0,
      leadsMoved: 0,
      substageCounts: initialSubstageCounts,
    });
  });

  const substageGlobalMap = new Map<string, any>();

  outcomes.forEach((o: any) => {
    const uid = o.userId;
    let item = userMap.get(uid);

    if (!item) {
      // Fallback for historical deleted user record
      const initialSubstageCounts: Record<string, number> = {};
      selectedSubstages.forEach((sub) => {
        initialSubstageCounts[sub.id] = 0;
      });
      item = {
        userId: uid,
        userName: o.user?.name || o.user?.email || 'Unknown User',
        userEmail: o.user?.email || '',
        officeName: o.user?.office?.name || 'N/A',
        departmentName: o.user?.department?.name || 'N/A',
        totalAttempts: 0,
        uniqueCallsSet: new Set<string>(),
        connectedCalls: 0,
        notConnectedCalls: 0,
        positiveOutcomes: 0,
        negativeOutcomes: 0,
        followUpsCreated: 0,
        leadsMoved: 0,
        substageCounts: initialSubstageCounts,
      };
      userMap.set(uid, item);
    }

    item.totalAttempts += 1;

    const dateStr = o.callSession?.localCallDate || getLocalDateStr(new Date(o.submittedAt));
    item.uniqueCallsSet.add(`${o.leadId}_${dateStr}`);

    if (o.connectionStatus === 'CONNECTED') item.connectedCalls += 1;
    if (o.connectionStatus === 'NOT_CONNECTED') item.notConnectedCalls += 1;
    if (o.substage?.outcomeCategory === 'POSITIVE') item.positiveOutcomes += 1;
    if (o.substage?.outcomeCategory === 'NEGATIVE') item.negativeOutcomes += 1;
    if (o.followUpId) item.followUpsCreated += 1;
    if (o.previousStageId && o.targetStageId && o.previousStageId !== o.targetStageId) item.leadsMoved += 1;

    if (o.substage) {
      const subId = o.substage.id;
      item.substageCounts[subId] = (item.substageCounts[subId] || 0) + 1;

      if (!substageGlobalMap.has(subId)) {
        substageGlobalMap.set(subId, {
          substageId: subId,
          name: o.substage.name,
          stageName: o.substage.leadStage?.name || 'General',
          color: o.substage.leadStage?.color || '#3b82f6',
          outcomeCategory: o.substage.outcomeCategory || 'NEUTRAL',
          selectedCount: 0,
          uniqueLeadsSet: new Set<string>(),
          usersSet: new Set<string>(),
          connectedCalls: 0,
          notConnectedCalls: 0,
        });
      }
      const gItem = substageGlobalMap.get(subId);
      gItem.selectedCount += 1;
      gItem.uniqueLeadsSet.add(o.leadId);
      gItem.usersSet.add(o.userId);
      if (o.connectionStatus === 'CONNECTED') gItem.connectedCalls += 1;
      if (o.connectionStatus === 'NOT_CONNECTED') gItem.notConnectedCalls += 1;
    }
  });

  const userSummaryList = Array.from(userMap.values()).map((u) => {
    const uniqueCalls = u.uniqueCallsSet.size;
    const connectionRate = u.totalAttempts > 0 ? Number(((u.connectedCalls / u.totalAttempts) * 100).toFixed(1)) : 0;
    return {
      userId: u.userId,
      userName: u.userName,
      userEmail: u.userEmail,
      officeName: u.officeName,
      departmentName: u.departmentName,
      totalAttempts: u.totalAttempts,
      uniqueCalls,
      connectedCalls: u.connectedCalls,
      notConnectedCalls: u.notConnectedCalls,
      connectionRate,
      positiveOutcomes: u.positiveOutcomes,
      negativeOutcomes: u.negativeOutcomes,
      followUpsCreated: u.followUpsCreated,
      leadsMoved: u.leadsMoved,
      substageCounts: u.substageCounts,
    };
  });

  const substageBreakdown = Array.from(substageGlobalMap.values()).map((s: any) => ({
    substageId: s.substageId,
    name: s.name,
    stageName: s.stageName,
    color: s.color,
    outcomeCategory: s.outcomeCategory,
    selectedCount: s.selectedCount,
    uniqueLeads: s.uniqueLeadsSet.size,
    usersCount: s.usersSet.size,
    connectedCalls: s.connectedCalls,
    notConnectedCalls: s.notConnectedCalls,
  })).sort((a, b) => b.selectedCount - a.selectedCount);

  // Calculate max values for in-cell data bar scaling
  const maxSubstageCounts: Record<string, number> = {};
  selectedSubstages.forEach((sub) => {
    const counts = userSummaryList.map((u) => u.substageCounts[sub.id] || 0);
    maxSubstageCounts[sub.id] = Math.max(...counts, 1);
  });

  const maxValues = {
    totalAttempts: Math.max(...userSummaryList.map((u) => u.totalAttempts), 1),
    uniqueCalls: Math.max(...userSummaryList.map((u) => u.uniqueCalls), 1),
    connectedCalls: Math.max(...userSummaryList.map((u) => u.connectedCalls), 1),
    notConnectedCalls: Math.max(...userSummaryList.map((u) => u.notConnectedCalls), 1),
    followUpsCreated: Math.max(...userSummaryList.map((u) => u.followUpsCreated), 1),
    leadsMoved: Math.max(...userSummaryList.map((u) => u.leadsMoved), 1),
    substageCounts: maxSubstageCounts,
  };

  return {
    metrics: {
      totalCalls,
      uniqueCalls,
      connectedCalls,
      notConnectedCalls,
      connectionRate,
      positiveOutcomes,
      negativeOutcomes,
      followUpsCreated,
      leadsMoved,
    },
    selectedSubstages,
    userSummaryList,
    substageBreakdown,
    maxValues,
  };
};

export const getCallDetailedReport = async (
  workspaceId: string,
  requestingUserId: string,
  permissions: { viewAll: boolean; viewAssigned: boolean; viewOwn: boolean },
  filters: CallReportFilters,
) => {
  let allowedUserIds: string[] | null = null;
  if (!permissions.viewAll) {
    if (permissions.viewAssigned) {
      const subordinates = await (prisma as any).user.findMany({
        where: { supervisorId: requestingUserId, workspaceId, deletedAt: null },
        select: { id: true },
      });
      allowedUserIds = [requestingUserId, ...subordinates.map((s: any) => s.id)];
    } else {
      allowedUserIds = [requestingUserId];
    }
  }

  const outcomeWhere: any = { workspaceId };

  if (filters.userIds && filters.userIds.length > 0) {
    const requested = allowedUserIds
      ? filters.userIds.filter((id) => allowedUserIds!.includes(id))
      : filters.userIds;
    outcomeWhere.userId = { in: requested };
  } else if (allowedUserIds) {
    outcomeWhere.userId = { in: allowedUserIds };
  }

  const timeZone = await resolveWorkspaceTimezone(workspaceId);
  const gteDate = parseDateFilter(filters.startDate, false, timeZone);
  const ltDate = parseDateFilter(filters.endDate, true, timeZone);
  if (gteDate || ltDate) {
    const dateFilter: any = {};
    if (gteDate) dateFilter.gte = gteDate;
    if (ltDate) {
      if (filters.endDate && /^\d{4}-\d{2}-\d{2}$/.test(String(filters.endDate).trim())) {
        dateFilter.lt = ltDate;
      } else {
        dateFilter.lte = ltDate;
      }
    }
    outcomeWhere.submittedAt = dateFilter;
  }

  if (filters.connectionStatus) outcomeWhere.connectionStatus = filters.connectionStatus;
  if (filters.substageId) outcomeWhere.substageId = filters.substageId;
  if (filters.leadStageId) outcomeWhere.targetStageId = filters.leadStageId;

  if (filters.search) {
    outcomeWhere.OR = [
      { lead: { name: { contains: filters.search, mode: 'insensitive' } } },
      { lead: { phone: { contains: filters.search, mode: 'insensitive' } } },
      { user: { name: { contains: filters.search, mode: 'insensitive' } } },
      { outcomeNotes: { contains: filters.search, mode: 'insensitive' } },
    ];
  }

  const page = Math.max(filters.page || 1, 1);
  const limit = Math.min(Math.max(filters.limit || 20, 1), 100);
  const skip = (page - 1) * limit;

  const [total, rows] = await Promise.all([
    (prisma as any).leadCallOutcome.count({ where: outcomeWhere }),
    (prisma as any).leadCallOutcome.findMany({
      where: outcomeWhere,
      skip,
      take: limit,
      orderBy: { submittedAt: 'desc' },
      include: {
        user: {
          select: {
            id: true,
            name: true,
            email: true,
            office: { select: { name: true } },
            department: { select: { name: true } },
          },
        },
        lead: {
          select: {
            id: true,
            name: true,
            phone: true,
          },
        },
        substage: {
          select: {
            id: true,
            name: true,
            leadStage: { select: { id: true, name: true, color: true } },
          },
        },
        previousStage: { select: { id: true, name: true } },
        targetStage: { select: { id: true, name: true, color: true } },
        callSession: { select: { id: true, sourceContext: true, localCallDate: true, initiatedAt: true } },
      },
    }),
  ]);

  return {
    rows,
    pagination: {
      total,
      page,
      limit,
      totalPages: Math.ceil(total / limit),
    },
  };
};

const getLocalDateStr = (date: Date): string => {
  const yyyy = date.getFullYear();
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const dd = String(date.getDate()).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
};
