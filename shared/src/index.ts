/** Shared constants: roles, permissions, statuses — used by backend and admin-web. */
export const PERMISSIONS = {
  'employees.read': 'View employees', 'employees.write': 'Create / edit employees', 'employees.sensitive': 'View bank / PAN / Aadhaar',
  'org.manage': 'Manage company, departments, designations, projects, sites', 'shifts.manage': 'Manage shifts & rosters',
  'attendance.read': 'View attendance', 'attendance.manage': 'Edit attendance / corrections', 'gps.view': 'View GPS live map & routes',
  'policies.manage': 'Draft attendance & salary policies', 'policies.approve': 'Approve / activate policies',
  'payroll.run': 'Prepare payroll', 'payroll.approve': 'Approve payroll', 'payroll.lock': 'Lock payroll & publish payslips', 'salary.edit': 'Change employee salary',
  'leave.manage': 'Configure leave types, holidays, balances', 'leave.team': 'View team leave & balances (managers)', 'leave.reports': 'Leave reports & exports', 'approvals.act': 'Act on assigned approvals', 'workflows.manage': 'Configure approval workflows',
  'expenses.read_all': 'View all expense claims & bills', 'expenses.review': 'Approve / reject expenses', 'payments.record': 'Record reimbursement payments', 'ledger.read': 'View financial ledgers',
  'assets.manage': 'Manage asset inventory & assignments', 'allowances.manage': 'Manage allowances & benefits', 'audio.manage': 'Manage audio studio & reminders',
  'branding.manage': 'Manage logo, branding & themes', 'tasks.manage': 'Assign & review tasks', 'hr.lifecycle': 'Recruitment, documents, exits, announcements',
  'materials.read': 'View material stock & movements', 'materials.write': 'Material IN / used / transfer entries', 'materials.manage': 'Material items, adjustments & cancellations',
  'purchase.manage': 'Suppliers, purchase orders, bills & payments', 'visitors.manage': 'Reception: visitor entry & check-out', 'meetings.request': 'Request a meeting time with Sir', 'meetings.host': 'Receive meeting requests (Founder / Director)',
  'crm.leads.own': 'Sales CRM: own leads, follow-ups & site visits', 'crm.leads.all': 'Sales CRM: all leads, assign leads to staff', 'crm.telecall': 'Sales CRM: telecalling queue',
  'crm.inventory': 'Sales CRM: projects, units & price list (view)', 'crm.inventory.manage': 'Sales CRM: add units, change prices, hold / block units', 'crm.bookings': 'Sales CRM: bookings & buyer accounts', 'crm.receipts': 'Sales CRM: record buyer payments',
  'crm.price.approve': 'Sales CRM: approve price-list changes (others can only request a change)', 'crm.campaigns': 'Marketing: campaigns, hoardings, marketing spend and campaign reports', 'crm.possession': 'Possession: update the handover checklist, keys, meters and snags of booked units', 'crm.docs.approve': 'Approve legal / final documents for buyers (possession letter, no-dues …)', 'crm.inventory.delete': 'Sales CRM: delete units in bulk & restore from the recycle bin (admin)',
  'loan.manage': 'Home loans: all loan files, assign agents, banks, disbursements, commission', 'loan.work': 'Home loans: work on loan files (internal loan team)', 'loan.view': 'Home loans: see loan files & reports (read only)',
  'loan.agent': 'Loan agent login: own assigned loan files, documents & daily report',
  'partner.portal': 'Channel partner login: own leads, inventory, bookings & commission', 'customer.portal': 'Customer login: own booking, payments, documents & construction updates',
  'accounts.read': 'Accounts: ledgers, books, trial balance, P&L, balance sheet', 'accounts.post': 'Accounts: post vouchers (journal, payment, receipt, contra, expense)', 'accounts.manage': 'Accounts: chart of accounts, reversals, bank reconciliation, period lock',
  'construction.view': 'Construction: see stages, work orders, progress reports, issues, budgets', 'construction.manage': 'Construction: manage stages, work orders, RA bills, DPR, issues, budgets',
  'sales.targets': 'Sales: set monthly targets & incentives',
  'vendor.portal': 'Vendor / contractor login: own purchase orders, work orders, bills & payments',
  'reports.read': 'Reports & exports', 'roles.manage': 'Manage users, roles & permissions', 'settings.manage': 'System settings', 'audit.read': 'Audit logs',
} as const;
export type Permission = keyof typeof PERMISSIONS;
/** Portal rights belong only to outside logins (channel partners, buyers), never to staff roles. */
export const PORTAL_PERMS = ['partner.portal', 'customer.portal', 'loan.agent', 'vendor.portal'];
const all = (Object.keys(PERMISSIONS) as Permission[]).filter(p => !PORTAL_PERMS.includes(p));
const OWNER_EXCLUDED: string[] = ['crm.inventory.delete', 'employees.write', 'roles.manage', 'settings.manage', 'salary.edit', 'org.manage', 'branding.manage', 'workflows.manage', 'policies.manage', 'audio.manage'];
export const SYSTEM_ROLES: Record<string, { name: string; permissions: string[] }> = {
  super_admin: { name: 'Super Admin', permissions: ['*'] },
  /** Given by the Super Admin: every right (including editing other users' rights) except creating/changing Super Admins. */
  admin: { name: 'Admin', permissions: [...all] },
  /** Founder / Director: see everything, approve, give tasks — cannot add employees, change rights, settings or salaries. */
  founder: { name: 'Founder', permissions: all.filter(p => !OWNER_EXCLUDED.includes(p)) },
  director: { name: 'Director', permissions: all.filter(p => !OWNER_EXCLUDED.includes(p)) },
  hr_manager: { name: 'HR Manager', permissions: all.filter(p => !['roles.manage', 'settings.manage', 'payroll.lock', 'payments.record', 'branding.manage', 'accounts.post', 'accounts.manage', 'sales.targets'].includes(p) && !p.startsWith('crm.')) },
  accountant: { name: 'Accountant', permissions: ['purchase.manage', 'meetings.request', 'employees.read', 'employees.sensitive', 'attendance.read', 'payroll.run', 'expenses.read_all', 'expenses.review', 'payments.record', 'ledger.read', 'reports.read', 'approvals.act', 'tasks.manage', 'materials.read', 'leave.reports', 'crm.inventory', 'crm.bookings', 'crm.receipts', 'accounts.read', 'accounts.post', 'accounts.manage', 'construction.view'] },
  site_manager: { name: 'Site Manager', permissions: ['crm.possession', 'materials.read', 'materials.write', 'employees.read', 'attendance.read', 'attendance.manage', 'gps.view', 'approvals.act', 'tasks.manage', 'assets.manage', 'reports.read', 'expenses.read_all', 'leave.team', 'construction.manage', 'construction.view'] },
  department_head: { name: 'Department Head', permissions: ['employees.read', 'attendance.read', 'approvals.act', 'tasks.manage', 'reports.read', 'gps.view', 'leave.team'] },
  reception: { name: 'Reception', permissions: ['visitors.manage', 'meetings.request'] },
  sales_manager: { name: 'Sales Manager', permissions: ['crm.campaigns', 'crm.possession', 'crm.leads.own', 'crm.leads.all', 'crm.telecall', 'crm.inventory', 'crm.inventory.manage', 'crm.price.approve', 'crm.bookings', 'reports.read', 'meetings.request', 'sales.targets'] },
  marketing: { name: 'Marketing', permissions: ['crm.campaigns', 'crm.leads.own', 'crm.inventory', 'meetings.request'] },
  sales_executive: { name: 'Sales Executive', permissions: ['crm.leads.own', 'crm.inventory', 'crm.bookings'] },
  telecaller: { name: 'Telecaller', permissions: ['crm.leads.own', 'crm.telecall', 'crm.inventory'] },
  channel_partner: { name: 'Channel Partner', permissions: ['partner.portal'] },
  customer: { name: 'Customer (buyer)', permissions: ['customer.portal'] },
  loan_manager: { name: 'Loan Manager', permissions: ['loan.manage', 'loan.work', 'loan.view', 'crm.inventory', 'reports.read', 'meetings.request'] },
  loan_team: { name: 'Loan Team (internal)', permissions: ['loan.work', 'loan.view', 'crm.inventory'] },
  auditor: { name: 'Auditor (read only)', permissions: ['loan.view', 'reports.read', 'crm.inventory', 'accounts.read', 'construction.view'] },
  loan_agent: { name: 'Loan Agent (external)', permissions: ['loan.agent'] },
  vendor: { name: 'Vendor / Contractor (external)', permissions: ['vendor.portal'] },
  purchase_officer: { name: 'Purchase Team', permissions: ['purchase.manage', 'materials.read', 'materials.write', 'construction.view', 'meetings.request'] },
  site_engineer: { name: 'Site Engineer', permissions: ['crm.possession', 'materials.read', 'materials.write', 'construction.manage', 'construction.view', 'tasks.manage', 'attendance.read'] },
  employee: { name: 'Employee', permissions: [] },
};
/** Roles whose visibility is limited to their own scope (site / department / reports). */
export const SCOPED_ROLES = ['site_manager', 'department_head'];
export function hasPermission(perms: string[], p: string) { return perms.includes('*') || perms.includes(p); }
/** Role permissions + per-person grants − per-person revokes. Super Admin ('*') can't be reduced. */
export function effectivePermissions(rolePerms: string[], grants: string[] = [], revokes: string[] = []) {
  if (rolePerms.includes('*')) return ['*'];
  const set = new Set([...rolePerms, ...grants]); for (const r of revokes) set.delete(r); return [...set];
}
export const EXPENSE_STATUSES = ['draft', 'submitted', 'under_review', 'info_requested', 'approved', 'rejected', 'payment_processing', 'paid'] as const;
export const APPROVER_KINDS = ['senior', 'reporting_manager', 'department_head', 'hr', 'company_head', 'super_admin', 'accountant'] as const;
