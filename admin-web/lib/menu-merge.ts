// Pages that do one job are shown as ONE menu entry; the pages themselves become tabs on top of each other
// (every page keeps its own address and rights, so old links, the mobile app and "Customize menu" keep working).
import * as I from 'lucide-react';
export type MergeGroup = { key: string; label: string; icon: any; hrefs: string[] };
export const MERGED: MergeGroup[] = [
  { key: 'leave', label: 'Leave', icon: I.Plane, hrefs: ['/leave/my/', '/leave/', '/leave/team/', '/leave/reports/'] },
  { key: 'attendance', label: 'Attendance', icon: I.CalendarCheck, hrefs: ['/attendance/', '/attendance/missed/'] },
  { key: 'shifts', label: 'Shifts & roster', icon: I.Clock, hrefs: ['/shifts/', '/roster/'] },
  { key: 'org', label: 'Departments & designations', icon: I.Network, hrefs: ['/departments/', '/designations/'] },
  { key: 'payroll', label: 'Payroll & salary slips', icon: I.Calculator, hrefs: ['/payroll/', '/payslips/', '/payroll-tools/'] },
  { key: 'expenses', label: 'Expenses & reimbursements', icon: I.Receipt, hrefs: ['/expenses/', '/reimbursements/'] },
  { key: 'books', label: 'Accounts & ledgers', icon: I.Scale, hrefs: ['/accounts/', '/ledger/'] },
  // Keep project setup and day-to-day inventory as separate lifecycle departments.
  { key: 'projects', label: 'Projects', icon: I.Building2, hrefs: ['/projects-hub/', '/projects-hub/templates/', '/projects/', '/project-register/'] },
  { key: 'inventory', label: 'Inventory & units', icon: I.LayoutGrid, hrefs: ['/crm/inventory/', '/crm/overview/', '/crm/units/', '/crm/plans/', '/crm/charges/', '/projects-hub/stacking/', '/projects-hub/pricing/', '/projects-hub/unit-data/'] },
  { key: 'clients', label: 'Customers', icon: I.Users, hrefs: ['/crm/clients/', '/crm/client/'] },
  { key: 'collect', label: 'Collections & dues', icon: I.IndianRupee, hrefs: ['/crm/collections/', '/crm/dues/', '/crm/reports/?r=collection'] },
  { key: 'loans', label: 'Home loans', icon: I.Landmark, hrefs: ['/loan/', '/loan/files/', '/loan/reports/', '/loan/agents/'] },
  { key: 'users', label: 'Users, roles & permissions', icon: I.ShieldCheck, hrefs: ['/users/', '/permission-center/'] },
];
export const mergeOf = (href: string) => MERGED.find(m => m.hrefs.includes(href));
