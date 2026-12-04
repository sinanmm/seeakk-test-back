import assert from 'assert';
import test from 'node:test';
import prisma from '../config/prisma';
import auditService from '../services/Audit/auditService';
import { getEmployeeActivitySummary } from '../modules/reports/summary/employeeSummary.service';
import {
  getFollowupsLatestNotesReport,
  getFollowupsPerformanceReport,
} from '../modules/reports/summary/followupNotesReports.service';
import { getCallSummaryReport } from '../modules/reports/callReports.service';
import {
  exportSummaryReportController,
  getEmployeeActivitySummaryController,
} from '../modules/reports/summary/summaryReports.controller';
import { generateEmployeeSummaryExportHtml } from '../modules/reports/summary/summaryExport.engine';

const db = prisma as any;

const snapshotPrisma = () => ({
  workspaceFindUnique: db.workspace.findUnique,
  workspaceFindFirst: db.workspace.findFirst,
  rolePermissionFindMany: db.rolePermission.findMany,
  userFindMany: db.user.findMany,
  attendanceFindMany: db.attendanceRecord.findMany,
  followUpFindMany: db.followUp.findMany,
  followUpCount: db.followUp.count,
  followupActivityLogFindMany: db.followupActivityLog.findMany,
  leadFindMany: db.lead.findMany,
  auditLogFindMany: db.auditLog.findMany,
  leadFieldEditHistoryFindMany: db.leadFieldEditHistory.findMany,
  leadTotalAmountHistoryFindMany: db.leadTotalAmountHistory.findMany,
  leadStageHistoryFindMany: db.leadStageHistory.findMany,
  leadLOBLogFindMany: db.leadLOBLog.findMany,
  leadStageApprovalFindMany: db.leadStageApproval.findMany,
  leadRemarkFindMany: db.leadRemark.findMany,
  leadActivityFindMany: db.leadActivity.findMany,
  leadCallOutcomeFindMany: db.leadCallOutcome.findMany,
  leadCallSessionFindMany: db.leadCallSession.findMany,
  leadCallSessionCount: db.leadCallSession.count,
  leadSubstageFindMany: db.leadSubstage?.findMany,
  revenueTransactionFindMany: db.revenueTransaction.findMany,
  leadStageFindMany: db.leadStage.findMany,
  leadSourceFindMany: db.leadSource.findMany,
  leadDynamicFieldFindMany: db.leadDynamicField.findMany,
  auditServiceLog: auditService.log,
});

const restorePrisma = (snap: ReturnType<typeof snapshotPrisma>) => {
  db.workspace.findUnique = snap.workspaceFindUnique;
  db.workspace.findFirst = snap.workspaceFindFirst;
  db.rolePermission.findMany = snap.rolePermissionFindMany;
  db.user.findMany = snap.userFindMany;
  db.attendanceRecord.findMany = snap.attendanceFindMany;
  db.followUp.findMany = snap.followUpFindMany;
  db.followUp.count = snap.followUpCount;
  db.followupActivityLog.findMany = snap.followupActivityLogFindMany;
  db.lead.findMany = snap.leadFindMany;
  db.auditLog.findMany = snap.auditLogFindMany;
  db.leadFieldEditHistory.findMany = snap.leadFieldEditHistoryFindMany;
  db.leadTotalAmountHistory.findMany = snap.leadTotalAmountHistoryFindMany;
  db.leadStageHistory.findMany = snap.leadStageHistoryFindMany;
  db.leadLOBLog.findMany = snap.leadLOBLogFindMany;
  db.leadStageApproval.findMany = snap.leadStageApprovalFindMany;
  db.leadRemark.findMany = snap.leadRemarkFindMany;
  db.leadActivity.findMany = snap.leadActivityFindMany;
  db.leadCallOutcome.findMany = snap.leadCallOutcomeFindMany;
  db.leadCallSession.findMany = snap.leadCallSessionFindMany;
  db.leadCallSession.count = snap.leadCallSessionCount;
  if (db.leadSubstage && snap.leadSubstageFindMany) {
    db.leadSubstage.findMany = snap.leadSubstageFindMany;
  }
  db.revenueTransaction.findMany = snap.revenueTransactionFindMany;
  db.leadStage.findMany = snap.leadStageFindMany;
  db.leadSource.findMany = snap.leadSourceFindMany;
  db.leadDynamicField.findMany = snap.leadDynamicFieldFindMany;
  auditService.log = snap.auditServiceLog;
};

const inDateRange = (value: Date | string | null | undefined, range: any): boolean => {
  if (!range) return true;
  if (!value) return false;
  const ms = new Date(value).getTime();
  if (range.gte && ms < new Date(range.gte).getTime()) return false;
  if (range.lte && ms > new Date(range.lte).getTime()) return false;
  if (range.lt && ms >= new Date(range.lt).getTime()) return false;
  return true;
};

const matchIdFilter = (val: string | null | undefined, filter: any): boolean => {
  if (filter === undefined) return true;
  if (typeof filter === 'string') return val === filter;
  if (Array.isArray(filter?.in)) return Boolean(val && filter.in.includes(val));
  return true;
};

const setupDefaultMocks = () => {
  db.workspace.findUnique = async ({ where }: any) => ({
    id: where?.id || 'ws-1',
    companyName: 'Seeakk Corp',
    timeZone: 'Asia/Kolkata',
    currencyLocale: 'INR',
  });
  db.workspace.findFirst = async () => null;
  db.rolePermission.findMany = async () => [];
  (auditService as any).log = async () => undefined;

  db.leadStage.findMany = async () => [
    { id: 'stg-1', name: 'Contacted', isClosed: false, isLOB: false },
    { id: 'stg-2', name: 'Proposal', isClosed: false, isLOB: false },
    { id: 'stg-3', name: 'Won', isClosed: true, isLOB: false },
  ];
  db.leadSource.findMany = async () => [{ id: 'src-1', name: 'Meta Ads' }];
  db.leadDynamicField.findMany = async () => [{ id: 'df-1', name: 'Course Interest' }];

  const users = [
    {
      id: 'emp-1',
      workspaceId: 'ws-1',
      name: 'Alice Agent',
      username: 'alice',
      email: 'alice@seeakk.test',
      isActive: true,
      role: { id: 'role-exec', name: 'Executive' },
      department: { name: 'Sales' },
      office: { id: 'off-1', name: 'Kochi HQ' },
      supervisorId: 'sup-1',
    },
    {
      id: 'emp-2',
      workspaceId: 'ws-1',
      name: 'Bob Executive',
      username: 'bob',
      email: 'bob@seeakk.test',
      isActive: true,
      role: { id: 'role-exec', name: 'Executive' },
      department: { name: 'Sales' },
      office: { id: 'off-1', name: 'Kochi HQ' },
      supervisorId: 'sup-1',
    },
    {
      id: 'admin-1',
      workspaceId: 'ws-1',
      name: 'Admin User',
      username: 'admin',
      email: 'admin@seeakk.test',
      isActive: true,
      role: { id: 'role-admin', name: 'Admin' },
      department: { name: 'Management' },
      office: { id: 'off-1', name: 'Kochi HQ' },
      supervisorId: null,
    },
  ];

  db.user.findMany = async ({ where }: any) => {
    return users.filter((u) => {
      if (where?.workspaceId && u.workspaceId !== where.workspaceId) return false;
      if (!matchIdFilter(u.id, where?.id)) return false;
      if (where?.supervisorId && u.supervisorId !== where.supervisorId) return false;
      if (where?.officeId && u.office?.id !== where.officeId) return false;
      return true;
    });
  };

  // Empty defaults for tables not populated in a specific test
  db.attendanceRecord.findMany = async () => [];
  db.followUp.findMany = async () => [];
  db.followUp.count = async () => 0;
  db.followupActivityLog.findMany = async () => [];
  db.lead.findMany = async () => [];
  db.auditLog.findMany = async () => [];
  db.leadFieldEditHistory.findMany = async () => [];
  db.leadTotalAmountHistory.findMany = async () => [];
  db.leadStageHistory.findMany = async () => [];
  db.leadLOBLog.findMany = async () => [];
  db.leadStageApproval.findMany = async () => [];
  db.leadRemark.findMany = async () => [];
  db.leadActivity.findMany = async () => [];
  db.leadCallOutcome.findMany = async () => [];
  db.leadCallSession.findMany = async () => [];
  db.leadCallSession.count = async () => 0;
  if (db.leadSubstage) {
    db.leadSubstage.findMany = async () => [];
  }
  db.revenueTransaction.findMany = async () => [];
};

const adminActor = {
  id: 'admin-1',
  role: { name: 'Admin' },
  permissions: ['REPORTS_VIEW', 'LEADS_VIEW_ALL', 'FINANCE_VIEW'],
};

test('Summary Report enforces IST day boundaries, actor vs assignee distinction, and historical lead edits', async () => {
  const snap = snapshotPrisma();
  try {
    setupDefaultMocks();

    // 2026-12-03 IST is 2026-12-02T18:30:00.000Z .. 2026-12-03T18:29:59.999Z
    const leads = [
      {
        id: 'lead-old',
        workspaceId: 'ws-1',
        name: 'Malabar Academy',
        phone: '9876543210',
        email: 'malabar@test.com',
        assignedToId: 'emp-2', // Assigned to Bob, NOT Alice!
        createdById: 'emp-2',
        createdAt: new Date('2026-09-10T10:00:00.000Z'),
        updatedAt: new Date('2026-12-03T06:00:00.000Z'),
        stageId: 'stg-2',
        stage: { name: 'Proposal', isClosed: false },
      },
      {
        id: 'lead-boundary-in',
        workspaceId: 'ws-1',
        name: 'Edge Midnight IST Lead',
        phone: '9999900001',
        email: null,
        assignedToId: 'emp-1',
        createdById: 'emp-1',
        createdAt: new Date('2026-12-02T18:35:00.000Z'), // 00:05 AM IST on Dec 3
        updatedAt: new Date('2026-12-02T18:35:00.000Z'),
        stageId: 'stg-1',
        stage: { name: 'Contacted', isClosed: false },
      },
      {
        id: 'lead-boundary-prev',
        workspaceId: 'ws-1',
        name: 'Prev Night Lead',
        phone: '9999900002',
        email: null,
        assignedToId: 'emp-1',
        createdById: 'emp-1',
        createdAt: new Date('2026-12-02T18:25:00.000Z'), // 11:55 PM IST on Dec 2 (must exclude)
        updatedAt: new Date('2026-12-02T18:25:00.000Z'),
        stageId: 'stg-1',
        stage: { name: 'Contacted', isClosed: false },
      },
      {
        id: 'lead-boundary-next',
        workspaceId: 'ws-1',
        name: 'Next Morning Midnight Lead',
        phone: '9999900003',
        email: null,
        assignedToId: 'emp-1',
        createdById: 'emp-1',
        createdAt: new Date('2026-12-03T18:30:00.000Z'), // 00:00 AM IST on Dec 4 (must exclude)
        updatedAt: new Date('2026-12-03T18:30:00.000Z'),
        stageId: 'stg-1',
        stage: { name: 'Contacted', isClosed: false },
      },
    ];

    db.lead.findMany = async ({ where }: any) =>
      leads.filter((l) => {
        if (where?.workspaceId && l.workspaceId !== where.workspaceId) return false;
        if (!matchIdFilter(l.id, where?.id)) return false;
        if (!matchIdFilter(l.createdById, where?.createdById)) return false;
        if (!inDateRange(l.createdAt, where?.createdAt)) return false;
        return true;
      });

    // Alice edited historical lead-old on 2026-12-03 (even though Bob is assignee!)
    const fieldEdits = [
      {
        id: 'fe-1',
        workspaceId: 'ws-1',
        leadId: 'lead-old',
        changedById: 'emp-1',
        fieldKey: 'priority',
        fieldLabel: 'Priority',
        oldValue: 'Medium',
        newValue: 'High',
        changedAt: new Date('2026-12-03T06:00:00.000Z'),
        changedBy: { id: 'emp-1', name: 'Alice Agent' },
        lead: { id: 'lead-old', name: 'Malabar Academy', stageId: 'stg-2', sourceId: null, assignedToId: 'emp-2', createdById: 'emp-2', deletedAt: null },
      },
    ];
    db.leadFieldEditHistory.findMany = async ({ where }: any) =>
      fieldEdits.filter((e) => matchIdFilter(e.changedById, where?.changedById) && inDateRange(e.changedAt, where?.changedAt));

    const stageHist = [
      {
        id: 'sh-1',
        workspaceId: 'ws-1',
        leadId: 'lead-old',
        changedById: 'emp-1',
        fromStageId: 'stg-1',
        toStageId: 'stg-2',
        changedAt: new Date('2026-12-03T06:00:00.400Z'), // Within 1500ms of field edit
        remarks: 'Customer asked for quote',
        fromStage: { id: 'stg-1', name: 'Contacted', isClosed: false },
        toStage: { id: 'stg-2', name: 'Proposal', isClosed: false },
        changedBy: { id: 'emp-1', name: 'Alice Agent' },
        lead: { id: 'lead-old', name: 'Malabar Academy' },
      },
    ];
    db.leadStageHistory.findMany = async ({ where }: any) =>
      stageHist.filter((s) => matchIdFilter(s.changedById, where?.changedById) && inDateRange(s.changedAt, where?.changedAt));

    // Check Alice's report for 2026-12-03
    const aliceRes = await getEmployeeActivitySummary(
      { workspaceId: 'ws-1', userId: 'emp-1', startDate: '2026-12-03', endDate: '2026-12-03' },
      adminActor,
    );

    assert.strictEqual(aliceRes.scope.userMode, 'single');
    assert.strictEqual(aliceRes.combined.leadActivity.leadsCreated, 1, 'Only 00:05 IST Dec 3 lead should count');
    assert.strictEqual(aliceRes.combined.leadActivity.leadsEdited, 1, 'Historical lead edit by Alice must count');
    assert.strictEqual(aliceRes.combined.leadActivity.fieldChangesCount, 1);
    assert.strictEqual(aliceRes.combined.leadActivity.stageChangesCount, 1);
    assert.ok(aliceRes.timeline.items.some((it) => it.leadId === 'lead-old' && it.fromValue === 'Contacted' && it.toValue === 'Proposal'));

    // Check Bob's report for 2026-12-03: Bob owns lead-old, but did NO edits/stage changes
    const bobRes = await getEmployeeActivitySummary(
      { workspaceId: 'ws-1', userId: 'emp-2', startDate: '2026-12-03', endDate: '2026-12-03' },
      adminActor,
    );
    assert.strictEqual(bobRes.combined.leadActivity.leadsEdited, 0, 'Lead assignee must NOT receive actor credit');
    assert.strictEqual(bobRes.combined.leadActivity.stageChangesCount, 0);
  } finally {
    restorePrisma(snap);
  }
});

test('Follow-Up extensions attribute strictly to snoozedById & snoozedAt with zero LatestNotes leakage', async () => {
  const snap = snapshotPrisma();
  try {
    setupDefaultMocks();

    const followUps = [
      {
        id: 'fu-completed-dec3',
        workspaceId: 'ws-1',
        leadId: 'lead-1',
        userId: 'emp-1',
        assignedToId: 'emp-1',
        createdById: 'emp-2',
        status: 'COMPLETED',
        type: 'CALL',
        description: 'Initial description',
        completionDescription: 'Closed negotiation call on Dec 3',
        scheduledAt: new Date('2026-12-03T05:00:00.000Z'),
        completedAt: new Date('2026-12-03T06:00:00.000Z'),
        createdAt: new Date('2026-12-01T05:00:00.000Z'),
        lead: { id: 'lead-1', name: 'Aakash Institute', phone: '1111111111', email: null },
        user: { id: 'emp-1', name: 'Alice Agent', email: 'alice@seeakk.test' },
        assignedTo: { id: 'emp-1', name: 'Alice Agent', email: 'alice@seeakk.test' },
        activityLogs: [],
      },
      {
        id: 'fu-old-nov-extended',
        workspaceId: 'ws-1',
        leadId: 'lead-2',
        userId: 'emp-1',
        assignedToId: 'emp-1',
        createdById: 'emp-1',
        status: 'PENDING',
        type: 'CALL',
        description: 'Old Nov note that MUST NOT leak onto Dec 3',
        completionDescription: null,
        scheduledAt: new Date('2026-12-03T09:00:00.000Z'), // Rescheduled to Dec 3, but extended ON Nov 15!
        completedAt: null,
        createdAt: new Date('2026-11-10T05:00:00.000Z'),
        lead: { id: 'lead-2', name: 'CDA Academy', phone: '2222222222', email: null },
        user: { id: 'emp-1', name: 'Alice Agent', email: 'alice@seeakk.test' },
        assignedTo: { id: 'emp-1', name: 'Alice Agent', email: 'alice@seeakk.test' },
        activityLogs: [
          {
            id: 'log-nov-15',
            followUpId: 'fu-old-nov-extended',
            snoozedById: 'emp-1',
            snoozedAt: new Date('2026-11-15T07:00:00.000Z'),
            previousFollowupDate: new Date('2026-11-15T06:00:00.000Z'),
            newFollowupDate: new Date('2026-12-03T09:00:00.000Z'),
            extensionReasonName: 'Old Nov extension reason',
            recentDescription: null,
            snoozedBy: { id: 'emp-1', name: 'Alice Agent' },
            snoozedByUser: { id: 'emp-1', name: 'Alice Agent' },
          },
        ],
      },
      {
        id: 'fu-extended-dec3',
        workspaceId: 'ws-1',
        leadId: 'lead-3',
        userId: 'emp-2',
        assignedToId: 'emp-2',
        createdById: 'emp-2',
        status: 'PENDING',
        type: 'MEETING',
        description: 'Follow up for demo',
        completionDescription: null,
        scheduledAt: new Date('2026-12-07T09:00:00.000Z'),
        completedAt: null,
        createdAt: new Date('2026-12-01T05:00:00.000Z'),
        lead: { id: 'lead-3', name: 'MARS Safety', phone: '3333333333', email: null },
        user: { id: 'emp-2', name: 'Bob Executive', email: 'bob@seeakk.test' },
        assignedTo: { id: 'emp-2', name: 'Bob Executive', email: 'bob@seeakk.test' },
        activityLogs: [],
      },
    ];

    const extLogs = [
      {
        id: 'log-nov-15',
        followUpId: 'fu-old-nov-extended',
        snoozedById: 'emp-1',
        snoozedAt: new Date('2026-11-15T07:00:00.000Z'),
        previousFollowupDate: new Date('2026-11-15T06:00:00.000Z'),
        newFollowupDate: new Date('2026-12-03T09:00:00.000Z'),
        extensionReasonName: 'Old Nov extension reason',
        recentDescription: null,
        snoozedBy: { id: 'emp-1', name: 'Alice Agent' },
        followUp: followUps[1],
      },
      {
        id: 'log-dec-3',
        followUpId: 'fu-extended-dec3',
        snoozedById: 'emp-1', // Alice extended Bob's follow-up on Dec 3!
        snoozedAt: new Date('2026-12-03T05:50:00.000Z'), // 11:20 AM IST
        previousFollowupDate: new Date('2026-12-04T05:30:00.000Z'),
        newFollowupDate: new Date('2026-12-07T09:30:00.000Z'),
        extensionReasonName: 'Customer requested next week',
        recentDescription: null,
        snoozedBy: { id: 'emp-1', name: 'Alice Agent' },
        snoozedByUser: { id: 'emp-1', name: 'Alice Agent' },
        followUp: followUps[2],
      },
    ];

    db.followUp.findMany = async ({ where }: any) => {
      if (where?.OR) {
        return followUps.filter((f) => {
          return where.OR.some((cond: any) => {
            if (cond.completedAt) return inDateRange(f.completedAt, cond.completedAt);
            if (cond.scheduledAt) return inDateRange(f.scheduledAt, cond.scheduledAt);
            if (cond.createdAt) return inDateRange(f.createdAt, cond.createdAt);
            if (cond.activityLogs?.some?.snoozedAt) {
              return f.activityLogs.some((l) => inDateRange(l.snoozedAt, cond.activityLogs.some.snoozedAt));
            }
            return false;
          });
        });
      }
      if (where?.completedAt) {
        return followUps.filter(
          (f) =>
            (!where.status || f.status === where.status) &&
            inDateRange(f.completedAt, where.completedAt) &&
            matchIdFilter(f.assignedToId, where.assignedToId),
        );
      }
      if (where?.scheduledAt?.gte || where?.scheduledAt?.lt) {
        return followUps.filter((f) => inDateRange(f.scheduledAt, where.scheduledAt));
      }
      if (where?.createdAt) {
        return followUps.filter((f) => inDateRange(f.createdAt, where.createdAt));
      }
      if (where?.status === 'PENDING' && where?.scheduledAt?.lt) {
        return followUps.filter((f) => f.status === 'PENDING' && new Date(f.scheduledAt) < new Date(where.scheduledAt.lt));
      }
      return followUps;
    };

    db.followupActivityLog.findMany = async ({ where }: any) =>
      extLogs.filter((l) => matchIdFilter(l.snoozedById, where?.snoozedById) && inDateRange(l.snoozedAt, where?.snoozedAt));

    const summary = await getEmployeeActivitySummary(
      { workspaceId: 'ws-1', userId: 'emp-1', startDate: '2026-12-03', endDate: '2026-12-03' },
      adminActor,
    );

    assert.strictEqual(summary.combined.followups.completed, 1);
    assert.strictEqual(summary.combined.followups.extended, 1, 'Only Dec 3 snooze by Alice should count, NOT Nov 15 snooze');
    assert.strictEqual(summary.combined.followups.extendedItems[0].reason, 'Customer requested next week');

    const latestNotes = await getFollowupsLatestNotesReport(
      { workspaceId: 'ws-1', userId: 'emp-1', startDate: '2026-12-03', endDate: '2026-12-03' },
      adminActor,
    );
    const leaked = latestNotes.filter((n: any) => String(n.latestNote || '').includes('Old Nov'));
    assert.strictEqual(leaked.length, 0, 'Historical Nov note/extension must never leak into Dec 3 LatestNotesReport');

    const perf = await getFollowupsPerformanceReport(
      { workspaceId: 'ws-1', userId: 'emp-1', startDate: '2026-12-03', endDate: '2026-12-03' },
      adminActor,
    );
    assert.strictEqual(perf[0].extendedFollowups, 1);
    assert.strictEqual(perf[0].completedFollowups, 1);
  } finally {
    restorePrisma(snap);
  }
});

test('Working hours distinguish Approved vs Pending, Missing Check-Out, Overnight, and Call timezone bounds', async () => {
  const snap = snapshotPrisma();
  try {
    setupDefaultMocks();

    db.attendanceRecord.findMany = async ({ where }: any) => {
      const records = [
        {
          id: 'att-1',
          workspaceId: 'ws-1',
          userId: 'emp-1',
          date: new Date('2026-12-03T00:00:00.000Z'),
          checkInTime: new Date('2026-12-03T04:00:00.000Z'), // 09:30 AM IST
          checkOutTime: new Date('2026-12-03T12:00:00.000Z'), // 05:30 PM IST (8h)
          workingHours: 8,
          attendanceType: 'OFFICE',
          status: 'PRESENT',
          approvalStatus: 'APPROVED',
          lateMinutes: 0,
          isHoliday: false,
          holidayName: null,
          user: { name: 'Alice Agent' },
        },
        {
          id: 'att-2',
          workspaceId: 'ws-1',
          userId: 'emp-2',
          date: new Date('2026-12-03T00:00:00.000Z'),
          checkInTime: new Date('2026-12-03T04:15:00.000Z'),
          checkOutTime: null, // Missing check-out / active shift
          workingHours: null,
          attendanceType: 'REMOTE',
          status: 'PRESENT',
          approvalStatus: 'PENDING',
          lateMinutes: 15,
          isHoliday: false,
          holidayName: null,
          user: { name: 'Bob Executive' },
        },
        {
          id: 'att-3-overnight',
          workspaceId: 'ws-1',
          userId: 'emp-1',
          date: new Date('2026-12-04T00:00:00.000Z'),
          checkInTime: new Date('2026-12-04T16:30:00.000Z'), // 10:00 PM IST
          checkOutTime: new Date('2026-12-05T00:30:00.000Z'), // 06:00 AM IST next day (8h pending)
          workingHours: 8,
          attendanceType: 'NIGHT',
          status: 'PRESENT',
          approvalStatus: 'PENDING',
          lateMinutes: 0,
          isHoliday: false,
          holidayName: null,
          user: { name: 'Alice Agent' },
        },
      ];
      return records.filter((r) => matchIdFilter(r.userId, where?.userId) && inDateRange(r.date, where?.date));
    };

    const calls = [
      {
        id: 'call-1',
        workspaceId: 'ws-1',
        userId: 'emp-1',
        leadId: 'lead-1',
        connectionStatus: 'CONNECTED',
        submittedAt: new Date('2026-12-02T18:35:00.000Z'), // 00:05 IST Dec 3 (IN)
        session: { durationSeconds: 185 },
        callSession: { localCallDate: '2026-12-03', duration: 185 },
        substage: { name: 'Interested', outcomeCategory: 'POSITIVE' },
        targetStage: { name: 'Proposal' },
        outcomeNotes: 'Shared pricing',
        user: { id: 'emp-1', name: 'Alice Agent', email: 'alice@seeakk.test' },
        lead: { id: 'lead-1', name: 'Malabar Academy', phone: '9876543210' },
      },
      {
        id: 'call-prev-day',
        workspaceId: 'ws-1',
        userId: 'emp-1',
        leadId: 'lead-2',
        connectionStatus: 'NOT_CONNECTED',
        submittedAt: new Date('2026-12-02T18:20:00.000Z'), // 23:50 IST Dec 2 (OUT)
        session: { durationSeconds: null },
        callSession: { localCallDate: '2026-12-02', durationSeconds: null },
        substage: null,
        targetStage: null,
        outcomeNotes: null,
        user: { id: 'emp-1', name: 'Alice Agent', email: 'alice@seeakk.test' },
        lead: { id: 'lead-2', name: 'Other Lead', phone: '1234567890' },
      },
    ];

    db.leadCallOutcome.findMany = async ({ where }: any) =>
      calls.filter((c) => matchIdFilter(c.userId, where?.userId) && inDateRange(c.submittedAt, where?.submittedAt));

    // Multi-user check on Dec 3..4
    const multi = await getEmployeeActivitySummary(
      { workspaceId: 'ws-1', userId: ['emp-1', 'emp-2'], startDate: '2026-12-03', endDate: '2026-12-04' },
      adminActor,
    );

    assert.strictEqual(multi.scope.userMode, 'multiple');
    assert.strictEqual(multi.employees.length, 2);
    assert.strictEqual(multi.combined.attendance.approvedHours, 8);
    assert.strictEqual(multi.combined.attendance.pendingHours, 2, 'Overnight 22:00..06:00 shift clipped at Dec 4 23:59 IST = 2h');
    assert.strictEqual(multi.combined.attendance.hasMissingCheckOut, true);
    assert.strictEqual(multi.combined.calls.totalAttempts, 1);
    assert.strictEqual(multi.combined.calls.recentCalls[0].durationSeconds, 185);

    const multiFullOvernight = await getEmployeeActivitySummary(
      { workspaceId: 'ws-1', userId: ['emp-1', 'emp-2'], startDate: '2026-12-03', endDate: '2026-12-05' },
      adminActor,
    );
    assert.strictEqual(multiFullOvernight.combined.attendance.pendingHours, 8, 'Including Dec 5 captures full 8h overnight shift');

    // Also verify callReports.service uses IST bounds
    const callSummary = await getCallSummaryReport(
      'ws-1',
      'admin-1',
      { viewAll: true, viewAssigned: true, viewOwn: true },
      { userIds: ['emp-1'], startDate: '2026-12-03', endDate: '2026-12-03' },
    );
    assert.strictEqual(callSummary.metrics.totalCalls, 1, 'callReports.service must use IST day boundaries');
    assert.strictEqual(callSummary.metrics.connectedCalls, 1);
  } finally {
    restorePrisma(snap);
  }
});

test('RBAC restricts self-only roles, masks revenue without permission, and controller prevents tenant spoofing', async () => {
  const snap = snapshotPrisma();
  try {
    setupDefaultMocks();

    const restrictedActor = {
      id: 'emp-1',
      role: { name: 'Executive' },
      permissions: ['REPORTS_VIEW', 'LEADS_VIEW_OWN'], // No LEADS_VIEW_ALL, no FINANCE_VIEW
    };

    db.revenueTransaction.findMany = async () => [{ userId: 'emp-1', amount: 50000 }];

    // Restricted user requests emp-2 directly + spoofed workspaceId in query
    let statusCode = 200;
    let payloadBody: any = null;
    const req: any = {
      user: {
        id: 'emp-1',
        workspaceId: 'ws-1',
        name: 'Alice Agent',
        email: 'alice@seeakk.test',
        role: { name: 'Executive' },
        permissions: ['REPORTS_VIEW', 'LEADS_VIEW_OWN'],
      },
      query: { workspaceId: 'ws-OTHER-TENANT', userId: 'emp-2', startDate: '2026-12-03', endDate: '2026-12-03' },
      body: { workspaceId: 'ws-OTHER-TENANT' },
      headers: {},
    };
    const res: any = {
      status(code: number) {
        statusCode = code;
        return this;
      },
      json(body: any) {
        payloadBody = body;
        return this;
      },
    };

    await getEmployeeActivitySummaryController(req, res);
    assert.strictEqual(statusCode, 200);
    assert.strictEqual(payloadBody.success, true);
    // Restricted user requesting unauthorized emp-2 gets 0 permitted selected employees or clamped self scope without emp-2 data
    const returnedIds = (payloadBody.data.employees || []).map((e: any) => e.userId);
    assert.ok(!returnedIds.includes('emp-2'), 'Restricted actor must NEVER access another employee data');
    assert.strictEqual(payloadBody.data.scope.canViewRevenue, false, 'Financial metrics must be masked without FINANCE_VIEW');
    assert.strictEqual(payloadBody.data.combined.leadActivity.revenueGenerated, null);

    // Direct self call still hides revenue without FINANCE_VIEW
    const selfOnlyRes = await getEmployeeActivitySummary(
      { workspaceId: 'ws-1', userId: 'emp-1', startDate: '2026-12-03', endDate: '2026-12-03' },
      restrictedActor,
    );
    assert.strictEqual(selfOnlyRes.employees.length, 1);
    assert.strictEqual(selfOnlyRes.combined.leadActivity.revenueGenerated, null);
  } finally {
    restorePrisma(snap);
  }
});

test('Full Summary Report HTML & Print/PDF export includes all timeline events and escapes XSS payloads', async () => {
  const snap = snapshotPrisma();
  try {
    setupDefaultMocks();

    const xssPayload = '<script>alert("xss")</script>';
    db.leadRemark.findMany = async () => [
      {
        id: 'rem-xss',
        workspaceId: 'ws-1',
        leadId: 'lead-xss',
        createdById: 'emp-1',
        content: `Follow up ${xssPayload}`,
        createdAt: new Date('2026-12-03T08:00:00.000Z'),
        createdBy: { id: 'emp-1', name: 'Alice Agent' },
        lead: { id: 'lead-xss', name: `Lead ${xssPayload}` },
      },
    ];

    const summary = await getEmployeeActivitySummary(
      { workspaceId: 'ws-1', userId: 'emp-1', startDate: '2026-12-03', endDate: '2026-12-03', includeFullTimeline: true },
      adminActor,
    );
    const html = generateEmployeeSummaryExportHtml(summary, {
      mode: 'interactive',
      workspaceName: `WS ${xssPayload}`,
      generatedBy: 'Admin',
    });

    assert.ok(!html.includes('<script>alert("xss")</script>'), 'Raw <script> tag MUST be escaped');
    assert.ok(html.includes('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;'), 'XSS text must appear safely entity-encoded');
    assert.ok(html.includes('1. Employee Working Hours'), 'Section 1 header must be present');
    assert.ok(html.includes('5. Complete Detailed Employee Activity Timeline'), 'Complete timeline section must be present');

    // Controller Print/PDF export ignores pagination and sets inline disposition
    const headers: Record<string, string> = {};
    let sentBody = '';
    const exportReq: any = {
      user: {
        id: 'admin-1',
        workspaceId: 'ws-1',
        name: 'Admin User',
        role: { name: 'Admin' },
        permissions: ['REPORTS_VIEW', 'LEADS_VIEW_ALL', 'FINANCE_VIEW'],
      },
      query: { page: '99', limit: '5' },
      body: { format: 'pdf', filters: { startDate: '2026-12-03', endDate: '2026-12-03', userId: 'emp-1' } },
      headers: {},
    };
    const exportRes: any = {
      setHeader(k: string, v: string) {
        headers[k.toLowerCase()] = v;
      },
      status() {
        return this;
      },
      send(body: string) {
        sentBody = body;
        return this;
      },
      json(body: any) {
        sentBody = JSON.stringify(body);
        return this;
      },
    };

    await exportSummaryReportController(exportReq, exportRes);
    assert.ok(headers['content-disposition'].includes('inline;'), 'PDF mode sets inline Content-Disposition');
    assert.ok(sentBody.includes('onload="window.print()"'), 'PDF mode auto-triggers print');
    assert.ok(sentBody.includes('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;'), 'Controller export preserves XSS escaping');
  } finally {
    restorePrisma(snap);
  }
});

test('LeadTotalAmountHistory uses createdAt (never changedAt), All Users sentinels, missing historical fields & timelineLimit bounds', async () => {
  const snap = snapshotPrisma();
  try {
    setupDefaultMocks();

    let amountWhereCaptured: any = null;
    let amountOrderCaptured: any = null;
    db.leadTotalAmountHistory.findMany = async (args: any) => {
      amountWhereCaptured = args?.where;
      amountOrderCaptured = args?.orderBy;
      return [
        {
          id: 'amt-1',
          leadId: 'lead-amt-1',
          oldAmount: 10000,
          newAmount: 25000,
          changedById: 'emp-1',
          reason: 'Revised package',
          createdAt: new Date('2026-12-04T06:00:00.000Z'),
          lead: { id: 'lead-amt-1', name: 'Apex Academy', sourceId: null, stageId: 'stg-2', assignedToId: 'emp-1', createdById: 'emp-1', deletedAt: null },
        },
      ];
    };

    // Historical incomplete stage transition (missing previous stage & stage name) + empty completion note
    db.leadStageHistory.findMany = async () => [
      {
        id: 'stg-incomplete-1',
        workspaceId: 'ws-1',
        leadId: 'lead-amt-1',
        fromStageId: null,
        fromStageName: null,
        toStageId: 'stg-2',
        toStageName: null,
        changedById: 'emp-1',
        changedAt: new Date('2026-12-04T07:00:00.000Z'),
        lead: { id: 'lead-amt-1', name: 'Apex Academy', sourceId: null, stageId: 'stg-2', assignedToId: 'emp-1', createdById: 'emp-1', deletedAt: null },
      },
    ];

    // 35 remarks to verify timelineLimit=25 slices timeline while keeping KPIs at 35
    db.leadRemark.findMany = async () =>
      Array.from({ length: 35 }, (_, idx) => ({
        id: `rem-${idx + 1}`,
        workspaceId: 'ws-1',
        leadId: 'lead-amt-1',
        createdById: idx % 2 === 0 ? 'emp-1' : 'emp-2',
        text: `Remark note ${idx + 1}`,
        createdAt: new Date(new Date('2026-12-04T08:00:00.000Z').getTime() + idx * 5000),
        createdBy: { id: idx % 2 === 0 ? 'emp-1' : 'emp-2', name: idx % 2 === 0 ? 'Alice Agent' : 'Bob Executive' },
        lead: { id: 'lead-amt-1', name: 'Apex Academy', sourceId: null, stageId: 'stg-2', assignedToId: 'emp-1', createdById: 'emp-1', deletedAt: null },
      }));

    // Test All Users sentinel ('all') + timelineLimit=25
    const allUsersRes = await getEmployeeActivitySummary(
      { workspaceId: 'ws-1', userId: 'all', startDate: '2026-12-04', endDate: '2026-12-04', timelineLimit: 25 },
      adminActor,
    );

    assert.ok(amountWhereCaptured?.createdAt, 'LeadTotalAmountHistory query MUST filter by createdAt');
    assert.strictEqual(amountWhereCaptured?.changedAt, undefined, 'LeadTotalAmountHistory MUST NOT query non-existent changedAt');
    assert.deepStrictEqual(amountOrderCaptured, { createdAt: 'desc' });

    assert.strictEqual(allUsersRes.scope.userMode, 'all');
    assert.strictEqual(allUsersRes.employees.length, 3);
    assert.strictEqual(allUsersRes.combined.leadActivity.remarksAddedCount, 35, 'Full KPI total must remain 35 despite timelineLimit=25');
    assert.strictEqual(allUsersRes.combined.leadActivity.fieldChangesCount, 1);
    assert.strictEqual(allUsersRes.timeline.items.length, 25, 'Timeline page size must respect timelineLimit=25');
    assert.strictEqual(allUsersRes.timeline.total, 37, 'Total timeline events count (35 remarks + 1 amount edit + 1 stage change) must be untruncated');

    const incompleteStageItem = allUsersRes.timeline.items.find((i) => i.id === 'stage-stg-incomplete-1') ||
      (await getEmployeeActivitySummary(
        { workspaceId: 'ws-1', userId: '', startDate: '2026-12-04', endDate: '2026-12-04', timelineLimit: 200 },
        adminActor,
      )).timeline.items.find((i) => i.id === 'stage-stg-incomplete-1');
    assert.ok(incompleteStageItem, 'Historical incomplete stage record must still appear');
    assert.strictEqual(incompleteStageItem?.fromValue, 'Not recorded');
    assert.strictEqual(incompleteStageItem?.toValue, 'Proposal');

    // Test excessive timelineLimit (5000 -> clamped safely to 200)
    const clampedRes = await getEmployeeActivitySummary(
      { workspaceId: 'ws-1', startDate: '2026-12-04', endDate: '2026-12-04', timelineLimit: 5000 },
      adminActor,
    );
    assert.strictEqual(clampedRes.timeline.limit, 200);

    // Test invalid timelineLimit values (-5, NaN) return controlled 400 validation errors via controller
    let invalidStatus = 0;
    let invalidPayload: any = null;
    const badReq: any = {
      user: { id: 'admin-1', workspaceId: 'ws-1', role: { name: 'Admin' }, permissions: ['REPORTS_VIEW'] },
      query: { startDate: '2026-12-04', endDate: '2026-12-04', timelineLimit: '-5' },
      body: {},
    };
    const badRes: any = {
      status(code: number) {
        invalidStatus = code;
        return this;
      },
      json(body: any) {
        invalidPayload = body;
        return this;
      },
    };
    await getEmployeeActivitySummaryController(badReq, badRes);
    assert.strictEqual(invalidStatus, 400);
    assert.strictEqual(invalidPayload?.success, false);
  } finally {
    restorePrisma(snap);
  }
});
