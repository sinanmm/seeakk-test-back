import { sanitizeCsvRow, sanitizeExcelCell } from '../../../utils/excelSanitizer';
import { generateExcelBuffer } from '../genericExport.engine';

export interface AttendanceExportRowInput {
  id?: string;
  user?: {
    name?: string | null;
    email?: string | null;
  } | null;
  date: Date | string;
  checkInTime?: string | null;
  checkOutTime?: string | null;
  status?: string | null;
  approvalStatus?: string | null;
  workingHours?: number | null;
}

export interface NormalizedAttendanceExportRow {
  userName: string;
  date: string;
  checkIn: string;
  checkOut: string;
  status: string;
}

export interface AttendanceExportHtmlOptions {
  title: string;
  workspaceName?: string;
  generatedBy?: string;
  generatedAt?: string;
  periodText?: string;
  filtersText?: string;
  totalRecords: number;
  rows: AttendanceExportRowInput[];
}

export const escapeHtml = (value: unknown): string => {
  const str = String(value ?? '');
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
};

/**
 * Format an AttendanceRecord calendar date (@db.Date / YYYY-MM-DD / ISO midnight)
 * without introducing UTC offset day shifts.
 */
export const formatAttendanceCalendarDate = (dateInput?: Date | string | null): string => {
  if (!dateInput) return '—';

  if (typeof dateInput === 'string') {
    const match = dateInput.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (match) {
      const utcDate = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
      return new Intl.DateTimeFormat('en-GB', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC',
      }).format(utcDate);
    }
    const parsed = new Date(dateInput);
    if (Number.isNaN(parsed.getTime())) return '—';
    return new Intl.DateTimeFormat('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(parsed);
  }

  if (dateInput instanceof Date && !Number.isNaN(dateInput.getTime())) {
    return new Intl.DateTimeFormat('en-GB', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    }).format(dateInput);
  }

  return '—';
};

export const normalizeAttendanceExportRow = (
  record: AttendanceExportRowInput,
): NormalizedAttendanceExportRow => {
  return {
    userName: record.user?.name?.trim() || '—',
    date: formatAttendanceCalendarDate(record.date),
    checkIn: record.checkInTime || '—',
    checkOut: record.checkOutTime || '—',
    status: record.status || 'PRESENT',
  };
};

export const ATTENDANCE_CSV_HEADERS = ['User', 'Status', 'Check In', 'Check Out', 'Date'];

const escapeCsvField = (value: unknown): string =>
  `"${String(value ?? '').replace(/"/g, '""')}"`;

export const buildAttendanceCsvHeaderLine = (): string =>
  ATTENDANCE_CSV_HEADERS.map(escapeCsvField).join(',') + '\n';

export const formatAttendanceCsvBatch = (records: AttendanceExportRowInput[]): string => {
  if (!records || records.length === 0) return '';
  return (
    records
      .map((record) => {
        const normalized = normalizeAttendanceExportRow(record);
        const sanitized = sanitizeCsvRow([
          normalized.userName,
          normalized.status,
          normalized.checkIn,
          normalized.checkOut,
          normalized.date,
        ]);
        return sanitized.map(escapeCsvField).join(',');
      })
      .join('\n') + '\n'
  );
};

export const generateAttendanceExcelBuffer = async (
  options: AttendanceExportHtmlOptions,
): Promise<Buffer> => {
  const columns = [
    { header: 'User', key: 'userName', width: 28, type: 'text' as const },
    { header: 'Status', key: 'status', width: 16, type: 'text' as const },
    { header: 'Check In', key: 'checkIn', width: 16, type: 'text' as const },
    { header: 'Check Out', key: 'checkOut', width: 16, type: 'text' as const },
    { header: 'Date', key: 'date', width: 18, type: 'text' as const },
  ];

  const detailedData = options.rows.map((record) => {
    const normalized = normalizeAttendanceExportRow(record);
    return {
      userName: sanitizeExcelCell(normalized.userName),
      status: sanitizeExcelCell(normalized.status),
      checkIn: sanitizeExcelCell(normalized.checkIn),
      checkOut: sanitizeExcelCell(normalized.checkOut),
      date: sanitizeExcelCell(normalized.date),
    };
  });

  return generateExcelBuffer({
    title: options.title,
    workspaceName: options.workspaceName,
    generatedBy: options.generatedBy,
    generatedAt: options.generatedAt,
    periodText: options.periodText,
    filtersText: options.filtersText,
    detailedColumns: columns,
    detailedData,
  });
};

const renderAttendanceTableRowsHtml = (records: AttendanceExportRowInput[]): string => {
  if (!records || records.length === 0) {
    return `<tr><td colspan="5" style="padding: 28px; text-align: center; color: #64748b;">No attendance records found for the selected filters.</td></tr>`;
  }

  return records
    .map((record, index) => {
      const normalized = normalizeAttendanceExportRow(record);
      const bg = index % 2 === 1 ? '#f8fafc' : '#ffffff';
      return `<tr style="background: ${bg}; border-bottom: 1px solid #e2e8f0;" data-status="${escapeHtml(normalized.status.toUpperCase())}">
        <td style="padding: 9px 12px; font-weight: 700; color: #0f172a;">${escapeHtml(normalized.userName)}</td>
        <td style="padding: 9px 12px; color: #475569; white-space: nowrap;">${escapeHtml(normalized.date)}</td>
        <td style="padding: 9px 12px; color: #334155; white-space: nowrap;">${escapeHtml(normalized.checkIn)}</td>
        <td style="padding: 9px 12px; color: #334155; white-space: nowrap;">${escapeHtml(normalized.checkOut)}</td>
        <td style="padding: 9px 12px; text-align: right; white-space: nowrap;">
          <span class="status-pill">${escapeHtml(normalized.status)}</span>
        </td>
      </tr>`;
    })
    .join('\n');
};

/**
 * Generates a dedicated multi-page Printable / PDF HTML document containing ALL
 * matching Attendance Report records with repeating table headers and page-safe row breaks.
 */
export const generateAttendancePdfHtml = (options: AttendanceExportHtmlOptions): string => {
  const {
    title = 'Attendance Report',
    workspaceName = 'Seeakk Workspace',
    generatedBy = 'System User',
    generatedAt = new Date().toLocaleString(),
    periodText = 'Selected Period',
    filtersText = 'All Users',
    totalRecords = options.rows.length,
    rows = [],
  } = options;

  const rowsHtml = renderAttendanceTableRowsHtml(rows);

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(title)} — Print / PDF</title>
  <style>
    @page { size: portrait; margin: 12mm; }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; color: #0f172a; background: #ffffff; font-size: 12px; line-height: 1.4; }
    .page-header { border-bottom: 2px solid #059669; padding-bottom: 12px; margin-bottom: 14px; display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; }
    .workspace { font-size: 18px; font-weight: 900; color: #0f172a; }
    .report-title { font-size: 14px; font-weight: 700; color: #059669; margin-top: 2px; }
    .meta { text-align: right; font-size: 11px; color: #475569; line-height: 1.5; }
    .filters-summary { background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 8px; padding: 8px 12px; margin-bottom: 14px; font-size: 11px; color: #334155; display: flex; flex-wrap: wrap; gap: 16px; }
    table { width: 100%; border-collapse: collapse; font-size: 11.5px; text-align: left; }
    thead { display: table-header-group; }
    thead th { background: #f1f5f9; border-top: 1px solid #cbd5e1; border-bottom: 2px solid #94a3b8; padding: 8px 12px; font-size: 10px; font-weight: 800; color: #334155; text-transform: uppercase; letter-spacing: 0.4px; }
    tr { break-inside: avoid; page-break-inside: avoid; }
    td { border-bottom: 1px solid #e2e8f0; }
    .status-pill { display: inline-block; padding: 2px 8px; border-radius: 9999px; font-size: 10px; font-weight: 700; background: #f1f5f9; color: #334155; border: 1px solid #cbd5e1; }
    .footer { margin-top: 16px; padding-top: 8px; border-top: 1px solid #e2e8f0; font-size: 10px; color: #64748b; text-align: center; }
    .no-print-bar { margin-bottom: 12px; display: flex; justify-content: flex-end; gap: 8px; }
    .btn-print { background: #059669; color: #fff; border: none; padding: 7px 14px; border-radius: 6px; font-weight: 700; font-size: 12px; cursor: pointer; }
    @media print {
      .no-print-bar { display: none !important; }
      body { padding: 0; }
    }
  </style>
</head>
<body onload="window.print()">
  <div class="no-print-bar">
    <button type="button" class="btn-print" onclick="window.print()">Print / Save as PDF</button>
  </div>
  <div class="page-header">
    <div>
      <div class="workspace">${escapeHtml(workspaceName)}</div>
      <div class="report-title">${escapeHtml(title)}</div>
    </div>
    <div class="meta">
      <div><strong>Generated By:</strong> ${escapeHtml(generatedBy)}</div>
      <div><strong>Generated At:</strong> ${escapeHtml(generatedAt)}</div>
      <div><strong>Total Records:</strong> ${escapeHtml(totalRecords)}</div>
    </div>
  </div>
  <div class="filters-summary">
    <div><strong>Period:</strong> ${escapeHtml(periodText)}</div>
    <div><strong>Filters:</strong> ${escapeHtml(filtersText)}</div>
  </div>
  <table>
    <thead>
      <tr>
        <th>User</th>
        <th>Date</th>
        <th>Check In</th>
        <th>Check Out</th>
        <th style="text-align: right;">Status</th>
      </tr>
    </thead>
    <tbody>
      ${rowsHtml}
    </tbody>
  </table>
  <div class="footer">
    SEEAKK Attendance Report • Complete Export (${escapeHtml(totalRecords)} records) • ${escapeHtml(generatedAt)}
  </div>
</body>
</html>`;
};

/**
 * Generates a standalone, XSS-safe Interactive HTML Attendance Report
 * containing every matching record across all pages.
 */
export const generateAttendanceInteractiveHtml = (options: AttendanceExportHtmlOptions): string => {
  const {
    title = 'Attendance Reports',
    workspaceName = 'Seeakk Workspace',
    generatedBy = 'System User',
    generatedAt = new Date().toLocaleString(),
    periodText = 'Selected Period',
    filtersText = 'All Users',
    totalRecords = options.rows.length,
    rows = [],
  } = options;

  const normalizedRows = rows.map(normalizeAttendanceExportRow);
  const distinctStatuses = Array.from(new Set(normalizedRows.map((r) => r.status))).sort();
  const statusOptionsHtml = distinctStatuses
    .map((st) => `<option value="${escapeHtml(st)}">${escapeHtml(st)}</option>`)
    .join('');

  const rowsHtml = renderAttendanceTableRowsHtml(rows);

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>${escapeHtml(title)} — Interactive Attendance Report</title>
  <style>
    @page { size: portrait; margin: 12mm; }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; background: #f8fafc; color: #0f172a; padding: 24px; }
    .container { max-width: 1200px; margin: 0 auto; background: #ffffff; border: 1px solid #e2e8f0; border-radius: 16px; padding: 24px; box-shadow: 0 4px 12px rgba(15, 23, 42, 0.05); }
    .header { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-start; gap: 16px; border-bottom: 3px solid #10b981; padding-bottom: 16px; margin-bottom: 18px; }
    .brand { display: flex; align-items: center; gap: 12px; }
    .logo { width: 40px; height: 40px; border-radius: 10px; background: #10b981; color: #ffffff; display: flex; align-items: center; justify-content: center; font-weight: 900; font-size: 18px; }
    .title { font-size: 20px; font-weight: 900; color: #0f172a; }
    .subtitle { font-size: 12px; color: #64748b; margin-top: 2px; }
    .meta { text-align: right; font-size: 11px; color: #475569; line-height: 1.6; }
    .filters-bar { background: #ecfdf5; border: 1px solid #a7f3d0; border-radius: 10px; padding: 10px 14px; margin-bottom: 16px; font-size: 12px; color: #065f46; display: flex; flex-wrap: wrap; gap: 18px; }
    .toolbar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 12px; margin-bottom: 14px; }
    .controls { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .input, .select { height: 34px; border: 1px solid #cbd5e1; border-radius: 8px; padding: 0 10px; font-size: 12px; color: #0f172a; background: #ffffff; }
    .btn { height: 34px; border: none; border-radius: 8px; padding: 0 14px; background: #059669; color: #ffffff; font-size: 12px; font-weight: 700; cursor: pointer; }
    .btn:hover { background: #047857; }
    .count-badge { font-size: 12px; font-weight: 700; color: #334155; }
    .table-wrap { border: 1px solid #e2e8f0; border-radius: 12px; overflow: auto; max-height: 680px; }
    table { width: 100%; border-collapse: collapse; font-size: 12.5px; text-align: left; }
    thead { display: table-header-group; }
    thead th { position: sticky; top: 0; background: #f8fafc; z-index: 5; padding: 10px 12px; font-size: 11px; font-weight: 800; color: #475569; text-transform: uppercase; letter-spacing: 0.4px; border-bottom: 2px solid #cbd5e1; cursor: pointer; user-select: none; }
    thead th:hover { background: #f1f5f9; }
    tbody tr:hover { background: #f1f5f9 !important; }
    .status-pill { display: inline-block; padding: 2px 9px; border-radius: 9999px; font-size: 10px; font-weight: 700; background: #f1f5f9; color: #334155; border: 1px solid #cbd5e1; }
    footer { margin-top: 18px; padding-top: 12px; border-top: 1px solid #e2e8f0; font-size: 11px; color: #64748b; text-align: center; }
    @media print {
      body { background: #ffffff; padding: 0; }
      .container { border: none; box-shadow: none; padding: 0; max-width: 100%; }
      .no-print { display: none !important; }
      .table-wrap { overflow: visible; max-height: none; border: none; }
      thead th { position: static; }
      tr { break-inside: avoid; page-break-inside: avoid; }
    }
  </style>
</head>
<body>
  <div class="container">
    <div class="header">
      <div class="brand">
        <div class="logo">S</div>
        <div>
          <div class="title">${escapeHtml(workspaceName)} — ${escapeHtml(title)}</div>
          <div class="subtitle">Complete Filtered Attendance Activity Report (All Pages Included)</div>
        </div>
      </div>
      <div class="meta">
        <div><strong>Generated By:</strong> ${escapeHtml(generatedBy)}</div>
        <div><strong>Generated At:</strong> ${escapeHtml(generatedAt)}</div>
        <div><strong>Total Matching Records:</strong> ${escapeHtml(totalRecords)}</div>
      </div>
    </div>

    <div class="filters-bar">
      <div><strong>Period:</strong> ${escapeHtml(periodText)}</div>
      <div><strong>Applied Filters:</strong> ${escapeHtml(filtersText)}</div>
    </div>

    <div class="toolbar no-print">
      <div class="controls">
        <input id="searchInput" class="input" type="search" placeholder="Search employee, date, or time..." />
        <select id="statusFilter" class="select">
          <option value="">All Statuses</option>
          ${statusOptionsHtml}
        </select>
      </div>
      <div class="controls">
        <span id="visibleCount" class="count-badge">Showing ${escapeHtml(totalRecords)} of ${escapeHtml(totalRecords)} records</span>
        <button type="button" class="btn" onclick="window.print()">Print / Save PDF</button>
      </div>
    </div>

    <div class="table-wrap">
      <table id="attendanceTable">
        <thead>
          <tr>
            <th data-col="0">User</th>
            <th data-col="1">Date</th>
            <th data-col="2">Check In</th>
            <th data-col="3">Check Out</th>
            <th data-col="4" style="text-align: right;">Status</th>
          </tr>
        </thead>
        <tbody id="attendanceBody">
          ${rowsHtml}
        </tbody>
      </table>
    </div>

    <footer>
      SEEAKK — Attendance Reports • Standalone Interactive Report • Generated ${escapeHtml(generatedAt)}
    </footer>
  </div>

  <script>
    (function () {
      var searchInput = document.getElementById('searchInput');
      var statusFilter = document.getElementById('statusFilter');
      var tbody = document.getElementById('attendanceBody');
      var visibleCountEl = document.getElementById('visibleCount');
      var allRows = Array.prototype.slice.call(tbody.querySelectorAll('tr[data-status]'));
      var totalCount = allRows.length;
      var sortDir = 1;
      var sortCol = -1;

      function applyFilters() {
        var q = (searchInput.value || '').trim().toLowerCase();
        var st = (statusFilter.value || '').trim().toUpperCase();
        var shown = 0;

        allRows.forEach(function (row) {
          var rowText = (row.textContent || '').toLowerCase();
          var rowStatus = (row.getAttribute('data-status') || '').toUpperCase();
          var matchSearch = !q || rowText.indexOf(q) !== -1;
          var matchStatus = !st || rowStatus === st;
          var visible = matchSearch && matchStatus;
          row.style.display = visible ? '' : 'none';
          if (visible) shown += 1;
        });

        visibleCountEl.textContent = 'Showing ' + shown + ' of ' + totalCount + ' records';
      }

      searchInput.addEventListener('input', applyFilters);
      statusFilter.addEventListener('change', applyFilters);

      var headers = document.querySelectorAll('#attendanceTable thead th[data-col]');
      Array.prototype.forEach.call(headers, function (th) {
        th.addEventListener('click', function () {
          var colIdx = Number(th.getAttribute('data-col'));
          sortDir = sortCol === colIdx ? -sortDir : 1;
          sortCol = colIdx;
          allRows.sort(function (a, b) {
            var ta = (a.children[colIdx] ? a.children[colIdx].textContent : '') || '';
            var tb = (b.children[colIdx] ? b.children[colIdx].textContent : '') || '';
            return ta.localeCompare(tb) * sortDir;
          });
          allRows.forEach(function (row) {
            tbody.appendChild(row);
          });
        });
      });
    })();
  </script>
</body>
</html>`;
};
