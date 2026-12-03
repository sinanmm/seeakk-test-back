import assert from 'assert';
import prisma from '../config/prisma';
import {
  buildAttendanceSummaryWhere,
  fetchAllAttendanceSummaryBatched,
  getAttendanceSummary,
  resolveAttendanceEffectiveUserFilter,
  resolveAttendanceReportUserScope,
} from '../modules/reports/summary/summaryReports.service';
import {
  buildAttendanceCsvHeaderLine,
  formatAttendanceCsvBatch,
  generateAttendanceExcelBuffer,
  generateAttendanceInteractiveHtml,
  generateAttendancePdfHtml,
} from '../modules/reports/summary/attendanceExport.engine';
import { exportAttendanceReportController } from '../modules/reports/summary/summaryReports.controller';

const db = prisma as any;

/**
 * Generates deterministic synthetic AttendanceRecord objects for testing
 * pagination, multi-page batching, filtering, and export output without touching real DB rows.
 */
const makeMockRecords = (count: number, opts?: { userPrefix?: string; workspaceId?: string }) => {
  const wsId = opts?.workspaceId || 'ws-test-1';
  const prefix = opts?.userPrefix || 'Employee';
  return Array.from({ length: count }, (_, idx) => {
    const day = ((idx % 28) + 1).toString().padStart(2, '0');
    // Reverse chronological dates starting Dec 2026
    const isoDate = new Date(`2026-12-${day}T00:00:00.000Z`);
    const checkIn = new Date(`2026-12-${day}T03:30:00.000Z`); // 09:00 AM IST
    const checkOut = idx % 7 === 0 ? null : new Date(`2026-12-${day}T12:45:00.000Z`); // 06:15 PM IST or missing
    return {
      id: `att-${String(idx + 1).padStart(5, '0')}`,
      workspaceId: wsId,
      userId: `user-${(idx % 5) + 1}`,
      date: isoDate,
      checkInTime: checkIn,
      checkOutTime: checkOut,
      status: idx % 5 === 0 ? 'LATE' : 'PRESENT',
      approvalStatus: idx % 3 === 0 ? 'PENDING' : 'APPROVED',
      approvedBy: idx % 3 === 0 ? null : 'approver-1',
      createdAt: checkIn,
      user: {
        name: `${prefix} ${(idx % 5) + 1}`,
        attendanceSchedule: null,
      },
    };
  });
};

export const runAttendanceReportExportTests = async (): Promise<void> => {
  console.log('--- Running Attendance Report Full Export Tests ---');

  // Snapshot original prisma methods so we restore everything cleanly
  const origAttFindMany = db.attendanceRecord.findMany;
  const origAttCount = db.attendanceRecord.count;
  const origUserFindMany = db.user.findMany;
  const origWorkspaceFindUnique = db.workspace.findUnique;
  const origWorkspaceFindFirst = db.workspace.findFirst;
  const origRolePermFindMany = db.rolePermission.findMany;

  try {
    db.workspace.findUnique = async ({ where }: any) => ({
      id: where.id,
      companyName: 'Seeakk Test Co',
      timeZone: 'Asia/Kolkata',
      currencyLocale: 'INR',
    });
    db.workspace.findFirst = async () => null;
    db.rolePermission.findMany = async () => [];

    // -------------------------------------------------------------------------
    // TEST 1 & 2 & 3: Single-page vs 23-page dataset (230 records), cursor batching,
    // no missing/duplicate rows, and full export independent of current UI page (Page 10)
    // -------------------------------------------------------------------------
    const dataset230 = makeMockRecords(230);
    let capturedWhereQueries: any[] = [];

    db.attendanceRecord.count = async ({ where }: any) => {
      capturedWhereQueries.push(where);
      return dataset230.length;
    };
    db.attendanceRecord.findMany = async (args: any) => {
      if (args.cursor?.id) {
        const idx = dataset230.findIndex((r) => r.id === args.cursor.id);
        const start = idx >= 0 ? idx + (args.skip || 0) : dataset230.length;
        return dataset230.slice(start, start + (args.take || 500));
      }
      const start = args.skip || 0;
      const end = start + (args.take || dataset230.length);
      return dataset230.slice(start, end);
    };
    db.user.findMany = async ({ where }: any) => {
      if (where?.id?.in) {
        return [{ id: 'approver-1', name: 'Manager Approver' }];
      }
      return [];
    };

    // UI paginated query at Page 10 (10/page -> 23 pages) returns ONLY 10 rows
    const uiPage10 = await getAttendanceSummary({
      workspaceId: 'ws-test-1',
      startDate: '2026-12-01',
      endDate: '2026-12-28',
      page: 10,
      limit: 10,
    });
    assert.strictEqual(uiPage10.data.length, 10);
    assert.strictEqual(uiPage10.pagination.total, 230);
    assert.strictEqual(uiPage10.pagination.totalPages, 23);
    // Verify workspace timezone formatting (03:30 UTC -> 09:00 AM IST)
    assert.strictEqual(uiPage10.data[0].checkInTime, '09:00 AM');

    // Full export controller called WHILE viewing Page 10 must return ALL 230 records!
    const streamedChunks: string[] = [];
    const responseHeaders: Record<string, string> = {};
    let responseStatusCode = 200;

    const mockReq: any = {
      user: {
        id: 'admin-1',
        workspaceId: 'ws-test-1',
        role: { name: 'superadmin' },
        name: 'Admin Tester',
      },
      query: {},
      body: {
        format: 'csv',
        filters: {
          workspaceId: 'SPOOFED_WORKSPACE_ID', // MUST be ignored!
          startDate: '2026-12-01',
          endDate: '2026-12-28',
          page: 10,
          limit: 10,
        },
      },
      ip: '127.0.0.1',
      headers: {},
    };
    const mockRes: any = {
      headersSent: false,
      setHeader: (k: string, v: string) => {
        responseHeaders[k.toLowerCase()] = v;
      },
      status: (code: number) => {
        responseStatusCode = code;
        return mockRes;
      },
      write: (chunk: string) => {
        streamedChunks.push(chunk);
        return true;
      },
      end: () => {
        mockRes.headersSent = true;
      },
      send: (body: any) => {
        streamedChunks.push(String(body));
        return mockRes;
      },
      json: (obj: any) => {
        streamedChunks.push(JSON.stringify(obj));
        return mockRes;
      },
    };

    await exportAttendanceReportController(mockReq, mockRes);
    assert.strictEqual(responseStatusCode, 200);
    const fullCsv = streamedChunks.join('');
    const csvLines = fullCsv.trim().split('\n');
    // 1 header row + 230 data rows = 231 lines
    assert.strictEqual(csvLines.length, 231, `Expected 231 CSV lines (header + 230 rows), got ${csvLines.length}`);
    assert.strictEqual(csvLines[0], '"User","Status","Check In","Check Out","Date"');
    // Verify workspace isolation was enforced (not SPOOFED_WORKSPACE_ID)
    assert.ok(capturedWhereQueries.every((w) => w.workspaceId === 'ws-test-1'));
    console.log('✔ Test 1-3 & Security Tenant Isolation: Page 10 view still exported all 230 CSV records with workspaceId enforced');

    // -------------------------------------------------------------------------
    // TEST 4, 5, 6: Combined Date, Multiple Employees, Office, Department, Role, Supervisor Filters
    // -------------------------------------------------------------------------
    db.user.findMany = async ({ where }: any) => {
      if (where?.officeId === 'office-kochi' && where?.departmentId === 'dept-sales') {
        return [{ id: 'user-2' }, { id: 'user-3' }];
      }
      if (where?.roleId === 'role-empty' || where?.OR?.some((c: any) => c.roleId === 'role-empty')) {
        return [];
      }
      return [];
    };

    // Intersection: explicit users [user-1, user-2, user-4] AND office-kochi + dept-sales [user-2, user-3] => ONLY [user-2]
    const combinedFilter = await resolveAttendanceEffectiveUserFilter(
      {
        workspaceId: 'ws-test-1',
        userId: ['user-1', 'user-2', 'user-4'],
        officeId: 'office-kochi',
        departmentId: 'dept-sales',
      },
      { id: 'admin-1', role: { name: 'superadmin' } },
    );
    assert.deepStrictEqual(combinedFilter, { in: ['user-2'] });

    // Empty role/filter must yield { in: [] } (0 records), NEVER fallback to all users!
    const emptyCombinedFilter = await resolveAttendanceEffectiveUserFilter(
      {
        workspaceId: 'ws-test-1',
        role: 'role-empty',
      },
      { id: 'admin-1', role: { name: 'superadmin' } },
    );
    assert.deepStrictEqual(emptyCombinedFilter, { in: [] });

    // Calendar date filtering check (no UTC shift)
    const { where: dateWhere, timeZone } = await buildAttendanceSummaryWhere({
      workspaceId: 'ws-test-1',
      startDate: '2026-12-01',
      endDate: '2026-12-03',
    });
    assert.strictEqual(timeZone, 'Asia/Kolkata');
    assert.strictEqual(dateWhere.date.gte.toISOString(), '2026-12-01T00:00:00.000Z');
    assert.strictEqual(dateWhere.date.lte.toISOString(), '2026-12-03T00:00:00.000Z');
    console.log('✔ Test 4-6: Date range, multi-user, office, department & empty intersection filters verified');

    // -------------------------------------------------------------------------
    // TEST 7 & 8: Empty report & Formula Injection + XSS Sanitization
    // -------------------------------------------------------------------------
    const maliciousRecords = [
      {
        id: 'att-xss',
        user: { name: '=CMD("calc")<script>alert(1)</script>' },
        date: new Date('2026-12-02T00:00:00.000Z'),
        checkInTime: '09:15 AM',
        checkOutTime: null, // missing checkout
        status: 'PRESENT',
      },
    ];

    const sanitizedCsv = buildAttendanceCsvHeaderLine() + formatAttendanceCsvBatch(maliciousRecords);
    assert.ok(sanitizedCsv.includes(`"'=CMD(""calc"")<script>alert(1)</script>"`), 'Formula injection must be escaped with leading apostrophe');
    assert.ok(sanitizedCsv.includes('"—","02 Dec 2026"'), 'Missing check-out must format cleanly as — and calendar date must match');

    const pdfHtml = generateAttendancePdfHtml({
      title: 'Attendance Report',
      workspaceName: 'Test <script>Workspace</script>',
      generatedBy: 'Admin',
      generatedAt: '03 Dec 2026',
      periodText: '01 Dec 2026 — 03 Dec 2026',
      filtersText: 'All Users',
      totalRecords: 230,
      rows: dataset230.map((r) => ({ ...r, checkInTime: '09:00 AM', checkOutTime: r.checkOutTime ? '06:15 PM' : null })),
    });
    assert.ok(pdfHtml.includes('thead { display: table-header-group; }'), 'PDF HTML must repeat table headers across pages');
    assert.ok(pdfHtml.includes('break-inside: avoid'), 'PDF HTML must avoid cutting table rows across page breaks');
    assert.ok(!pdfHtml.includes('<script>Workspace</script>'), 'Workspace XSS payload must be escaped in PDF HTML');
    assert.strictEqual((pdfHtml.match(/<tr /g) || []).length, 230, 'PDF HTML must contain all 230 rows');

    const interactiveHtml = generateAttendanceInteractiveHtml({
      title: 'Attendance Reports',
      workspaceName: 'Seeakk Corp',
      generatedBy: 'Tester',
      generatedAt: '03 Dec 2026',
      periodText: '01 Dec 2026 — 03 Dec 2026',
      filtersText: 'Department: Sales',
      totalRecords: 1,
      rows: maliciousRecords,
    });
    assert.ok(!interactiveHtml.includes('<script>alert(1)</script>'), 'Interactive HTML must escape user-generated <script> markup');
    assert.ok(interactiveHtml.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
    assert.ok(!interactiveHtml.includes('Target Activity'), 'Attendance interactive HTML must NOT include Target Activity');
    assert.ok(!interactiveHtml.includes('Revenue Activity'), 'Attendance interactive HTML must NOT include Revenue Activity');

    // Empty report test
    const emptyInteractive = generateAttendanceInteractiveHtml({
      title: 'Attendance Reports',
      workspaceName: 'Seeakk Corp',
      totalRecords: 0,
      rows: [],
    });
    assert.ok(emptyInteractive.includes('No attendance records found for the selected filters.'));
    assert.ok(emptyInteractive.includes('Showing 0 of 0 records'));

    // Excel workbook generation check
    const xlsxBuffer = await generateAttendanceExcelBuffer({
      title: 'Attendance Report',
      workspaceName: 'Seeakk Corp',
      totalRecords: 230,
      rows: dataset230.map((r) => ({ ...r, checkInTime: '09:00 AM', checkOutTime: '06:15 PM' })),
    });
    assert.ok(Buffer.isBuffer(xlsxBuffer) && xlsxBuffer.length > 1000, 'Valid Excel buffer should be generated for 230 records');
    console.log('✔ Test 7-10 & Test 14: CSV formula neutralization, PDF multi-page layout, Interactive HTML XSS safety & Excel generation passed');

    // -------------------------------------------------------------------------
    // TEST 11: Large dataset cursor batching across multiple batches & max limit guard
    // -------------------------------------------------------------------------
    const largeDataset = makeMockRecords(2300);
    let batchFetchCount = 0;

    db.attendanceRecord.count = async () => largeDataset.length;
    db.attendanceRecord.findMany = async (args: any) => {
      batchFetchCount++;
      if (args.cursor?.id) {
        const idx = largeDataset.findIndex((r) => r.id === args.cursor.id);
        const start = idx >= 0 ? idx + (args.skip || 0) : largeDataset.length;
        return largeDataset.slice(start, start + (args.take || 500));
      }
      return largeDataset.slice(0, args.take || 500);
    };

    const batchedIds: string[] = [];
    let batchCallbackCalls = 0;
    const largeResult = await fetchAllAttendanceSummaryBatched(
      { workspaceId: 'ws-test-1' },
      { id: 'admin-1', role: { name: 'superadmin' } },
      {
        batchSize: 500,
        onBatch: (rows) => {
          batchCallbackCalls++;
          rows.forEach((r) => batchedIds.push(r.id));
        },
      },
    );

    assert.strictEqual(largeResult.total, 2300);
    assert.strictEqual(batchCallbackCalls, 5); // 500 + 500 + 500 + 500 + 300
    assert.strictEqual(batchFetchCount, 5);
    assert.strictEqual(batchedIds.length, 2300);
    assert.strictEqual(new Set(batchedIds).size, 2300, 'Zero duplicate IDs across cursor batches');

    // Verify explicit max limit guard (never silently truncates!)
    await assert.rejects(
      () =>
        fetchAllAttendanceSummaryBatched(
          { workspaceId: 'ws-test-1' },
          { id: 'admin-1', role: { name: 'superadmin' } },
          { maxRecords: 1000 },
        ),
      (err: any) => err?.statusCode === 422 && /exceeds maximum limit/i.test(err.message),
    );
    console.log('✔ Test 11: Large dataset (2,300 records) cursor batching & explicit limit check passed');

    // -------------------------------------------------------------------------
    // TEST 12: Actor RBAC / Supervisor / Own Visibility Restrictions
    // -------------------------------------------------------------------------
    db.user.findMany = async ({ where }: any) => {
      // Simulate recursive supervisor query from getAssignedSubordinateUserIds
      if (where?.supervisorId?.in) {
        if (where.supervisorId.in.includes('sup-1')) {
          return [{ id: 'sub-1' }, { id: 'sub-2' }];
        }
        return [];
      }
      if (where?.officeId === 'office-A') {
        return [{ id: 'staff-office-A' }, { id: 'sub-1' }];
      }
      return [];
    };

    // Supervisor can see only self + subordinates [sup-1, sub-1, sub-2]
    const supScope = await resolveAttendanceReportUserScope('ws-test-1', {
      id: 'sup-1',
      role: { name: 'Executive' },
      permissions: ['REPORTS_VIEW', 'ASSIGNED_USERS_VIEW'],
    });
    assert.deepStrictEqual(supScope, ['sup-1', 'sub-1', 'sub-2']);

    // If supervisor requests unauthorized 'other-user' + permitted 'sub-1', backend intersects strictly to ['sub-1']
    const supFiltered = await resolveAttendanceEffectiveUserFilter(
      { workspaceId: 'ws-test-1', userId: ['sub-1', 'other-user'] },
      { id: 'sup-1', role: { name: 'Executive' }, permissions: ['REPORTS_VIEW', 'ASSIGNED_USERS_VIEW'] },
    );
    assert.deepStrictEqual(supFiltered, { in: ['sub-1'] });

    // Own-only user can see strictly self
    const ownScope = await resolveAttendanceReportUserScope('ws-test-1', {
      id: 'emp-9',
      role: { name: 'Executive' },
      permissions: ['REPORTS_VIEW', 'LEADS_VIEW_OWN', 'DASHBOARD_VIEW_OWN'],
    });
    assert.deepStrictEqual(ownScope, ['emp-9']);
    console.log('✔ Test 12: Role, supervisor, and self-only RBAC isolation verified');

    console.log('✅ All Attendance Report Full Export Tests Passed Successfully!\n');
  } finally {
    db.attendanceRecord.findMany = origAttFindMany;
    db.attendanceRecord.count = origAttCount;
    db.user.findMany = origUserFindMany;
    db.workspace.findUnique = origWorkspaceFindUnique;
    db.workspace.findFirst = origWorkspaceFindFirst;
    db.rolePermission.findMany = origRolePermFindMany;
  }
};

runAttendanceReportExportTests().catch((err) => {
  console.error('❌ Attendance Report Export Test Failed:', err);
  process.exit(1);
});
