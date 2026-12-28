// Pages that do one job are shown as ONE menu entry; the pages themselves become tabs on top of each other
// (every page keeps its own address and rights, so old links, the mobile app and "Customize menu" keep working).
import * as I from 'lucide-react';
export type MergeGroup = { key: string; label: string; icon: any; hrefs: string[] };
export const MERGED: MergeGroup[] = [
  { key: 'leave', label: 'Leave', icon: I.Plane, hrefs: ['/leave/my/', '/leave/', '/leave/team/', '/leave/reports/'] },
  { key: 'attendance', label: 'Attendance', icon: I.CalendarCheck, hrefs: ['/attendance/', '/attendance/missed/', '/overtime/', '/gps/'] },
  { key: 'shifts', label: 'Shifts & roster', icon: I.Clock, hrefs: ['/shifts/', '/roster/'] },
  { key: 'org', label: 'Departments & designations', icon: I.Network, hrefs: ['/departments/', '/designations/'] },
  { key: 'payroll', label: 'Payroll & salary slips', icon: I.Calculator, hrefs: ['/payroll/', '/payslips/', '/payroll-tools/'] },
  { key: 'expenses', label: 'Expenses & reimbursements', icon: I.Receipt, hrefs: ['/expenses/', '/reimbursements/'] },
  { key: 'books', label: 'Accounts & ledgers', icon: I.Scale, hrefs: ['/accounts/', '/ledger/'] },
  { key: 'home', label: 'Dashboard', icon: I.LayoutDashboard, hrefs: ['/today/', '/', '/owner/', '/executive/'] },
  { key: 'tasks', label: 'Tasks & checklists', icon: I.ListTodo, hrefs: ['/tasks/', '/checklists/'] },
  { key: 'meet', label: 'Meetings & reception', icon: I.CalendarClock, hrefs: ['/meetings/', '/reception/'] },
  { key: 'days', label: 'Festivals & birthdays', icon: I.PartyPopper, hrefs: ['/festivals/', '/birthdays/'] },
  { key: 'psetup', label: 'Templates & categories', icon: I.LayoutTemplate, hrefs: ['/projects-hub/templates/', '/projects-hub/categories/'] },
  { key: 'preg', label: 'Project register', icon: I.Archive, hrefs: ['/projects/', '/project-register/'] },
  { key: 'leads', label: 'Leads & follow-ups', icon: I.Contact, hrefs: ['/crm/leads/', '/crm/pipeline/'] },
  { key: 'assoc', label: 'Associates & brokers', icon: I.Handshake, hrefs: ['/crm/partners/', '/crm/associates/'] },
  { key: 'salesrep', label: 'Sales reports', icon: I.BarChart3, hrefs: ['/crm/reports/', '/crm/shares/'] },
  { key: 'extras', label: 'Incentives & allowances', icon: I.Gift, hrefs: ['/incentives/', '/allowances/'] },
  { key: 'salessetup', label: 'Sales setup', icon: I.Settings2, hrefs: ['/crm/masters/', '/crm/sources/', '/crm/letter-formats/', '/crm/whatsapp/', '/settings/?tab=bookingform'] },
  { key: 'health', label: 'Logs, errors & backups', icon: I.DatabaseBackup, hrefs: ['/audit/', '/errors/', '/backups/'] },
  { key: 'brand', label: 'Branding & sounds', icon: I.Palette, hrefs: ['/branding/', '/audio/'] },
  { key: 'clients', label: 'Customers', icon: I.Users, hrefs: ['/crm/clients/', '/crm/client/'] },
  { key: 'collect', label: 'Collections & dues', icon: I.IndianRupee, hrefs: ['/crm/collections/', '/crm/dues/', '/crm/reports/?r=collection'] },
  { key: 'loans', label: 'Home loans', icon: I.Landmark, hrefs: ['/loan/', '/loan/files/', '/loan/reports/', '/loan/agents/'] },
  { key: 'users', label: 'Users, roles & permissions', icon: I.ShieldCheck, hrefs: ['/users/', '/permission-center/'] },
];
export const mergeOf = (href: string) => MERGED.find(m => m.hrefs.includes(href));
