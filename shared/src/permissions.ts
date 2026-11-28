/**
 * Role → permission map shared by backend, admin web / desktop and Android app.
 * Approval rights for leave/expenses come from configured workflows (Phase 2),
 * not from these roles alone.
 */
export const ROLES = ['super_admin', 'hr_manager', 'accountant', 'site_manager', 'department_head', 'employee'] as const;
export type Role = (typeof ROLES)[number];

export const PERMISSIONS = {
  'org.read': ['super_admin', 'hr_manager', 'accountant', 'site_manager', 'department_head'],
  'org.write': ['super_admin', 'hr_manager'],
  'employees.read': ['super_admin', 'hr_manager', 'accountant', 'site_manager', 'department_head'],
  'employees.write': ['super_admin', 'hr_manager'],
  'employees.salary.read': ['super_admin', 'hr_manager', 'accountant'],
  'employees.salary.write': ['super_admin', 'hr_manager'],
  'shifts.write': ['super_admin', 'hr_manager'],
  'rules.read': ['super_admin', 'hr_manager', 'accountant'],
  'rules.write': ['super_admin', 'hr_manager'],
  'rules.approve': ['super_admin'],
  'attendance.team': ['super_admin', 'hr_manager', 'accountant', 'site_manager', 'department_head'],
  'attendance.all': ['super_admin', 'hr_manager', 'accountant'],
  'attendance.edit': ['super_admin', 'hr_manager'],
  'attendance.corrections.decide': ['super_admin', 'hr_manager', 'site_manager', 'department_head'],
  'payroll.read': ['super_admin', 'hr_manager', 'accountant'],
  'payroll.calculate': ['super_admin', 'hr_manager', 'accountant'],
  'payroll.approve': ['super_admin', 'hr_manager'],
  'payroll.lock': ['super_admin'],
  'users.manage': ['super_admin'],
  'audit.read': ['super_admin', 'hr_manager'],
  // Phase 3
  'assets.read': ['super_admin', 'hr_manager', 'accountant', 'site_manager', 'department_head'],
  'assets.write': ['super_admin', 'hr_manager', 'site_manager'],
  'assets.recovery.decide': ['super_admin'],
  'allowances.read': ['super_admin', 'hr_manager', 'accountant'],
  'allowances.write': ['super_admin', 'hr_manager', 'accountant'],
  'allowances.approve': ['super_admin', 'hr_manager'],
  'expenses.review': ['super_admin', 'hr_manager', 'accountant'],
  'expenses.team': ['super_admin', 'hr_manager', 'accountant', 'site_manager', 'department_head'],
  'expenses.pay': ['super_admin', 'accountant'],
  'expenses.config': ['super_admin', 'accountant'],
  'ledgers.read': ['super_admin', 'hr_manager', 'accountant'],
  'tasks.assign': ['super_admin', 'hr_manager', 'site_manager', 'department_head'],
  'performance.write': ['super_admin', 'hr_manager', 'site_manager', 'department_head'],
  'training.manage': ['super_admin', 'hr_manager'],
  'recruitment.manage': ['super_admin', 'hr_manager'],
  'hr.documents': ['super_admin', 'hr_manager'],
  'hr.warnings': ['super_admin', 'hr_manager'],
  'announcements.write': ['super_admin', 'hr_manager'],
  'exits.manage': ['super_admin', 'hr_manager'],
  'exits.clear': ['super_admin', 'hr_manager', 'accountant', 'site_manager', 'department_head'],
  'fnf.approve': ['super_admin'],
  'fnf.pay': ['super_admin', 'accountant'],
  // Phase 4
  'gps.view': ['super_admin', 'hr_manager', 'site_manager', 'department_head'],
  'gps.settings': ['super_admin'],
  'sounds.manage': ['super_admin', 'hr_manager'],
  'reminders.manage': ['super_admin', 'hr_manager'],
  'branding.write': ['super_admin'],
  'reports.view': ['super_admin', 'hr_manager', 'accountant', 'site_manager', 'department_head'],
} as const satisfies Record<string, readonly Role[]>;
export type Permission = keyof typeof PERMISSIONS;
export const can = (role: Role, p: Permission) => (PERMISSIONS[p] as readonly string[]).includes(role);
