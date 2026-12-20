// Sales CRM in three departments, like a real estate sales office: Pre-sales (leads, calls, visits), Sales (inventory,
// bookings, customers) and Post-sales (collections, dues, loans). The sidebar shows each department as its own group with
// these pages; every Sales page also shows the same department bar on top (on small screens).
import * as I from 'lucide-react';
export type SalesLink = { href: string; label: string; perm: string[]; icon: any };
export type SalesModule = { key: string; label: string; icon: any; links: SalesLink[] };
const LEADS = ['crm.leads.own', 'crm.leads.all'];
export const SALES_MODULES: SalesModule[] = [
  { key: 'presales', label: 'Pre-sales', icon: I.UserSearch, links: [
    { href: '/crm/', label: 'Sales dashboard', perm: [...LEADS, 'crm.bookings'], icon: I.LayoutDashboard },
    { href: '/crm/leads/', label: 'Leads & follow-ups', perm: LEADS, icon: I.Contact },
    { href: '/crm/pipeline/', label: 'Pipeline board', perm: LEADS, icon: I.Columns3 },
    { href: '/crm/telecall/', label: 'Telecalling', perm: ['crm.telecall'], icon: I.PhoneCall },
    { href: '/crm/visits/', label: 'Site visits', perm: LEADS, icon: I.MapPin },
    { href: '/crm/quotations/', label: 'Quotations', perm: LEADS, icon: I.FileText },
    { href: '/crm/campaigns/', label: 'Marketing campaigns', perm: ['crm.campaigns', 'crm.leads.all', 'payments.record'], icon: I.Megaphone },
    { href: '/crm/partners/', label: 'Associates & brokers', perm: ['crm.leads.all'], icon: I.Handshake },
    { href: '/crm/associates/', label: 'Associate tree', perm: ['crm.leads.all', 'crm.bookings'], icon: I.Network },
    { href: '/crm/targets/', label: 'Targets & incentives', perm: ['sales.targets', ...LEADS], icon: I.Target }] },
  { key: 'sales', label: 'Sales', icon: I.Building2, links: [
    { href: '/projects-hub/', label: 'Projects (master)', perm: ['crm.inventory', 'crm.inventory.manage', 'crm.bookings', 'crm.leads.all'], icon: I.Building2 },
    { href: '/projects-hub/stacking/', label: 'Stacking plan', perm: ['crm.inventory', 'crm.leads.own', 'crm.leads.all'], icon: I.LayoutGrid },
    { href: '/projects-hub/pricing/', label: 'Pricing & rate plan', perm: ['crm.inventory', 'crm.inventory.manage'], icon: I.IndianRupee },
    { href: '/projects-hub/unit-data/', label: 'Unit details sheet', perm: ['crm.inventory', 'crm.inventory.manage', 'crm.bookings'], icon: I.Sheet },
    { href: '/projects-hub/categories/', label: 'Categories & fields', perm: ['project.categories', 'crm.inventory.manage'], icon: I.Shapes },
    { href: '/crm/overview/', label: 'Inventory overview', perm: ['crm.inventory', 'crm.bookings'], icon: I.LayoutGrid },
    { href: '/crm/inventory/', label: 'Inventory (units)', perm: ['crm.inventory', 'crm.leads.own'], icon: I.Building },
    { href: '/crm/plans/', label: '3D & 2D plans', perm: ['crm.inventory', ...LEADS], icon: I.Box },
    { href: '/crm/units/', label: 'Bulk edit units', perm: ['crm.inventory', 'crm.inventory.manage'], icon: I.Table2 },
    { href: '/crm/charges/', label: 'Project charges', perm: ['crm.inventory', 'crm.bookings', 'crm.inventory.manage'], icon: I.ReceiptIndianRupee },
    { href: '/crm/letter-formats/', label: 'Letter formats', perm: ['settings.manage', 'crm.inventory.manage', 'crm.bookings'], icon: I.FileSignature },
    { href: '/crm/prices/', label: 'Price approvals', perm: ['crm.price.approve', 'crm.inventory.manage'], icon: I.BadgePercent },
    { href: '/crm/bookings/', label: 'Bookings', perm: ['crm.bookings', 'crm.receipts'], icon: I.BadgeCheck },
    { href: '/crm/clients/', label: 'Customers', perm: ['crm.bookings', 'crm.receipts', 'crm.leads.all'], icon: I.Users },
    { href: '/crm/reports/', label: 'Sales reports', perm: [...LEADS, 'crm.bookings', 'crm.receipts', 'crm.inventory'], icon: I.BarChart3 },
    { href: '/crm/shares/', label: 'WhatsApp share report', perm: ['crm.leads.all'], icon: I.Share2 }] },
  { key: 'postsales', label: 'Post-sales', icon: I.HandCoins, links: [
    { href: '/crm/cheques/', label: 'Payments & cheques', perm: ['crm.receipts', 'crm.bookings'], icon: I.Landmark },
    { href: '/crm/client/', label: 'Client page', perm: ['crm.bookings', 'crm.receipts', 'crm.leads.all'], icon: I.Contact },
    { href: '/crm/collections/', label: 'Collections', perm: ['crm.bookings', 'crm.receipts'], icon: I.IndianRupee },
    { href: '/crm/dues/', label: 'Dues & demands', perm: ['crm.receipts', 'crm.leads.all'], icon: I.CalendarClock },
    { href: '/crm/reports/?r=collection', label: 'Collection list', perm: ['crm.receipts', 'crm.leads.all'], icon: I.ListChecks },
    { href: '/crm/requests/', label: 'Buyer requests', perm: ['crm.bookings', 'crm.receipts', 'crm.leads.all'], icon: I.MessageSquare },
    { href: '/loan/', label: 'Home loans', perm: ['loan.manage', 'loan.work', 'loan.view'], icon: I.Landmark }] },
  { key: 'setup', label: 'Sales setup', icon: I.Settings2, links: [
    { href: '/crm/masters/', label: 'Masters', perm: ['crm.leads.all', 'crm.inventory.manage', 'settings.manage'], icon: I.Database },
    { href: '/crm/sources/', label: 'Lead sources', perm: ['crm.leads.all', 'settings.manage'], icon: I.Radio },
    { href: '/crm/whatsapp/', label: 'WhatsApp kit', perm: ['crm.inventory.manage', 'settings.manage', 'crm.leads.all'], icon: I.MessageCircle },
    { href: '/settings/?tab=bookingform', label: 'Booking form', perm: ['settings.manage'], icon: I.FileCog }] },
];
const clean = (h: string) => h.split('?')[0];
/** Which department (and link) the current page belongs to – the longest matching link wins. */
export function salesPlace(path: string, search = '') {
  if (!path.startsWith('/crm')) return null;
  let best: { m: SalesModule; l: SalesLink } | null = null; let score = -1;
  // longest match wins; a link with ?options wins only when the page has those options
  for (const m of SALES_MODULES) for (const l of m.links) { const h = clean(l.href); const q = l.href.includes('?') ? l.href.split('?')[1] : '';
    if (q && !search.includes(q)) continue;
    const sc = h.length * 2 + (q ? 1 : 0);
    if ((h === '/crm/' ? path === '/crm/' || path === '/crm' : path.startsWith(h)) && sc > score) { best = { m, l }; score = sc; } }
  return best;
}
