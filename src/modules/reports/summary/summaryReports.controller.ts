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
import { generateSummaryReportPdfReport } from './summaryExport.engine';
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
    const filters = {
      workspaceId: req.user?.workspaceId as string,
      ...req.query,
    };
    const data = await getOverviewCard(filters);
    res.json({ success: true, data });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const getTimelineController = async (req: Request, res: Response) => {
  try {
    const filters = { workspaceId: req.user?.workspaceId as string, ...req.query };
    res.json({ success: true, ...(await getTimeline(filters)) });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const getLeadsSummaryController = async (req: Request, res: Response) => {
  try {
    const filters = { workspaceId: req.user?.workspaceId as string, ...req.query };
    res.json({ success: true, ...(await getLeadsSummary(filters)) });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const getFollowupsSummaryController = async (req: Request, res: Response) => {
  try {
    const filters = { workspaceId: req.user?.workspaceId as string, ...req.query };
    res.json({ success: true, ...(await getFollowupsSummary(filters)) });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const getExtensionsSummaryController = async (req: Request, res: Response) => {
  try {
    const filters = { workspaceId: req.user?.workspaceId as string, ...req.query };
    res.json({ success: true, ...(await getExtensionsSummary(filters)) });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const getStageMovementsSummaryController = async (req: Request, res: Response) => {
  try {
    const filters = { workspaceId: req.user?.workspaceId as string, ...req.query };
    res.json({ success: true, ...(await getStageMovementsSummary(filters)) });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const getRevenueSummaryController = async (req: Request, res: Response) => {
  try {
    const filters = { workspaceId: req.user?.workspaceId as string, ...req.query };
    res.json({ success: true, ...(await getRevenueSummary(filters)) });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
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
    const filters = { workspaceId: req.user?.workspaceId as string, ...req.query };
    res.json({ success: true, ...(await getTargetsSummary(filters)) });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const getAuditSummaryController = async (req: Request, res: Response) => {
  try {
    const filters = { workspaceId: req.user?.workspaceId as string, ...req.query };
    res.json({ success: true, ...(await getAuditSummary(filters)) });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const getLeadUpdatesController = async (req: Request, res: Response) => {
  try {
    const filters = { workspaceId: req.user?.workspaceId as string, ...req.query };
    res.json({ success: true, ...(await getLeadUpdates(filters)) });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const getApprovalsSummaryController = async (req: Request, res: Response) => {
  try {
    const filters = { workspaceId: req.user?.workspaceId as string, ...req.query };
    res.json({ success: true, ...(await getApprovalsSummary(filters)) });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const getCompanySummaryController = async (req: Request, res: Response) => {
  try {
    const filters = { workspaceId: req.user?.workspaceId as string, ...req.query };
    res.json({ success: true, ...(await getCompanySummary(filters)) });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const getFollowupsDetailReportController = async (req: Request, res: Response) => {
  try {
    const filters = { workspaceId: req.user?.workspaceId as string, ...req.query };
    res.json({ success: true, ...(await getFollowupsDetailReport(filters)) });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const getFollowupsPerformanceReportController = async (req: Request, res: Response) => {
  try {
    const filters = { workspaceId: req.user?.workspaceId as string, ...req.query };
    const data = await getFollowupsPerformanceReport(filters);
    res.json({ success: true, data });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const getFollowupsLatestNotesReportController = async (req: Request, res: Response) => {
  try {
    const filters = { workspaceId: req.user?.workspaceId as string, ...req.query };
    const data = await getFollowupsLatestNotesReport(filters);
    res.json({ success: true, data });
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
  }
};

export const exportSummaryReportController = async (req: Request, res: Response) => {
  try {
    const rawFilters = { ...req.query, ...req.body };
    const filters = { workspaceId: req.user?.workspaceId as string, ...rawFilters };
    const summaryData = await getCompanySummary(filters);
    const userStats = summaryData.userStats || [];

    const totalRevenue = userStats.reduce((sum: number, u: any) => sum + (u.revenueGenerated || 0), 0);
    const totalLeads = userStats.reduce((sum: number, u: any) => sum + (u.leadsCreated || 0), 0);

    const pdfHtmlStr = generateSummaryReportPdfReport({
      title: 'Company-Wide Activity & Performance Report',
      workspaceName: (req.user as any)?.workspaceName || 'Seeakk Workspace',
      generatedBy: req.user?.name || req.user?.email,
      generatedAt: new Date().toLocaleString(),
      periodText: `${filters.startDate ? new Date(filters.startDate as string).toLocaleDateString() : 'Start'} — ${filters.endDate ? new Date(filters.endDate as string).toLocaleDateString() : 'End'}`,
      filtersText: `Users: ${filters.userId ? (Array.isArray(filters.userId) ? filters.userId.length + ' selected' : '1 selected') : 'All Users'}`,
      totalRevenue,
      totalLeads,
      userStats,
    });

    res.setHeader('Content-Type', 'text/html');
    res.setHeader('Content-Disposition', `attachment; filename="Seeakk_Summary_Report_${Date.now()}.html"`);
    return res.status(200).send(pdfHtmlStr);
  } catch (error: any) {
    res.status(500).json({ success: false, message: error.message });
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
        .catch(() => {});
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
      .catch(() => {});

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
