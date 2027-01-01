import { hasFeature } from '../../../saas/planAccess.js';
import { hasModuleAccess } from '../../../utils/moduleAccess.js';
import { canWriteWorkspaceModule } from '../../../utils/workspaceActions.js';
import { assertWorkspaceContext, captureWorkspaceContext, saveNativeWorkspaceFile } from '../../../native/nativeCapabilities.js';

const id = value => value?._id || value?.id;
export function canExportProfitability(user) {
  const workspace = user?.workspace;
  return Boolean(user?.role === 'admin' && user.studioOwner === true && id(user) && !user.isPreview && !user.frozen &&
    (workspace ? id(workspace) && user.workspaceRole === 'owner' && workspace.role === 'owner' &&
      !workspace.setupRequired : !user.workspaceRole && !user.accountId) &&
    hasFeature(workspace, 'financeReports') && canWriteWorkspaceModule(user, 'finance') &&
    ['enquiries', 'invoices', 'projects'].every(module => hasModuleAccess(user, module)));
}

// Only the explicit opt-in fields can contain free text. Quoting alone doesn't
// prevent a spreadsheet from treating a label as a formula.
function label(value) {
  const text = String(value ?? '').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').trim();
  const guard = /^[=+@-]/.test(text.normalize('NFKC').trimStart()) ? "'" : '';
  return '"' + guard + text.replaceAll('"', '""') + '"';
}
function inr(paise) {
  if (paise == null) return '';
  if (!Number.isSafeInteger(paise)) throw new Error('Reload Finance to check these amounts.');
  const value = Math.abs(paise);
  return (paise < 0 ? '-' : '') + Math.floor(value / 100) + '.' + String(value % 100).padStart(2, '0');
}

export function profitabilityCsv(rows, includeLabels = false) {
  const lines = [[
    'Row', ...(includeLabels === true ? ['Project', 'Invoice number'] : []),
    'Billed INR', 'Invoice tax INR', 'Billed before tax INR', 'Booking paid INR', 'Invoice paid INR', 'Invoice balance INR',
    'Ledger receipts INR', 'Paid costs INR', 'Pending costs INR', 'Of which crew paid INR', 'Of which crew pending INR',
    'Estimated contribution INR', 'Margin percent', 'Cash after paid costs INR', 'Costs', 'Check payments',
  ].join(',')];
  for (const [index, row] of rows.entries()) {
    const crew = row.costs.filter(item => item.name.toLowerCase() === 'crew');
    const crewAmount = field => row.costs.length ? inr(crew.reduce((sum, item) => sum + item[field], 0)) : '';
    lines.push([
      index + 1, ...(includeLabels === true ? [label(row.projectName), label(row.match.number)] : []),
      inr(row.billed), inr(row.tax), inr(row.beforeTax), inr(row.match.bookingPaid), inr(row.match.invoicePaid), inr(row.balance),
      inr(row.received), inr(row.paid), inr(row.pending), crewAmount('paid'), crewAmount('pending'),
      inr(row.contribution), row.contribution != null && row.beforeTax > 0
        ? (row.contribution * 100 / row.beforeTax).toFixed(1) : '', inr(row.cash),
      row.contribution == null ? 'Missing' : row.costs.length ? 'Recorded' : 'Breakdown unavailable',
      row.review ? 'Yes' : 'No',
    ].join(','));
  }
  return '\uFEFF' + lines.join('\r\n') + '\r\n';
}

export async function exportProfitability({ rows, includeLabels, user, token, verifyOwner }) {
  const context = captureWorkspaceContext();
  const check = current => {
    assertWorkspaceContext(context);
    if (!rows.length || !token || token !== localStorage.getItem('token') || !canExportProfitability(current) ||
        id(user) !== id(current) || id(user.workspace) !== id(current.workspace) ||
        user.accountId !== current.accountId || (user.workspaceDataVersion ?? 0) !== (current.workspaceDataVersion ?? 0))
      throw new Error('Reopen Finance in the current owner account to export this report.');
  };
  check(user);
  // Recheck the live session without sending any search, invoice or report data.
  check(await verifyOwner());
  const file = new Blob([profitabilityCsv(rows, includeLabels)], { type: 'text/csv;charset=utf-8' });
  const filename = 'studio-project-profitability.csv';
  if (await saveNativeWorkspaceFile(file, filename, context)) return;
  check(user);
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  try {
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
  } finally {
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 30000);
  }
}
