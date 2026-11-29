/** Shared constants: roles, permissions, statuses — used by backend and admin-web. */
export const PERMISSIONS = {
  'employees.read': 'View employees', 'employees.write': 'Create / edit employees', 'employees.sensitive': 'View bank / PAN / Aadhaar',
  'org.manage': 'Manage company, departments, designations, projects, sites', 'shifts.manage': 'Manage shifts & rosters',
  'attendance.read': 'View attendance', 'attendance.manage': 'Edit attendance / corrections', 'gps.view': 'View GPS live map & routes',
  'policies.manage': 'Draft attendance & salary policies', 'policies.approve': 'Approve / activate policies',
  'payroll.run': 'Prepare payroll', 'payroll.approve': 'Approve payroll', 'payroll.lock': 'Lock payroll & publish payslips', 'salary.edit': 'Change employee salary',
  'leave.manage': 'Configure leave types, holidays, balances', 'approvals.act': 'Act on assigned approvals', 'workflows.manage': 'Configure approval workflows',
  'expenses.read_all': 'View all expense claims & bills', 'expenses.review': 'Approve / reject expenses', 'payments.record': 'Record reimbursement payments', 'ledger.read': 'View financial ledgers',
  'assets.manage': 'Manage asset inventory & assignments', 'allowances.manage': 'Manage allowances & benefits', 'audio.manage': 'Manage audio studio & reminders',
  'branding.manage': 'Manage logo, branding & themes', 'tasks.manage': 'Assign & review tasks', 'hr.lifecycle': 'Recruitment, documents, exits, announcements',
  'reports.read': 'Reports & exports', 'roles.manage': 'Manage users, roles & permissions', 'settings.manage': 'System settings', 'audit.read': 'Audit logs',
} as const;
export type Permission = keyof typeof PERMISSIONS;
const all = Object.keys(PERMISSIONS) as Permission[];
export const SYSTEM_ROLES: Record<string, { name: string; permissions: string[] }> = {
  super_admin: { name: 'Super Admin', permissions: ['*'] },
  /** Given by the Super Admin: every right (including editing other users' rights) except creating/changing Super Admins. */
  admin: { name: 'Admin', permissions: [...all] },
  hr_manager: { name: 'HR Manager', permissions: all.filter(p => !['roles.manage', 'settings.manage', 'payroll.lock', 'payments.record', 'branding.manage'].includes(p)) },
  accountant: { name: 'Accountant', permissions: ['employees.read', 'employees.sensitive', 'attendance.read', 'payroll.run', 'payroll.lock', 'expenses.read_all', 'expenses.review', 'payments.record', 'ledger.read', 'allowances.manage', 'approvals.act', 'reports.read', 'assets.manage'] },
  site_manager: { name: 'Site Manager', permissions: ['employees.read', 'attendance.read', 'attendance.manage', 'gps.view', 'approvals.act', 'tasks.manage', 'assets.manage', 'reports.read', 'expenses.read_all'] },
  department_head: { name: 'Department Head', permissions: ['employees.read', 'attendance.read', 'approvals.act', 'tasks.manage', 'reports.read', 'gps.view'] },
  employee: { name: 'Employee', permissions: [] },
};
/** Roles whose visibility is limited to their own scope (site / department / reports). */
export const SCOPED_ROLES = ['site_manager', 'department_head'];
export function hasPermission(perms: string[], p: string) { return perms.includes('*') || perms.includes(p); }
export const EXPENSE_STATUSES = ['draft', 'submitted', 'under_review', 'info_requested', 'approved', 'rejected', 'payment_processing', 'paid'] as const;
export const APPROVER_KINDS = ['senior', 'reporting_manager', 'department_head', 'hr', 'company_head', 'super_admin', 'accountant'] as const;
