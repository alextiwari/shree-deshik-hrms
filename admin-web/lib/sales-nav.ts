// Sales CRM in one place: the sidebar shows one "Sales CRM" group with these modules, and every Sales page shows
// the same module bar on top, so pre-sales, sales and post-sales are reached from one spot.
import * as I from 'lucide-react';
export type SalesLink = { href: string; label: string; perm: string[] };
export type SalesModule = { key: string; label: string; icon: any; links: SalesLink[] };
const LEADS = ['crm.leads.own', 'crm.leads.all'];
export const SALES_MODULES: SalesModule[] = [
  { key: 'home', label: 'Sales home', icon: I.TrendingUp, links: [{ href: '/crm/', label: 'Dashboard', perm: [...LEADS, 'crm.bookings'] }] },
  { key: 'presales', label: 'Leads & visits', icon: I.Contact, links: [
    { href: '/crm/leads/', label: 'Leads & follow-ups', perm: LEADS }, { href: '/crm/telecall/', label: 'Telecalling', perm: ['crm.telecall'] },
    { href: '/crm/visits/', label: 'Site visits', perm: LEADS }, { href: '/crm/quotations/', label: 'Quotations', perm: LEADS },
    { href: '/crm/campaigns/', label: 'Marketing campaigns', perm: ['crm.campaigns', 'crm.leads.all', 'payments.record'] }] },
  { key: 'inventory', label: 'Projects & inventory', icon: I.LayoutGrid, links: [
    { href: '/crm/overview/', label: 'Inventory overview', perm: ['crm.inventory', 'crm.bookings'] }, { href: '/crm/inventory/', label: 'Projects & units', perm: ['crm.inventory', 'crm.leads.own'] },
    { href: '/crm/plans/', label: '3D & site plan', perm: ['crm.inventory', ...LEADS] }, { href: '/crm/units/', label: 'Bulk edit units', perm: ['crm.inventory', 'crm.inventory.manage'] },
    { href: '/crm/charges/', label: 'Project charges', perm: ['crm.inventory', 'crm.bookings', 'crm.inventory.manage'] }, { href: '/crm/prices/', label: 'Price approvals', perm: ['crm.price.approve', 'crm.inventory.manage'] }] },
  { key: 'bookings', label: 'Bookings & customers', icon: I.BadgeCheck, links: [
    { href: '/crm/bookings/', label: 'Bookings', perm: ['crm.bookings', 'crm.receipts'] }, { href: '/crm/clients/', label: 'Customers', perm: ['crm.bookings', 'crm.receipts', 'crm.leads.all'] },
    { href: '/crm/requests/', label: 'Buyer requests', perm: ['crm.bookings', 'crm.receipts', 'crm.leads.all'] }, { href: '/loan/', label: 'Home loans', perm: ['loan.manage', 'loan.work', 'loan.view'] }] },
  { key: 'collections', label: 'Payments & dues', icon: I.IndianRupee, links: [
    { href: '/crm/dues/', label: 'Dues & demands', perm: ['crm.receipts', 'crm.leads.all'] }, { href: '/crm/reports/?r=collection', label: 'Collection list', perm: ['crm.receipts', 'crm.leads.all'] }] },
  { key: 'partners', label: 'Associates', icon: I.Handshake, links: [
    { href: '/crm/partners/', label: 'Associates / brokers', perm: ['crm.leads.all'] }, { href: '/crm/associates/', label: 'Associate tree', perm: ['crm.leads.all', 'crm.bookings'] },
    { href: '/crm/targets/', label: 'Targets & incentives', perm: ['sales.targets', ...LEADS] }] },
  { key: 'reports', label: 'Reports', icon: I.BarChart3, links: [{ href: '/crm/reports/', label: 'All sales reports', perm: [...LEADS, 'crm.bookings', 'crm.receipts', 'crm.inventory'] }, { href: '/crm/shares/', label: 'WhatsApp share report', perm: ['crm.leads.all'] }] },
  { key: 'setup', label: 'Sales setup', icon: I.Settings2, links: [
    { href: '/crm/masters/', label: 'Masters', perm: ['crm.leads.all', 'crm.inventory.manage', 'settings.manage'] }, { href: '/crm/sources/', label: 'Lead sources', perm: ['crm.leads.all', 'settings.manage'] },
    { href: '/crm/whatsapp/', label: 'WhatsApp kit', perm: ['crm.inventory.manage', 'settings.manage', 'crm.leads.all'] }, { href: '/settings/?tab=bookingform', label: 'Booking form', perm: ['settings.manage'] }] },
];
const clean = (h: string) => h.split('?')[0];
/** Which module (and link) the current page belongs to – the longest matching link wins. */
export function salesPlace(path: string) {
  if (!path.startsWith('/crm')) return null;
  let best: { m: SalesModule; l: SalesLink } | null = null; let score = -1;
  // longest match wins; a plain link beats one with ?options for the same page
  for (const m of SALES_MODULES) for (const l of m.links) { const h = clean(l.href); const sc = h.length * 2 + (l.href.includes('?') ? 0 : 1);
    if ((h === '/crm/' ? path === '/crm/' || path === '/crm' : path.startsWith(h)) && sc > score) { best = { m, l }; score = sc; } }
  return best;
}
