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
  // Projects: masters, inventory, pricing – each one menu entry, the small pages as light tabs on top
  { key: 'projects', label: 'All projects', icon: I.Building2, hrefs: ['/projects-hub/', '/projects-hub/templates/', '/projects/', '/project-register/'] },
  { key: 'projsetup', label: 'Project masters', icon: I.Shapes, hrefs: ['/projects-hub/categories/', '/crm/masters/', '/crm/charges/', '/crm/plans/', '/crm/letter-formats/'] },
  { key: 'inventory', label: 'Inventory', icon: I.Building, hrefs: ['/crm/overview/', '/crm/inventory/', '/projects-hub/stacking/', '/crm/units/'] },
  { key: 'pricing', label: 'Pricing & approvals', icon: I.IndianRupee, hrefs: ['/projects-hub/pricing/', '/crm/prices/'] },
  // Pre-sales
  { key: 'leads', label: 'Leads & follow-ups', icon: I.Contact, hrefs: ['/crm/leads/', '/crm/pipeline/', '/crm/telecall/', '/crm/visits/', '/crm/quotations/'] },
  { key: 'marketing', label: 'Marketing & lead sources', icon: I.Megaphone, hrefs: ['/crm/campaigns/', '/crm/sources/', '/crm/whatsapp/'] },
  { key: 'partners', label: 'Associates & targets', icon: I.Handshake, hrefs: ['/crm/partners/', '/crm/associates/', '/crm/targets/'] },
  // Sales
  { key: 'bookings', label: 'Bookings', icon: I.BadgeCheck, hrefs: ['/crm/bookings/', '/crm/bookings-bulk/'] },
  { key: 'clients', label: 'Customers', icon: I.Users, hrefs: ['/crm/clients/', '/crm/client/'] },
  { key: 'salesrep', label: 'Sales reports', icon: I.BarChart3, hrefs: ['/crm/reports-sales/', '/crm/shares/', '/crm/reports/'] },
  // Post-sales
  { key: 'collect', label: 'Payments & collections', icon: I.IndianRupee, hrefs: ['/crm/cheques/', '/crm/collections/', '/crm/dues/', '/crm/reports/?r=collection'] },
  { key: 'loans', label: 'Home loans', icon: I.Landmark, hrefs: ['/loan/', '/loan/files/', '/loan/reports/', '/loan/agents/'] },
  { key: 'service', label: 'Possession & documents', icon: I.KeyRound, hrefs: ['/projects-hub/unit-data/', '/crm/requests/'] },
  { key: 'users', label: 'Users, roles & permissions', icon: I.ShieldCheck, hrefs: ['/users/', '/permission-center/'] },
];
export const mergeOf = (href: string) => MERGED.find(m => m.hrefs.includes(href));
