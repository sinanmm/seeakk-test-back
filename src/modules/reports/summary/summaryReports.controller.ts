import { Request, Response } from 'express';
import prisma from '../../../config/prisma';
import auditService from '../../../services/Audit/auditService';
import {
  getOverviewCard,
  getTimeline,
  getLeadsSummary,
  getFollowupsSummary,
  getExtensionsSummary,
  getStageMovementsSummary,
  getRevenueSummary,
  getAttendanceSummary,
  fetchAllAttendanceSummaryBatched,
  getTargetsSummary,
  getAuditSummary,
  getLeadUpdates,
  getApprovalsSummary,
  getCompanySummary,
  SummaryActor,
  SummaryFilterDto,
} from './summaryReports.service';
import {
  getFollowupsDetailReport,
  getFollowupsLatestNotesReport,
  getFollowupsPerformanceReport,
} from './followupNotesReports.service';
import { generateSummaryReportPdfReport, generateEmployeeSummaryExportHtml } from './summaryExport.engine';
import { getEmployeeActivitySummary } from './employeeSummary.service';
import {
  buildAttendanceCsvHeaderLine,
  formatAttendanceCsvBatch,
  generateAttendanceExcelBuffer,
  generateAttendanceInteractiveHtml,
  generateAttendancePdfHtml,
} from './attendanceExport.engine';

const buildSummaryActor = (req: Request): SummaryActor => ({
  id: req.user!.id,
  roleId: (req.user as any)?.roleId ?? null,
  role: (req.user as any)?.role ?? null,
  permissions: Array.isArray((req.user as any)?.permissions) ? (req.user as any).permissions : undefined,
  officeId: (req.user as any)?.officeId ?? null,
});

export const getOverviewCardController = async (req: Request, res: Response) => {
  try {
    const workspaceId = req.user?.workspaceId as string;
    if (!workspaceId) {
      return res.status(403).json({ success: false, message: 'Forbidden: Workspace missing' });
    }
    const filters = { ...req.query, workspaceId };
    const data = await getOverviewCard(filters, buildSummaryActor(req));
    res.json({ success: true, data });
  } catch (error: any) {
    res.status(error?.statusCode || 500).json({ success: false, message: error.message });
  }
};

export const getTimelineController = async (req: Request, res: Response) => {
  try {
    const workspaceId = req.user?.workspaceId as string;
    if (!workspaceId) {
      return res.status(403).json({ success: false, message: 'Forbidden: Workspace missing' });
    }
    const filters = { ...req.query, workspaceId };
    res.json({ success: true, ...(await getTimeline(filters, buildSummaryActor(req))) });
  } catch (error: any) {
    res.status(error?.statusCode || 500).json({ success: false, message: error.message });
  }
};

export const getLeadsSummaryController = async (req: Request, res: Response) => {
  try {
    const workspaceId = req.user?.workspaceId as string;
    if (!workspaceId) {
      return res.status(403).json({ success: false, message: 'Forbidden: Workspace missing' });
    }
    const filters = { ...req.query, workspaceId };
    res.json({ success: true, ...(await getLeadsSummary(filters, buildSummaryActor(req))) });
  } catch (error: any) {
    res.status(error?.statusCode || 500).json({ success: false, message: error.message });
  }
};

export const getFollowupsSummaryController = async (req: Request, res: Response) => {
  try {
    const workspaceId = req.user?.workspaceId as string;
    if (!workspaceId) {
      return res.status(403).json({ success: false, message: 'Forbidden: Workspace missing' });
    }
    const filters = { ...req.query, workspaceId };
    res.json({ success: true, ...(await getFollowupsSummary(filters, buildSummaryActor(req))) });
  } catch (error: any) {
    res.status(error?.statusCode || 500).json({ success: false, message: error.message });
  }
};

export const getExtensionsSummaryController = async (req: Request, res: Response) => {
  try {
    const workspaceId = req.user?.workspaceId as string;
    if (!workspaceId) {
      return res.status(403).json({ success: false, message: 'Forbidden: Workspace missing' });
    }
    const filters = { ...req.query, workspaceId };
    res.json({ success: true, ...(await getExtensionsSummary(filters, buildSummaryActor(req))) });
  } catch (error: any) {
    res.status(error?.statusCode || 500).json({ success: false, message: error.message });
  }
};

export const getStageMovementsSummaryController = async (req: Request, res: Response) => {
  try {
    const workspaceId = req.user?.workspaceId as string;
    if (!workspaceId) {
      return res.status(403).json({ success: false, message: 'Forbidden: Workspace missing' });
    }
    const filters = { ...req.query, workspaceId };
    res.json({ success: true, ...(await getStageMovementsSummary(filters, buildSummaryActor(req))) });
  } catch (error: any) {
    res.status(error?.statusCode || 500).json({ success: false, message: error.message });
  }
};

export const getRevenueSummaryController = async (req: Request, res: Response) => {
  try {
    const workspaceId = req.user?.workspaceId as string;
    if (!workspaceId) {
      return res.status(403).json({ success: false, message: 'Forbidden: Workspace missing' });
    }
    const filters = { ...req.query, workspaceId };
    res.json({ success: true, ...(await getRevenueSummary(filters, buildSummaryActor(req))) });
  } catch (error: any) {
    res.status(error?.statusCode || 500).json({ success: false, message: error.message });
  }
};

export const getAttendanceSummaryController = async (req: Request, res: Response) => {
  try {
    const workspaceId = req.user?.workspaceId as string;
    if (!workspaceId) {
      return res.status(403).json({ success: false, message: 'Forbidden: Workspace missing' });
    }
    const filters = { ...req.query, workspaceId };
    res.json({ success: true, ...(await getAttendanceSummary(filters, buildSummaryActor(req))) });
  } catch (error: any) {
    res.status(error?.statusCode || 500).json({ success: false, message: error.message });
  }
};

export const getTargetsSummaryController = async (req: Request, res: Response) => {
  try {
    const workspaceId = req.user?.workspaceId as string;
    if (!workspaceId) {
      return res.status(403).json({ success: false, message: 'Forbidden: Workspace missing' });
    }
    const filters = { ...req.query, workspaceId };
    res.json({ success: true, ...(await getTargetsSummary(filters, buildSummaryActor(req))) });
  } catch (error: any) {
    res.status(error?.statusCode || 500).json({ success: false, message: error.message });
  }
};

export const getAuditSummaryController = async (req: Request, res: Response) => {
  try {
    const workspaceId = req.user?.workspaceId as string;
    if (!workspaceId) {
      return res.status(403).json({ success: false, message: 'Forbidden: Workspace missing' });
    }
    const filters = { ...req.query, workspaceId };
    res.json({ success: true, ...(await getAuditSummary(filters, buildSummaryActor(req))) });
  } catch (error: any) {
    res.status(error?.statusCode || 500).json({ success: false, message: error.message });
  }
};

export const getLeadUpdatesController = async (req: Request, res: Response) => {
  try {
    const workspaceId = req.user?.workspaceId as string;
    if (!workspaceId) {
      return res.status(403).json({ success: false, message: 'Forbidden: Workspace missing' });
    }
    const filters = { ...req.query, workspaceId };
    res.json({ success: true, ...(await getLeadUpdates(filters, buildSummaryActor(req))) });
  } catch (error: any) {
    res.status(error?.statusCode || 500).json({ success: false, message: error.message });
  }
};

export const getApprovalsSummaryController = async (req: Request, res: Response) => {
  try {
    const workspaceId = req.user?.workspaceId as string;
    if (!workspaceId) {
      return res.status(403).json({ success: false, message: 'Forbidden: Workspace missing' });
    }
    const filters = { ...req.query, workspaceId };
    res.json({ success: true, ...(await getApprovalsSummary(filters, buildSummaryActor(req))) });
  } catch (error: any) {
    res.status(error?.statusCode || 500).json({ success: false, message: error.message });
  }
};

export const getCompanySummaryController = async (req: Request, res: Response) => {
  try {
    const workspaceId = req.user?.workspaceId as string;
    if (!workspaceId) {
      return res.status(403).json({ success: false, message: 'Forbidden: Workspace missing' });
    }
    const filters = { ...req.query, workspaceId };
    res.json({ success: true, ...(await getCompanySummary(filters, buildSummaryActor(req))) });
  } catch (error: any) {
    res.status(error?.statusCode || 500).json({ success: false, message: error.message });
  }
};

export const getFollowupsDetailReportController = async (req: Request, res: Response) => {
  try {
    const workspaceId = req.user?.workspaceId as string;
    if (!workspaceId) {
      return res.status(403).json({ success: false, message: 'Forbidden: Workspace missing' });
    }
    const filters = { ...req.query, workspaceId };
    res.json({ success: true, ...(await getFollowupsDetailReport(filters, buildSummaryActor(req))) });
  } catch (error: any) {
    res.status(error?.statusCode || 500).json({ success: false, message: error.message });
  }
};

export const getFollowupsPerformanceReportController = async (req: Request, res: Response) => {
  try {
    const workspaceId = req.user?.workspaceId as string;
    if (!workspaceId) {
      return res.status(403).json({ success: false, message: 'Forbidden: Workspace missing' });
    }
    const filters = { ...req.query, workspaceId };
    const data = await getFollowupsPerformanceReport(filters, buildSummaryActor(req));
    res.json({ success: true, data });
  } catch (error: any) {
    res.status(error?.statusCode || 500).json({ success: false, message: error.message });
  }
};

export const getFollowupsLatestNotesReportController = async (req: Request, res: Response) => {
  try {
    const workspaceId = req.user?.workspaceId as string;
    if (!workspaceId) {
      return res.status(403).json({ success: false, message: 'Forbidden: Workspace missing' });
    }
    const filters = { ...req.query, workspaceId };
    const data = await getFollowupsLatestNotesReport(filters, buildSummaryActor(req));
    res.json({ success: true, data });
  } catch (error: any) {
    res.status(error?.statusCode || 500).json({ success: false, message: error.message });
  }
};

export const getEmployeeActivitySummaryController = async (req: Request, res: Response) => {
  try {
    const workspaceId = req.user?.workspaceId as string;
    if (!workspaceId) {
      return res.status(403).json({ success: false, message: 'Forbidden: Workspace missing' });
    }
    const bodyFilters =
      req.body && typeof req.body.filters === 'object' && req.body.filters !== null
        ? req.body.filters
        : {};
    const mergedRaw = {
      ...req.query,
      ...(typeof req.body === 'object' && req.body !== null ? req.body : {}),
      ...bodyFilters,
    };
    const {
      workspaceId: _ignoredWorkspaceId,
      filters: _ignoredNested,
      ...cleanFilters
    } = mergedRaw as Record<string, any>;

    const data = await getEmployeeActivitySummary(
      { ...cleanFilters, workspaceId },
      buildSummaryActor(req),
    );
    return res.json({ success: true, data });
  } catch (error: any) {
    const status = Number(error?.statusCode) || 500;
    console.error('[SummaryReports] getEmployeeActivitySummary failed', {
      status,
      workspaceId: req.user?.workspaceId,
      actorId: req.user?.id,
      errorName: error?.name,
      errorCode: error?.code,
      message: error?.message,
      stack: status >= 500 ? error?.stack : undefined,
    });
    return res.status(status).json({
      success: false,
      message: status >= 500 ? 'Internal Server Error: Something went wrong on our end.' : error.message,
    });
  }
};

export const exportSummaryReportController = async (req: Request, res: Response) => {
  try {
    const workspaceId = req.user?.workspaceId as string;
    if (!workspaceId) {
      return res.status(403).json({ success: false, message: 'Forbidden: Workspace missing' });
    }

    const bodyFilters =
      req.body && typeof req.body.filters === 'object' && req.body.filters !== null
        ? req.body.filters
        : {};
    const mergedRaw = {
      ...req.query,
      ...(typeof req.body === 'object' && req.body !== null ? req.body : {}),
      ...bodyFilters,
    };
    const {
      workspaceId: _ignoredWorkspaceId,
      format: _ignoredFormat,
      filters: _ignoredNested,
      filterSummary,
      page: _ignoredPage,
      limit: _ignoredLimit,
      ...cleanFilters
    } = mergedRaw as Record<string, any>;

    if (typeof cleanFilters.userId === 'string' && cleanFilters.userId.includes(',')) {
      cleanFilters.userId = cleanFilters.userId
        .split(',')
        .map((v: string) => v.trim())
        .filter(Boolean);
    }

    const formatRaw = String(req.body?.format || req.query?.format || 'html').toLowerCase();
    const mode = formatRaw === 'pdf' ? 'pdf' : 'interactive';
    const actor = buildSummaryActor(req);

    const summaryData = await getEmployeeActivitySummary(
      { ...cleanFilters, workspaceId, includeFullTimeline: true },
      actor,
    );

    const filterParts: string[] = [];
    if (filterSummary?.usersLabel) {
      filterParts.push(`Users: ${filterSummary.usersLabel}`);
    } else if (summaryData.scope.userMode === 'all') {
      filterParts.push(`Users: All Permitted Users (${summaryData.scope.selectedUserCount})`);
    } else {
      filterParts.push(
        `Users: ${summaryData.employees.map((e) => e.name).join(', ') || `${summaryData.scope.selectedUserCount} selected`}`,
      );
    }
    if (filterSummary?.officeLabel) filterParts.push(`Office: ${filterSummary.officeLabel}`);
    if (filterSummary?.departmentLabel) filterParts.push(`Department: ${filterSummary.departmentLabel}`);
    if (filterSummary?.roleLabel) filterParts.push(`Role: ${filterSummary.roleLabel}`);
    if (filterSummary?.supervisorLabel) filterParts.push(`Supervisor: ${filterSummary.supervisorLabel}`);
    const filtersText = filterParts.join(' | ');

    let workspaceName = (req.user as any)?.workspace?.companyName || (req.user as any)?.workspaceName || '';
    if (!workspaceName) {
      const ws = await prisma.workspace.findUnique({
        where: { id: workspaceId },
        select: { companyName: true },
      });
      workspaceName = ws?.companyName || 'Seeakk Workspace';
    }

    const generatedBy = req.user?.name || req.user?.email || 'System User';
    const generatedAt = new Date().toLocaleString();

    const html = generateEmployeeSummaryExportHtml(summaryData, {
      mode,
      title: 'Employee Activity & Performance Summary Report',
      workspaceName,
      generatedBy,
      generatedAt,
      filtersText,
    });

    void auditService
      .log({
        userId: req.user!.id,
        workspaceId,
        action: 'SUMMARY_REPORT_EXPORTED',
        entityType: 'SummaryReport',
        entityId: workspaceId,
        details: {
          format: mode,
          startDate: summaryData.period.startDate,
          endDate: summaryData.period.endDate,
          selectedUserCount: summaryData.scope.selectedUserCount,
          timelineTotal: summaryData.timeline.total,
        },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      })
      .catch(() => { });

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    if (mode === 'pdf') {
      res.setHeader('Content-Disposition', `inline; filename="Seeakk_Summary_Report_Print_${Date.now()}.html"`);
    } else {
      res.setHeader('Content-Disposition', `attachment; filename="Seeakk_Summary_Report_Interactive_${Date.now()}.html"`);
    }
    return res.status(200).send(html);
  } catch (error: any) {
    const status = Number(error?.statusCode) || 500;
    console.error('[SummaryReports] exportSummaryReport failed', {
      status,
      workspaceId: req.user?.workspaceId,
      actorId: req.user?.id,
      errorName: error?.name,
      errorCode: error?.code,
      message: error?.message,
      stack: status >= 500 ? error?.stack : undefined,
    });
    return res.status(status).json({
      success: false,
      message: status >= 500 ? 'Internal Server Error: Something went wrong on our end.' : error.message,
    });
  }
};

export const exportAttendanceReportController = async (req: Request, res: Response) => {
  try {
    const workspaceId = req.user?.workspaceId as string;
    if (!workspaceId) {
      return res.status(403).json({ success: false, message: 'Forbidden: Workspace missing' });
    }

    const bodyFilters =
      req.body && typeof req.body.filters === 'object' && req.body.filters !== null
        ? req.body.filters
        : {};
    const mergedRaw = {
      ...req.query,
      ...(typeof req.body === 'object' && req.body !== null ? req.body : {}),
      ...bodyFilters,
    };

    const {
      workspaceId: _ignoredWorkspaceId,
      page: _ignoredPage,
      limit: _ignoredLimit,
      format: _ignoredFormat,
      filters: _ignoredNested,
      filterSummary,
      ...cleanFilters
    } = mergedRaw as Record<string, any>;

    // Normalize array/comma-separated userId
    if (typeof cleanFilters.userId === 'string' && cleanFilters.userId.includes(',')) {
      cleanFilters.userId = cleanFilters.userId
        .split(',')
        .map((v: string) => v.trim())
        .filter(Boolean);
    }

    const exportFilters: SummaryFilterDto = {
      ...cleanFilters,
      workspaceId,
    };

    const format = String(req.body?.format || req.query?.format || 'csv').toLowerCase();
    const actor = buildSummaryActor(req);

    const periodText = `${exportFilters.startDate || 'Start'} — ${exportFilters.endDate || 'End'}`;
    const filterParts: string[] = [];
    if (filterSummary?.usersLabel) {
      filterParts.push(`Users: ${filterSummary.usersLabel}`);
    } else if (exportFilters.userId) {
      filterParts.push(
        `Users: ${Array.isArray(exportFilters.userId) ? `${exportFilters.userId.length} selected` : '1 selected'}`,
      );
    } else {
      filterParts.push('Users: All Permitted Users');
    }
    if (filterSummary?.officeLabel) filterParts.push(`Office: ${filterSummary.officeLabel}`);
    if (filterSummary?.departmentLabel) filterParts.push(`Department: ${filterSummary.departmentLabel}`);
    if (filterSummary?.roleLabel) filterParts.push(`Role: ${filterSummary.roleLabel}`);
    if (filterSummary?.supervisorLabel) filterParts.push(`Supervisor: ${filterSummary.supervisorLabel}`);
    const filtersText = filterParts.join(' | ');

    let workspaceName = (req.user as any)?.workspace?.companyName || (req.user as any)?.workspaceName || '';
    if (!workspaceName) {
      const ws = await prisma.workspace.findUnique({
        where: { id: workspaceId },
        select: { companyName: true },
      });
      workspaceName = ws?.companyName || 'Seeakk Workspace';
    }

    const generatedBy = req.user?.name || req.user?.email || 'System User';
    const generatedAt = new Date().toLocaleString();

    if (format === 'csv') {
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="attendance-report-${Date.now()}.csv"`);

      let headersWritten = false;
      const writeHeadersOnce = () => {
        if (!headersWritten) {
          res.write(buildAttendanceCsvHeaderLine());
          headersWritten = true;
        }
      };

      const { total } = await fetchAllAttendanceSummaryBatched(exportFilters, actor, {
        onBatch: (batch) => {
          writeHeadersOnce();
          const chunk = formatAttendanceCsvBatch(batch);
          if (chunk) {
            res.write(chunk);
          }
        },
      });

      writeHeadersOnce();
      res.end();

      void auditService
        .log({
          userId: req.user!.id,
          workspaceId,
          action: 'ATTENDANCE_REPORT_EXPORTED',
          entityType: 'AttendanceReport',
          entityId: workspaceId,
          details: { format: 'csv', totalRecords: total, startDate: exportFilters.startDate, endDate: exportFilters.endDate },
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
        })
        .catch(() => { });
      return;
    }

    const { data: allRows, total } = await fetchAllAttendanceSummaryBatched(exportFilters, actor);

    void auditService
      .log({
        userId: req.user!.id,
        workspaceId,
        action: 'ATTENDANCE_REPORT_EXPORTED',
        entityType: 'AttendanceReport',
        entityId: workspaceId,
        details: { format, totalRecords: total, startDate: exportFilters.startDate, endDate: exportFilters.endDate },
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
      })
      .catch(() => { });

    if (format === 'xlsx') {
      const excelBuffer = await generateAttendanceExcelBuffer({
        title: 'Attendance Report',
        workspaceName,
        generatedBy,
        generatedAt,
        periodText,
        filtersText,
        totalRecords: total,
        rows: allRows,
      });

      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
      res.setHeader('Content-Disposition', `attachment; filename="attendance-report-${Date.now()}.xlsx"`);
      return res.status(200).send(excelBuffer);
    }

    if (format === 'pdf') {
      const pdfHtml = generateAttendancePdfHtml({
        title: 'Attendance Report',
        workspaceName,
        generatedBy,
        generatedAt,
        periodText,
        filtersText,
        totalRecords: total,
        rows: allRows,
      });

      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Content-Disposition', `inline; filename="Seeakk_Attendance_Report_Print_${Date.now()}.html"`);
      return res.status(200).send(pdfHtml);
    }

    // Default / Interactive HTML Report ('html')
    const interactiveHtml = generateAttendanceInteractiveHtml({
      title: 'Attendance Reports',
      workspaceName,
      generatedBy,
      generatedAt,
      periodText,
      filtersText,
      totalRecords: total,
      rows: allRows,
    });

    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="Seeakk_Attendance_Report_Interactive_${Date.now()}.html"`);
    return res.status(200).send(interactiveHtml);
  } catch (error: any) {
    if (!res.headersSent) {
      return res.status(error?.statusCode || 500).json({ success: false, message: error.message });
    }
    res.end();
  }
};
