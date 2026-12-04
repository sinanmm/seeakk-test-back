import { escapeHtml } from './attendanceExport.engine';
import type {
  ActivityTimelineItem,
  EmployeeActivitySummaryResponse,
  EmployeeProfileSummary,
  WorkingHoursDayRecord,
} from './employeeSummary.service';

export interface SummaryPdfOptions {
  title: string;
  workspaceName: string;
  generatedBy: string;
  generatedAt: string;
  periodText?: string;
  filtersText?: string;
  totalRevenue?: number;
  totalLeads?: number;
  filters?: any;
  summaryData?: {
    totalRevenue?: number;
    totalLeads?: number;
    totalConverted?: number;
    totalFollowupsCompleted?: number;
    conversionRate?: number;
  };
  userStats?: Array<{
    userId: string;
    name: string;
    leadsCreated: number;
    followupsCompleted: number;
    callsAttempted?: number;
    revenueGenerated: number;
  }>;
}

export interface EmployeeSummaryExportOptions {
  mode: 'interactive' | 'pdf';
  title?: string;
  workspaceName?: string;
  generatedBy?: string;
  generatedAt?: string;
  filtersText?: string;
}

const formatCurrencyValue = (amount?: number | null): string => {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) return '—';
  return `₹${Number(amount).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
};

const CATEGORY_FILTER_GROUP: Record<string, string> = {
  ATTENDANCE: 'ATTENDANCE',
  FOLLOWUP_COMPLETED: 'FOLLOWUP',
  FOLLOWUP_EXTENDED: 'FOLLOWUP',
  STAGE_CHANGED: 'STAGE',
  CONVERSION: 'STAGE',
  APPROVAL_EVENT: 'STAGE',
  LOB_MOVED: 'LEAD',
  LEAD_CREATED: 'LEAD',
  LEAD_UPDATED: 'LEAD',
  ASSIGNMENT_CHANGED: 'LEAD',
  CALL_RECORDED: 'CALL',
  REMARK_ADDED: 'REMARK',
};

const renderAttendanceDaysRows = (days: WorkingHoursDayRecord[]): string => {
  if (!days || days.length === 0) {
    return `<tr><td colspan="7" class="empty-cell">No attendance records recorded in this period.</td></tr>`;
  }
  return days
    .map((day) => {
      const approvalBadge = day.approvalStatus
        ? `<span class="badge ${day.approvalStatus === 'APPROVED' ? 'badge-emerald' : day.approvalStatus === 'REJECTED' ? 'badge-rose' : 'badge-amber'}">${escapeHtml(day.approvalStatus)}</span>`
        : '<span class="badge badge-slate">—</span>';
      return `<tr>
        <td>${escapeHtml(day.formattedDate || day.date)}</td>
        <td><span class="badge badge-slate">${escapeHtml(day.status)}</span>${day.isHoliday ? ` <span class="badge badge-amber">${escapeHtml(day.holidayName || 'Holiday')}</span>` : ''}</td>
        <td>${approvalBadge}</td>
        <td>${escapeHtml(day.checkInTime || '—')}</td>
        <td>${day.isInProgress ? '<span class="badge badge-amber">In Progress / Missing Check-out</span>' : escapeHtml(day.checkOutTime || '—')}</td>
        <td class="num">${escapeHtml(day.workingHoursFormatted || '—')}</td>
        <td>${escapeHtml(day.attendanceType || 'STANDARD')}</td>
      </tr>`;
    })
    .join('\n');
};

const renderTimelineItemHtml = (item: ActivityTimelineItem): string => {
  const actorName = item.actorName || 'System';
  const category = item.category || 'LEAD_UPDATED';
  const filterGroup = CATEGORY_FILTER_GROUP[category] || 'LEAD';
  const leadBlock = item.leadName
    ? `<div class="tl-lead">Lead: <strong>${escapeHtml(item.leadName)}</strong></div>`
    : '';

  const transitionHtml =
    item.fromValue !== undefined || item.toValue !== undefined
      ? `<div class="tl-change">
           ${item.fromValue !== undefined && item.fromValue !== null ? `<span class="pill pill-slate">${escapeHtml(item.fromValue)}</span><span class="arrow">→</span>` : ''}
           ${item.toValue !== undefined && item.toValue !== null ? `<span class="pill pill-emerald">${escapeHtml(item.toValue)}</span>` : ''}
         </div>`
      : '';

  const fieldChangesHtml =
    item.changes && item.changes.length > 0
      ? `<div class="tl-fields">
           ${item.changes
             .map(
               (fc) => `<div class="tl-field-row">
                 <span class="field-label">${escapeHtml(fc.fieldLabel)}:</span>
                 <span class="old-val">${escapeHtml(fc.oldValue ?? '—')}</span>
                 <span class="arrow">→</span>
                 <span class="new-val">${escapeHtml(fc.newValue ?? '—')}</span>
               </div>`,
             )
             .join('')}
         </div>`
      : '';

  const callMetaParts: string[] = [];
  if (category === 'CALL_RECORDED' && item.metadata) {
    if (item.metadata.connectionStatus) callMetaParts.push(`Status: ${item.metadata.connectionStatus}`);
    if (item.metadata.durationSeconds !== null && item.metadata.durationSeconds !== undefined) {
      const sec = Math.max(0, Math.round(Number(item.metadata.durationSeconds)));
      const mins = Math.floor(sec / 60);
      const rem = sec % 60;
      callMetaParts.push(`Duration: ${mins > 0 ? `${mins}m ${rem}s` : `${rem}s`}`);
    }
    if (item.metadata.substageName) callMetaParts.push(`Sub-stage: ${item.metadata.substageName}`);
  }
  const callHtml =
    callMetaParts.length > 0
      ? `<div class="tl-call">${callMetaParts.map((p) => `<span class="badge badge-slate">${escapeHtml(p)}</span>`).join(' ')}</div>`
      : '';

  const notesHtml = item.remarkOrNote
    ? `<div class="tl-note">${escapeHtml(item.remarkOrNote)}</div>`
    : '';

  const searchBlob = [
    item.title,
    actorName,
    item.leadName,
    item.fromValue,
    item.toValue,
    item.remarkOrNote,
    ...(item.changes?.map((f) => `${f.fieldLabel} ${f.oldValue || ''} ${f.newValue || ''}`) || []),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();

  const groupedBadge =
    item.sourceEventIds && item.sourceEventIds.length > 1
      ? `<span class="badge badge-slate">${escapeHtml(item.sourceEventIds.length)} grouped actions</span>`
      : '';

  return `<div class="tl-item" data-category="${escapeHtml(filterGroup)}" data-actor="${escapeHtml(item.actorId || '')}" data-search="${escapeHtml(searchBlob)}">
    <div class="tl-time-col">
      <div class="tl-time">${escapeHtml(item.formattedTime)}</div>
      <div class="tl-cat cat-${escapeHtml(filterGroup.toLowerCase())}">${escapeHtml(category.replace(/_/g, ' '))}</div>
    </div>
    <div class="tl-body">
      <div class="tl-head">
        <span class="tl-title">${escapeHtml(item.title)}</span>
        <span class="tl-actor">by <strong>${escapeHtml(actorName)}</strong></span>
        ${groupedBadge}
      </div>
      ${leadBlock}
      ${transitionHtml}
      ${fieldChangesHtml}
      ${callHtml}
      ${notesHtml}
    </div>
  </div>`;
};

const renderEmployeeBreakdownRows = (
  employees: EmployeeProfileSummary[],
  canViewRevenue: boolean,
): string => {
  if (!employees || employees.length === 0) {
    return `<tr><td colspan="${canViewRevenue ? 10 : 9}" class="empty-cell">No employees matched the selected filters.</td></tr>`;
  }
  return employees
    .map((emp) => {
      return `<tr class="emp-row">
        <td><strong>${escapeHtml(emp.name)}</strong><div class="sub-txt">${escapeHtml(emp.roleName || '')}${emp.officeName ? ` • ${escapeHtml(emp.officeName)}` : ''}</div></td>
        <td class="num">${escapeHtml(emp.attendance.approvedHoursFormatted || '0h')}</td>
        <td class="num">${escapeHtml(emp.attendance.pendingHoursFormatted || '0h')}</td>
        <td class="num">${escapeHtml(emp.followups.completed)}</td>
        <td class="num">${escapeHtml(emp.followups.extended)}</td>
        <td class="num">${escapeHtml(emp.leadActivity.leadsCreated)}</td>
        <td class="num">${escapeHtml(emp.leadActivity.leadsEdited)} <span class="muted">(${escapeHtml(emp.leadActivity.fieldChangesCount)} chg)</span></td>
        <td class="num">${escapeHtml(emp.leadActivity.stageChangesCount)} / ${escapeHtml(emp.leadActivity.conversionsCount)}</td>
        <td class="num">${escapeHtml(emp.calls.attendedCalls)} / ${escapeHtml(emp.calls.totalAttempts)}</td>
        ${canViewRevenue ? `<td class="num">${escapeHtml(formatCurrencyValue(emp.leadActivity.revenueGenerated))}</td>` : ''}
      </tr>`;
    })
    .join('\n');
};

export const generateEmployeeSummaryExportHtml = (
  summaryData: EmployeeActivitySummaryResponse,
  options: EmployeeSummaryExportOptions,
): string => {
  const {
    mode = 'interactive',
    title = 'Employee Activity & Performance Summary Report',
    workspaceName = 'Seeakk Workspace',
    generatedBy = 'System User',
    generatedAt = new Date().toLocaleString(),
    filtersText = 'All Permitted Users',
  } = options;

  const isPdf = mode === 'pdf';
  const { period, scope, combined, employees, timeline } = summaryData;
  const canViewRevenue = Boolean(scope?.canViewRevenue);
  const periodLabel =
    period.startDate === period.endDate ? period.startDate : `${period.startDate} to ${period.endDate}`;

  const timelineGroups = new Map<string, { dateLabel: string; items: ActivityTimelineItem[] }>();
  for (const item of timeline.items || []) {
    const existing = timelineGroups.get(item.localDateKey);
    if (existing) {
      existing.items.push(item);
    } else {
      timelineGroups.set(item.localDateKey, {
        dateLabel: item.formattedDate || item.localDateKey,
        items: [item],
      });
    }
  }

  const timelineSectionsHtml =
    timelineGroups.size === 0
      ? `<div class="empty-box">No employee activities recorded during ${escapeHtml(periodLabel)}.</div>`
      : Array.from(timelineGroups.entries())
          .map(
            ([dateKey, group]) => `<div class="date-group" data-date-group="${escapeHtml(dateKey)}">
              <div class="date-group-header">${escapeHtml(group.dateLabel)} <span class="date-count">(${escapeHtml(group.items.length)} events)</span></div>
              <div class="tl-list">
                ${group.items.map(renderTimelineItemHtml).join('\n')}
              </div>
            </div>`,
          )
          .join('\n');

  const employeeOptionsHtml = employees
    .map((e) => `<option value="${escapeHtml(e.userId)}">${escapeHtml(e.name)}</option>`)
    .join('');

  const singleEmployeeAttendanceHtml =
    employees.length === 1
      ? `<div class="card">
           <div class="section-h"><span>Daily Attendance Log — ${escapeHtml(employees[0].name)}</span></div>
           <table>
             <thead>
               <tr>
                 <th>Date</th>
                 <th>Status</th>
                 <th>Approval</th>
                 <th>Check In</th>
                 <th>Check Out</th>
                 <th class="num">Worked Hours</th>
                 <th>Shift Type</th>
               </tr>
             </thead>
             <tbody>
               ${renderAttendanceDaysRows(employees[0].attendance.dayRecords)}
             </tbody>
           </table>
         </div>`
      : '';

  const followupNotesSectionHtml =
    combined.followups.completedItems.length > 0 || combined.followups.extendedItems.length > 0
      ? `<div class="card">
           <div class="section-h"><span>Follow-Up Completions &amp; Extensions Detail</span></div>
           <table>
             <thead>
               <tr>
                 <th>Action</th>
                 <th>Lead</th>
                 <th>Actor</th>
                 <th>Details / Schedule</th>
                 <th>Note / Reason</th>
               </tr>
             </thead>
             <tbody>
               ${combined.followups.completedItems
                 .map(
                   (c) => `<tr>
                     <td><span class="badge badge-emerald">COMPLETED</span></td>
                     <td><strong>${escapeHtml(c.leadName)}</strong></td>
                     <td>${escapeHtml(c.completedByName)}</td>
                     <td>${escapeHtml(c.completedAt)}</td>
                     <td>${escapeHtml(c.completionNote || '—')}</td>
                   </tr>`,
                 )
                 .join('\n')}
               ${combined.followups.extendedItems
                 .map(
                   (e) => `<tr>
                     <td><span class="badge badge-amber">EXTENDED</span></td>
                     <td><strong>${escapeHtml(e.leadName)}</strong></td>
                     <td>${escapeHtml(e.extendedByName)}</td>
                     <td>${escapeHtml(e.previousDueAt)} → ${escapeHtml(e.newDueAt)}</td>
                     <td>${escapeHtml(e.reason || e.note || '—')}</td>
                   </tr>`,
                 )
                 .join('\n')}
             </tbody>
           </table>
         </div>`
      : '';

  const interactiveControlsHtml = !isPdf
    ? `<div class="toolbar">
         <input id="tlSearch" type="search" placeholder="Search timeline by lead, field, remark, or actor..." />
         <select id="tlCategory">
           <option value="ALL">All Categories</option>
           <option value="ATTENDANCE">Attendance</option>
           <option value="FOLLOWUP">Follow-Ups</option>
           <option value="STAGE">Stage &amp; Approvals</option>
           <option value="LEAD">Lead Creation / Edits</option>
           <option value="CALL">Calls</option>
           <option value="REMARK">Remarks</option>
         </select>
         ${
           employees.length > 1
             ? `<select id="tlActor"><option value="ALL">All Selected Employees</option>${employeeOptionsHtml}</select>`
             : ''
         }
         <button type="button" class="btn-outline" onclick="window.print()">Print / Save PDF</button>
       </div>`
    : `<div class="no-print-bar">
         <button type="button" class="btn-print" onclick="window.print()">Print / Save as PDF</button>
       </div>`;

  const interactiveScriptHtml = !isPdf
    ? `<script>
        (function () {
          var searchEl = document.getElementById('tlSearch');
          var catEl = document.getElementById('tlCategory');
          var actorEl = document.getElementById('tlActor');
          var countEl = document.getElementById('tlVisibleCount');
          function applyFilter() {
            var q = (searchEl && searchEl.value || '').trim().toLowerCase();
            var cat = (catEl && catEl.value) || 'ALL';
            var act = (actorEl && actorEl.value) || 'ALL';
            var totalVisible = 0;
            var groups = document.querySelectorAll('.date-group');
            groups.forEach(function (g) {
              var items = g.querySelectorAll('.tl-item');
              var groupVisible = 0;
              items.forEach(function (it) {
                var mCat = cat === 'ALL' || it.dataset.category === cat;
                var mAct = act === 'ALL' || it.dataset.actor === act;
                var mQ = !q || (it.dataset.search || '').indexOf(q) !== -1;
                var show = mCat && mAct && mQ;
                it.style.display = show ? '' : 'none';
                if (show) { groupVisible++; totalVisible++; }
              });
              g.style.display = groupVisible > 0 ? '' : 'none';
            });
            if (countEl) countEl.textContent = String(totalVisible);
          }
          if (searchEl) searchEl.addEventListener('input', applyFilter);
          if (catEl) catEl.addEventListener('change', applyFilter);
          if (actorEl) actorEl.addEventListener('change', applyFilter);
        })();
      </script>`
    : '';

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${escapeHtml(title)} — ${escapeHtml(periodLabel)}</title>
  <style>
    @page { size: portrait; margin: 12mm; }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; color: #0f172a; background: ${isPdf ? '#ffffff' : '#f8fafc'}; padding: ${isPdf ? '0' : '24px'}; font-size: 12px; line-height: 1.45; }
    .container { max-width: 1180px; margin: 0 auto; background: #ffffff; ${isPdf ? '' : 'border: 1px solid #e2e8f0; border-radius: 16px; padding: 24px; box-shadow: 0 4px 14px rgba(15, 23, 42, 0.05);'} }
    .header { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-start; gap: 16px; border-bottom: 3px solid #10b981; padding-bottom: 14px; margin-bottom: 16px; }
    .workspace { font-size: 18px; font-weight: 900; color: #0f172a; }
    .report-title { font-size: 14px; font-weight: 700; color: #059669; margin-top: 2px; }
    .meta { text-align: right; font-size: 11px; color: #475569; line-height: 1.55; }
    .filters-bar { background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 8px; padding: 10px 14px; margin-bottom: 16px; font-size: 11.5px; color: #334155; display: flex; flex-wrap: wrap; gap: 16px; }
    .section-h { font-size: 12px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.5px; color: #0f172a; margin-bottom: 10px; display: flex; align-items: center; justify-content: space-between; }
    .kpi-section { margin-bottom: 16px; border: 1px solid #e2e8f0; border-radius: 12px; padding: 14px; background: #ffffff; break-inside: avoid; page-break-inside: avoid; }
    .kpi-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(150px, 1fr)); gap: 10px; }
    .kpi { background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 10px 12px; }
    .kpi-label { font-size: 10px; font-weight: 700; text-transform: uppercase; color: #64748b; }
    .kpi-val { font-size: 17px; font-weight: 900; color: #0f172a; margin-top: 3px; }
    .kpi-sub { font-size: 10.5px; color: #64748b; margin-top: 2px; }
    .card { margin-bottom: 16px; border: 1px solid #e2e8f0; border-radius: 12px; padding: 14px; background: #ffffff; }
    table { width: 100%; border-collapse: collapse; font-size: 11.5px; }
    thead { display: table-header-group; }
    thead th { background: #f1f5f9; border-top: 1px solid #cbd5e1; border-bottom: 2px solid #94a3b8; padding: 8px 10px; font-size: 10px; font-weight: 800; color: #334155; text-transform: uppercase; text-align: left; }
    td { padding: 8px 10px; border-bottom: 1px solid #e2e8f0; vertical-align: top; }
    tr { break-inside: avoid; page-break-inside: avoid; }
    .num { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    .sub-txt { font-size: 10px; color: #64748b; }
    .badge, .pill { display: inline-block; padding: 2px 7px; border-radius: 9999px; font-size: 10px; font-weight: 700; }
    .badge-emerald, .pill-emerald { background: #dcfce7; color: #047857; border: 1px solid #86efac; }
    .badge-amber { background: #fef3c7; color: #b45309; border: 1px solid #fcd34d; }
    .badge-rose, .pill-rose { background: #ffe4e6; color: #be123c; border: 1px solid #fda4af; }
    .badge-slate, .pill-slate { background: #f1f5f9; color: #334155; border: 1px solid #cbd5e1; }
    .toolbar { display: flex; flex-wrap: wrap; gap: 10px; margin-bottom: 14px; padding: 12px; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 10px; }
    .toolbar input, .toolbar select { padding: 7px 10px; border: 1px solid #cbd5e1; border-radius: 8px; font-size: 12px; background: #ffffff; color: #0f172a; }
    .toolbar input { flex: 1; min-width: 220px; }
    .btn-outline, .btn-print { background: #059669; color: #ffffff; border: none; padding: 7px 14px; border-radius: 8px; font-weight: 700; font-size: 12px; cursor: pointer; }
    .no-print-bar { display: flex; justify-content: flex-end; margin-bottom: 12px; }
    .date-group { margin-bottom: 16px; }
    .date-group-header { font-size: 12px; font-weight: 800; color: #059669; background: #ecfdf5; border: 1px solid #a7f3d0; border-radius: 8px; padding: 6px 12px; margin-bottom: 8px; }
    .date-count { font-weight: 600; color: #047857; font-size: 11px; }
    .tl-list { display: flex; flex-direction: column; gap: 8px; }
    .tl-item { display: flex; gap: 12px; border: 1px solid #e2e8f0; border-radius: 10px; padding: 10px 12px; background: #ffffff; break-inside: avoid; page-break-inside: avoid; }
    .tl-time-col { width: 110px; flex-shrink: 0; }
    .tl-time { font-size: 11px; font-weight: 800; color: #0f172a; }
    .tl-cat { margin-top: 4px; display: inline-block; font-size: 9px; font-weight: 800; padding: 2px 6px; border-radius: 6px; background: #f1f5f9; color: #334155; text-transform: uppercase; }
    .cat-attendance { background: #e0f2fe; color: #0369a1; }
    .cat-followup { background: #fef3c7; color: #b45309; }
    .cat-stage { background: #ede9fe; color: #6d28d9; }
    .cat-lead { background: #dcfce7; color: #047857; }
    .cat-call { background: #dbeafe; color: #1d4ed8; }
    .cat-remark { background: #f1f5f9; color: #334155; }
    .tl-body { flex: 1; min-width: 0; }
    .tl-head { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    .tl-title { font-weight: 800; color: #0f172a; font-size: 12px; }
    .tl-actor { font-size: 11px; color: #475569; }
    .tl-lead { margin-top: 3px; font-size: 11.5px; color: #334155; }
    .tl-change, .tl-fields, .tl-call { margin-top: 5px; font-size: 11px; }
    .tl-field-row { margin-top: 2px; }
    .field-label { font-weight: 700; color: #334155; }
    .old-val { color: #94a3b8; text-decoration: line-through; margin: 0 3px; }
    .new-val { color: #047857; font-weight: 700; margin-left: 3px; }
    .arrow { color: #64748b; margin: 0 4px; font-weight: 700; }
    .tl-note { margin-top: 5px; padding: 6px 9px; background: #f8fafc; border-left: 3px solid #10b981; border-radius: 4px; font-size: 11px; color: #334155; }
    .muted { color: #64748b; font-size: 10.5px; }
    .empty-cell, .empty-box { padding: 20px; text-align: center; color: #64748b; }
    .footer { margin-top: 18px; padding-top: 10px; border-top: 1px solid #e2e8f0; font-size: 10px; color: #64748b; text-align: center; }
    @media print {
      .no-print-bar, .toolbar { display: none !important; }
      body { background: #ffffff; padding: 0; }
      .container { border: none; box-shadow: none; padding: 0; }
    }
  </style>
</head>
<body${isPdf ? ' onload="window.print()"' : ''}>
  <div class="container">
    ${interactiveControlsHtml}
    <div class="header">
      <div>
        <div class="workspace">${escapeHtml(workspaceName)}</div>
        <div class="report-title">${escapeHtml(title)}</div>
      </div>
      <div class="meta">
        <div><strong>Generated By:</strong> ${escapeHtml(generatedBy)}</div>
        <div><strong>Generated At:</strong> ${escapeHtml(generatedAt)}</div>
        <div><strong>Timezone:</strong> ${escapeHtml(period.timeZone)}</div>
        <div><strong>Scope:</strong> ${escapeHtml(scope.userMode.toUpperCase())} (${escapeHtml(scope.selectedUserCount)} user${scope.selectedUserCount === 1 ? '' : 's'})</div>
      </div>
    </div>

    <div class="filters-bar">
      <div><strong>Period:</strong> ${escapeHtml(periodLabel)}</div>
      <div><strong>Filters:</strong> ${escapeHtml(filtersText)}</div>
      <div><strong>Timeline Events:</strong> <span id="tlVisibleCount">${escapeHtml(timeline.total)}</span></div>
    </div>

    <div class="kpi-section">
      <div class="section-h"><span>1. Employee Working Hours &amp; Attendance</span></div>
      <div class="kpi-grid">
        <div class="kpi"><div class="kpi-label">Total Logged Hours</div><div class="kpi-val">${escapeHtml(combined.attendance.totalWorkingHoursFormatted)}</div><div class="kpi-sub">Approved: ${escapeHtml(combined.attendance.approvedHoursFormatted)} • Pending: ${escapeHtml(combined.attendance.pendingHoursFormatted)}</div></div>
        <div class="kpi"><div class="kpi-label">Days Attended</div><div class="kpi-val">${escapeHtml(combined.attendance.daysAttended)}</div><div class="kpi-sub">Primary status: ${escapeHtml(combined.attendance.primaryStatus)} (${escapeHtml(combined.attendance.primaryApprovalStatus)})</div></div>
        <div class="kpi"><div class="kpi-label">First Check-In / Last Check-Out</div><div class="kpi-val">${escapeHtml(combined.attendance.firstCheckIn || '—')} / ${escapeHtml(combined.attendance.lastCheckOut || '—')}</div><div class="kpi-sub">${combined.attendance.hasMissingCheckOut ? `Missing check-out / In progress (${escapeHtml(combined.attendance.inProgressCount)})` : 'All shifts closed'}</div></div>
        <div class="kpi"><div class="kpi-label">Rejected Shifts</div><div class="kpi-val">${escapeHtml(combined.attendance.rejectedCount)}</div><div class="kpi-sub">Excluded from approved totals</div></div>
      </div>
    </div>

    ${singleEmployeeAttendanceHtml}

    <div class="kpi-section">
      <div class="section-h"><span>2. Follow-Up Performance</span></div>
      <div class="kpi-grid">
        <div class="kpi"><div class="kpi-label">Completed In Period</div><div class="kpi-val">${escapeHtml(combined.followups.completed)}</div><div class="kpi-sub">With notes: ${escapeHtml(combined.followups.completedItems.filter((i) => Boolean(i.completionNote)).length)}</div></div>
        <div class="kpi"><div class="kpi-label">Extended In Period</div><div class="kpi-val">${escapeHtml(combined.followups.extended)}</div><div class="kpi-sub">Snoozed by actor in range</div></div>
        <div class="kpi"><div class="kpi-label">Due / Created In Period</div><div class="kpi-val">${escapeHtml(combined.followups.dueInPeriod)} / ${escapeHtml(combined.followups.createdInPeriod)}</div><div class="kpi-sub">Missed in period: ${escapeHtml(combined.followups.missed)}</div></div>
        <div class="kpi"><div class="kpi-label">Completion Rate</div><div class="kpi-val">${escapeHtml(combined.followups.completionRate)}%</div><div class="kpi-sub">Overdue backlog: ${escapeHtml(combined.followups.overdueBacklog)}</div></div>
      </div>
    </div>

    ${followupNotesSectionHtml}

    <div class="kpi-section">
      <div class="section-h"><span>3. Lead Activity &amp; Pipeline</span></div>
      <div class="kpi-grid">
        <div class="kpi"><div class="kpi-label">Leads Created</div><div class="kpi-val">${escapeHtml(combined.leadActivity.leadsCreated)}</div></div>
        <div class="kpi"><div class="kpi-label">Leads Edited</div><div class="kpi-val">${escapeHtml(combined.leadActivity.leadsEdited)}</div><div class="kpi-sub">${escapeHtml(combined.leadActivity.fieldChangesCount)} total field edits</div></div>
        <div class="kpi"><div class="kpi-label">Stage Changes / Conversions</div><div class="kpi-val">${escapeHtml(combined.leadActivity.stageChangesCount)} / ${escapeHtml(combined.leadActivity.conversionsCount)}</div></div>
        <div class="kpi"><div class="kpi-label">LOB Movements / Assignments</div><div class="kpi-val">${escapeHtml(combined.leadActivity.lobMovementsCount)} / ${escapeHtml(combined.leadActivity.assignmentActionsCount)}</div></div>
        <div class="kpi"><div class="kpi-label">Remarks / Approvals</div><div class="kpi-val">${escapeHtml(combined.leadActivity.remarksAddedCount)} / ${escapeHtml(combined.leadActivity.approvalsRequestedCount)} req (${escapeHtml(combined.leadActivity.approvalsDecidedCount)} dec)</div></div>
        ${canViewRevenue ? `<div class="kpi"><div class="kpi-label">Revenue Generated</div><div class="kpi-val">${escapeHtml(formatCurrencyValue(combined.leadActivity.revenueGenerated))}</div></div>` : ''}
      </div>
    </div>

    <div class="kpi-section">
      <div class="section-h"><span>4. Call Performance</span></div>
      <div class="kpi-grid">
        <div class="kpi"><div class="kpi-label">Calls Attempted</div><div class="kpi-val">${escapeHtml(combined.calls.totalAttempts)}</div></div>
        <div class="kpi"><div class="kpi-label">Unique Leads Contacted</div><div class="kpi-val">${escapeHtml(combined.calls.uniqueLeadsContacted)}</div></div>
        <div class="kpi"><div class="kpi-label">Attended / Not Attended</div><div class="kpi-val">${escapeHtml(combined.calls.attendedCalls)} / ${escapeHtml(combined.calls.notAttendedCalls)}</div></div>
        <div class="kpi"><div class="kpi-label">Connection Rate</div><div class="kpi-val">${escapeHtml(combined.calls.connectionRate)}%</div></div>
      </div>
    </div>

    <div class="card">
      <div class="section-h"><span>Employee Performance Breakdown (${escapeHtml(employees.length)})</span></div>
      <table>
        <thead>
          <tr>
            <th>Employee</th>
            <th class="num">Approved Hrs</th>
            <th class="num">Pending Hrs</th>
            <th class="num">FU Done</th>
            <th class="num">FU Extended</th>
            <th class="num">Leads Created</th>
            <th class="num">Leads Edited</th>
            <th class="num">Stages / Conv</th>
            <th class="num">Calls Att/Tot</th>
            ${canViewRevenue ? '<th class="num">Revenue</th>' : ''}
          </tr>
        </thead>
        <tbody>
          ${renderEmployeeBreakdownRows(employees, canViewRevenue)}
        </tbody>
      </table>
    </div>

    <div class="card">
      <div class="section-h"><span>5. Complete Detailed Employee Activity Timeline (${escapeHtml(timeline.total)} events)</span></div>
      ${timelineSectionsHtml}
    </div>

    <div class="footer">
      SEEAKK Summary Report • Complete Chronological Export (${escapeHtml(timeline.total)} timeline events) • Generated ${escapeHtml(generatedAt)}
    </div>
  </div>
  ${interactiveScriptHtml}
</body>
</html>`;
};

export const generateSummaryReportPdfReport = (options: SummaryPdfOptions) => {
  const {
    title,
    workspaceName,
    generatedBy,
    generatedAt,
    summaryData = {},
    userStats = [],
  } = options;

  const totalRevenue = options.totalRevenue ?? summaryData.totalRevenue ?? 0;
  const totalLeads = options.totalLeads ?? summaryData.totalLeads ?? 0;
  const totalFollowups = summaryData.totalFollowupsCompleted || 0;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>${escapeHtml(title)}</title>
  <style>
    @page { size: portrait; margin: 12mm; }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; color: #0f172a; padding: 16px; }
    .header { border-bottom: 2px solid #059669; padding-bottom: 10px; margin-bottom: 14px; display: flex; justify-content: space-between; }
    .kpis { display: grid; grid-template-columns: repeat(3, 1fr); gap: 10px; margin-bottom: 14px; }
    .kpi { border: 1px solid #cbd5e1; border-radius: 8px; padding: 10px; }
    table { width: 100%; border-collapse: collapse; font-size: 12px; }
    th, td { border-bottom: 1px solid #e2e8f0; padding: 8px; text-align: left; }
    th { background: #f8fafc; text-transform: uppercase; font-size: 10px; }
  </style>
</head>
<body onload="window.print()">
  <div class="header">
    <div><h2>${escapeHtml(workspaceName)}</h2><div>${escapeHtml(title)}</div></div>
    <div><div>Generated by ${escapeHtml(generatedBy)}</div><div>${escapeHtml(generatedAt)}</div></div>
  </div>
  <div class="kpis">
    <div class="kpi"><div>Revenue</div><strong>₹${escapeHtml(totalRevenue.toLocaleString())}</strong></div>
    <div class="kpi"><div>Leads Created</div><strong>${escapeHtml(totalLeads)}</strong></div>
    <div class="kpi"><div>Follow-Ups Done</div><strong>${escapeHtml(totalFollowups)}</strong></div>
  </div>
  <table>
    <thead><tr><th>Staff Member</th><th>Leads Created</th><th>Followups Done</th><th>Revenue</th></tr></thead>
    <tbody>
      ${userStats
        .map(
          (u) =>
            `<tr><td>${escapeHtml(u.name)}</td><td>${escapeHtml(u.leadsCreated)}</td><td>${escapeHtml(u.followupsCompleted)}</td><td>₹${escapeHtml((u.revenueGenerated || 0).toLocaleString())}</td></tr>`,
        )
        .join('')}
    </tbody>
  </table>
</body>
</html>`;
};
