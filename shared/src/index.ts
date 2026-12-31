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
  'crm.price.approve': 'Sales CRM: approve price-list changes (others can only request a change)', 'project.categories': 'Projects: create and edit categories, subcategories, unit fields and templates', 'crm.campaigns': 'Marketing: campaigns, hoardings, marketing spend and campaign reports', 'crm.possession': 'Possession: update the handover checklist, keys, meters and snags of booked units', 'crm.docs.approve': 'Approve legal / final documents for buyers (possession letter, no-dues …)', 'crm.inventory.delete': 'Sales CRM: delete units in bulk & restore from the recycle bin (admin)',
  'loan.manage': 'Home loans: all loan files, assign agents, banks, disbursements, commission', 'loan.work': 'Home loans: work on loan files (internal loan team)', 'loan.view': 'Home loans: see loan files & reports (read only)',
  'loan.agent': 'Loan agent login: own assigned loan files, documents & daily report',
  'partner.portal': 'Channel partner login: own leads, inventory, bookings & commission', 'customer.portal': 'Customer login: own booking, payments, documents & construction updates',
  'accounts.read': 'Accounts: ledgers, books, trial balance, P&L, balance sheet', 'accounts.post': 'Accounts: post vouchers (journal, payment, receipt, contra, expense)', 'accounts.manage': 'Accounts: chart of accounts, reversals, bank reconciliation, period lock',
  'construction.view': 'Construction: see stages, work orders, progress reports, issues, budgets', 'construction.manage': 'Construction: manage stages, work orders, RA bills, DPR, issues, budgets',
  'sales.targets': 'Sales: set monthly targets & incentives',
  'vendor.portal': 'Vendor / contractor login: own purchase orders, work orders, bills & payments',
  'crm.field.contact': 'Field: see customer / lead mobile & email (masked otherwise)', 'crm.field.price': 'Field: set booking price & discount',
  'crm.field.payments': 'Field: see payment amounts, receipts & balances', 'crm.field.commission': 'Field: see channel-partner commission',
  'crm.field.loan': 'Field: see & edit loan bank / loan amount on bookings', 'crm.export': 'Sales CRM: Excel exports & downloads',
  'vastu.compass': 'Vastu Compass in the mobile app', 'petty.cash': 'PTKS petty cash: see the book and add entries',
  'reports.read': 'Reports & exports', 'roles.manage': 'Manage users, roles & permissions', 'settings.manage': 'System settings', 'audit.read': 'Audit logs',
} as const;
export type Permission = keyof typeof PERMISSIONS;
/** Portal rights belong only to outside logins (channel partners, buyers), never to staff roles. */
export const PORTAL_PERMS = ['partner.portal', 'customer.portal', 'loan.agent', 'vendor.portal'];
const all = (Object.keys(PERMISSIONS) as Permission[]).filter(p => !PORTAL_PERMS.includes(p));
/** 'vastu.compass' and 'petty.cash' are switched on person by person by the Admin, so Founder / Director do not get it automatically. */
const OWNER_EXCLUDED: string[] = ['vastu.compass', 'petty.cash', 'crm.inventory.delete', 'employees.write', 'roles.manage', 'settings.manage', 'salary.edit', 'org.manage', 'branding.manage', 'workflows.manage', 'policies.manage', 'audio.manage'];
export const SYSTEM_ROLES: Record<string, { name: string; permissions: string[] }> = {
  super_admin: { name: 'Super Admin', permissions: ['*'] },
  /** Given by the Super Admin: every right (including editing other users' rights) except creating/changing Super Admins. */
  admin: { name: 'Admin', permissions: [...all] },
  /** Founder / Director: see everything, approve, give tasks — cannot add employees, change rights, settings or salaries. */
  founder: { name: 'Founder', permissions: all.filter(p => !OWNER_EXCLUDED.includes(p)) },
  director: { name: 'Director', permissions: all.filter(p => !OWNER_EXCLUDED.includes(p)) },
  hr_manager: { name: 'HR Manager', permissions: all.filter(p => !['vastu.compass', 'petty.cash', 'roles.manage', 'settings.manage', 'payroll.lock', 'payments.record', 'branding.manage', 'accounts.post', 'accounts.manage', 'sales.targets'].includes(p) && !p.startsWith('crm.')) },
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
/**
 * Field-level rights (same engine: they are ordinary permissions). A role gets them by default when it has one of the
 * "parent" rights, so nothing changes for existing roles; Super Admin can then switch single fields off per role or person.
 */
export const FIELD_DEFAULTS: Record<string, string[]> = {
  'crm.field.contact': ['crm.leads.own', 'crm.leads.all', 'crm.telecall', 'crm.bookings', 'crm.receipts'],
  'crm.field.price': ['crm.bookings'],
  'crm.field.payments': ['crm.bookings', 'crm.receipts'],
  'crm.field.commission': ['crm.bookings', 'crm.leads.all'],
  'crm.field.loan': ['crm.bookings', 'crm.receipts'],
  'crm.export': ['crm.leads.all', 'crm.receipts'],
};
for (const [key, r] of Object.entries(SYSTEM_ROLES)) {
  if (key === 'super_admin') continue;
  for (const [f, parents] of Object.entries(FIELD_DEFAULTS)) if (!r.permissions.includes(f) && parents.some(p => r.permissions.includes(p))) r.permissions.push(f);
}
/** Rights that only the Super Admin may hand out directly; when someone else asks to give them, the Super Admin approves first. */
export const HIGH_RISK_PERMS = ['roles.manage', 'settings.manage', 'salary.edit', 'employees.sensitive', 'payroll.lock', 'accounts.manage', 'audit.read'];

/** Permission matrix: module × action → the permission that controls it ('' = not a separate right for that module). */
export const PERMISSION_ACTIONS = ['view', 'add', 'edit', 'delete', 'approve', 'export', 'assign', 'manage'] as const;
export const PERMISSION_MATRIX: { module: string; group: string; actions: Partial<Record<(typeof PERMISSION_ACTIONS)[number], string>> }[] = [
  { group: 'Sales CRM', module: 'Leads & enquiries', actions: { view: 'crm.leads.own', add: 'crm.leads.own', edit: 'crm.leads.own', assign: 'crm.leads.all', export: 'crm.export', manage: 'crm.leads.all' } },
  { group: 'Sales CRM', module: 'Telecalling', actions: { view: 'crm.telecall', edit: 'crm.telecall' } },
  { group: 'Sales CRM', module: 'Project categories & fields', actions: { view: 'crm.inventory', add: 'project.categories', edit: 'project.categories', manage: 'project.categories' } },
  { group: 'Sales CRM', module: 'Inventory & units', actions: { view: 'crm.inventory', add: 'crm.inventory.manage', edit: 'crm.inventory.manage', approve: 'crm.price.approve' } },
  { group: 'Sales CRM', module: 'Bookings & agreements', actions: { view: 'crm.bookings', add: 'crm.bookings', edit: 'crm.bookings', delete: 'crm.leads.all', export: 'crm.export' } },
  { group: 'Sales CRM', module: 'Payments & collection', actions: { view: 'crm.field.payments', add: 'crm.receipts', edit: 'crm.receipts', export: 'crm.export' } },
  { group: 'Sales CRM', module: 'Possession & handover', actions: { view: 'crm.possession', edit: 'crm.possession', approve: 'crm.docs.approve' } },
  { group: 'Sales CRM', module: 'Campaigns & marketing', actions: { view: 'crm.campaigns', add: 'crm.campaigns', edit: 'crm.campaigns' } },
  { group: 'Sales CRM', module: 'Targets & incentives', actions: { view: 'sales.targets', edit: 'sales.targets' } },
  { group: 'Home loans', module: 'Loan files', actions: { view: 'loan.view', add: 'loan.work', edit: 'loan.work', approve: 'loan.manage', assign: 'loan.manage', manage: 'loan.manage' } },
  { group: 'HR', module: 'Employees', actions: { view: 'employees.read', add: 'employees.write', edit: 'employees.write', manage: 'hr.lifecycle' } },
  { group: 'HR', module: 'Attendance', actions: { view: 'attendance.read', edit: 'attendance.manage', manage: 'shifts.manage' } },
  { group: 'HR', module: 'Leave', actions: { view: 'leave.team', approve: 'approvals.act', export: 'leave.reports', manage: 'leave.manage' } },
  { group: 'Payroll', module: 'Payroll', actions: { view: 'payroll.run', add: 'payroll.run', approve: 'payroll.approve', manage: 'payroll.lock' } },
  { group: 'Payroll', module: 'Expenses', actions: { view: 'expenses.read_all', approve: 'expenses.review', manage: 'payments.record' } },
  { group: 'Accounts', module: 'Accounts', actions: { view: 'accounts.read', add: 'accounts.post', manage: 'accounts.manage' } },
  { group: 'Construction', module: 'Construction', actions: { view: 'construction.view', edit: 'construction.manage' } },
  { group: 'Construction', module: 'Materials & purchase', actions: { view: 'materials.read', add: 'materials.write', manage: 'materials.manage', approve: 'purchase.manage' } },
  { group: 'Admin', module: 'Tasks', actions: { view: 'tasks.manage', assign: 'tasks.manage' } },
  { group: 'Admin', module: 'Vastu Compass (mobile app)', actions: { view: 'vastu.compass' } },
  { group: 'Admin', module: 'PTKS petty cash (mobile app)', actions: { view: 'petty.cash', add: 'petty.cash' } },
  { group: 'Admin', module: 'Reports', actions: { view: 'reports.read', export: 'reports.read' } },
  { group: 'Admin', module: 'Users & permissions', actions: { view: 'audit.read', manage: 'roles.manage' } },
  { group: 'Admin', module: 'Settings', actions: { manage: 'settings.manage' } },
];
/** Field-level rows shown under the matrix. */
export const FIELD_MATRIX: { field: string; view?: string; edit?: string }[] = [
  { field: 'Customer name & unit', view: 'crm.bookings' },
  { field: 'Customer mobile & email', view: 'crm.field.contact' },
  { field: 'Unit price & discount', view: 'crm.inventory', edit: 'crm.field.price' },
  { field: 'Unit price list', view: 'crm.inventory', edit: 'crm.inventory.manage' },
  { field: 'Payment amounts, receipts & balance', view: 'crm.field.payments', edit: 'crm.receipts' },
  { field: 'Loan bank & loan amount', view: 'crm.field.loan', edit: 'crm.field.loan' },
  { field: 'Channel-partner commission', view: 'crm.field.commission', edit: 'crm.leads.all' },
  { field: 'Possession status', view: 'crm.possession', edit: 'crm.possession' },
  { field: 'Employee bank / PAN / Aadhaar', view: 'employees.sensitive' },
  { field: 'Employee salary', view: 'payroll.run', edit: 'salary.edit' },
];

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
