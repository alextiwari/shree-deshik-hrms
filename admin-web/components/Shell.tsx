'use client';
import { ReactNode, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { getLang, setLang, startTranslator } from '@/lib/i18n';
import Shree from './Shree';
import { AgentAsk } from './DataAgents';
import { usePathname, useRouter } from 'next/navigation';
import Link from 'next/link';
import * as I from 'lucide-react';
import { useApp } from '@/lib/ctx';
import { LeaveNewsWatcher } from '@/components/Leave';
import { get, post, fmtDT, apiBase } from '@/lib/api';
import { Modal, ErrorBox, useToast } from './ui';
import { AskClaude } from './AskClaude';
import { GlobalSearch } from './GlobalSearch';
import { SALES_MODULES, salesPlace } from '@/lib/sales-nav';
import { MenuEditor } from './MenuEditor';
import { inApp, startAppBridge, tell } from '@/lib/app-bridge';
import { mergeOf } from '@/lib/menu-merge';
import { FestiveTheme } from './Festivals';

type Item = { href: string; label: string; icon: any; perm?: string[]; roles?: string[]; sales?: boolean; unless?: string[] };
const OUTSIDE = ['channel_partner', 'customer', 'loan_agent', 'vendor'];
const NAV: [string, Item[]][] = [
  ['Overview', [{ href: '/today/', label: 'Today – my work', icon: I.Sun }, { href: '/festivals/', label: 'Festival calendar', icon: I.PartyPopper }, { href: '/executive/', label: 'Executive dashboard', icon: I.Gauge, perm: ['reports.read', 'accounts.read'] }, { href: '/owner/', label: 'आज (Owner)', icon: I.Crown, perm: ['meetings.host', 'attendance.read'] }, { href: '/', label: 'Dashboard', icon: I.LayoutDashboard, perm: ['attendance.read', 'employees.read'] }, { href: '/approvals/', label: 'My approvals', icon: I.Inbox }, { href: '/team/', label: 'My team', icon: I.UsersRound, perm: ['tasks.manage', 'attendance.read', 'approvals.act'] }, { href: '/reports/', label: 'Reports & analytics', icon: I.BarChart3, perm: ['reports.read'] }, { href: '/tasks/', label: 'Tasks', icon: I.ListTodo }, { href: '/checklists/', label: 'Daily checklists', icon: I.ClipboardCheck, perm: ['tasks.manage', 'approvals.act', 'employees.read'] }, { href: '/meetings/', label: 'Meetings', icon: I.CalendarClock, perm: ['meetings.request', 'meetings.host', 'visitors.manage'] }, { href: '/reception/', label: 'Reception', icon: I.ConciergeBell, perm: ['visitors.manage', 'meetings.host'] }, { href: '/m/', label: 'Employee app (preview)', icon: I.Smartphone }]],
  ['HR', [{ href: '/employees/', label: 'Employees', icon: I.Users, perm: ['employees.read'] }, { href: '/insurance/', label: 'Health insurance', icon: I.HeartPulse, perm: ['employees.read'] }, { href: '/birthdays/', label: 'Birthdays', icon: I.Cake, perm: ['employees.read'] }, { href: '/policies-hr/', label: 'HR policies', icon: I.BookCheck, perm: ['hr.lifecycle', 'policies.approve'] }, { href: '/roster/', label: 'Shift roster', icon: I.CalendarRange, perm: ['attendance.manage', 'tasks.manage', 'approvals.act'] }, { href: '/overtime/', label: 'Overtime approval', icon: I.Clock4, perm: ['approvals.act', 'tasks.manage', 'attendance.read'] }, { href: '/ratings/', label: 'Monthly rating', icon: I.Star, perm: ['tasks.manage', 'approvals.act', 'hr.lifecycle'] }, { href: '/departments/', label: 'Departments', icon: I.Network, perm: ['org.manage', 'employees.read'] }, { href: '/designations/', label: 'Designations', icon: I.BadgeCheck, perm: ['org.manage', 'employees.read'] }, { href: '/hr/', label: 'HR lifecycle', icon: I.UserPlus, perm: ['hr.lifecycle'] }, { href: '/requests/', label: 'Employee requests', icon: I.MessageSquareMore, perm: ['hr.lifecycle', 'payroll.run'] }, { href: '/attendance/', label: 'Attendance', icon: I.CalendarCheck, perm: ['attendance.read'] }, { href: '/attendance/missed/', label: 'Missed punch-out', icon: I.AlarmClockOff, perm: ['attendance.read'] }, { href: '/gps/', label: 'GPS live map', icon: I.Navigation, perm: ['gps.view'] }, { href: '/shifts/', label: 'Shifts & hours', icon: I.Clock, perm: ['shifts.manage', 'employees.read'] }, { href: '/leave/', label: 'Leave management', icon: I.Plane, perm: ['leave.manage', 'leave.reports'] }, { href: '/leave/team/', label: 'Team leave', icon: I.CalendarRange, perm: ['leave.team', 'leave.manage'] }, { href: '/leave/reports/', label: 'Leave reports', icon: I.FileSpreadsheet, perm: ['leave.manage', 'leave.reports', 'leave.team'] }, { href: '/leave/my/', label: 'My leave', icon: I.CalendarHeart }]],
  ['Accounts', [{ href: '/salary-rules/', label: 'Salary & attendance rules', icon: I.SlidersHorizontal, perm: ['policies.manage', 'policies.approve', 'payroll.run'] }, { href: '/payroll/', label: 'Payroll', icon: I.Calculator, perm: ['payroll.run', 'payroll.approve', 'payroll.lock'] }, { href: '/payslips/', label: 'Salary slips', icon: I.FileText, perm: ['payroll.run', 'payroll.lock'] }, { href: '/payroll-tools/', label: 'Payslip WhatsApp & PF/ESI/TDS', icon: I.FileSpreadsheet, perm: ['payroll.run', 'payroll.lock', 'payroll.approve'] }, { href: '/incentives/', label: 'Incentives & bonus', icon: I.Gift, perm: ['payroll.run', 'payroll.approve'] }, { href: '/allowances/', label: 'Allowances & benefits', icon: I.Fuel, perm: ['allowances.manage'] }, { href: '/expenses/', label: 'Expense claims', icon: I.Receipt, perm: ['expenses.read_all'] }, { href: '/reimbursements/', label: 'Reimbursements', icon: I.Wallet, perm: ['payments.record', 'ledger.read'] }, { href: '/ledger/', label: 'Financial ledgers', icon: I.BookOpen, perm: ['ledger.read'] }, { href: '/accounts/', label: 'Accounts & books (double entry)', icon: I.Scale, perm: ['accounts.read'] }]],
  ['Administration', [{ href: '/users/', label: 'Users, roles & permissions', icon: I.ShieldCheck, perm: ['roles.manage', 'audit.read'] }, { href: '/permission-center/', label: 'Permission center', icon: I.KeyRound, perm: ['roles.manage', 'audit.read'] }, { href: '/agents/', label: 'Department agents', icon: I.Bot, perm: ['settings.manage', 'roles.manage'] }, { href: '/settings/', label: 'System settings', icon: I.Settings, perm: ['settings.manage', 'workflows.manage'] }, { href: '/audit/', label: 'Audit logs', icon: I.ScrollText, perm: ['audit.read'] }, { href: '/errors/', label: 'System errors', icon: I.AlertTriangle, perm: ['settings.manage'] }, { href: '/backups/', label: 'Backups', icon: I.DatabaseBackup, roles: ['super_admin', 'admin'] }, { href: '/app-qr/', label: 'App download QR', icon: I.QrCode, perm: ['settings.manage', 'roles.manage'] }, { href: '/sales-reset/', label: 'Reset sales data', icon: I.Eraser, roles: ['super_admin'] }, { href: '/branding/', label: 'Branding & themes', icon: I.Palette, perm: ['branding.manage'] }, { href: '/audio/', label: 'Voice & ringtone studio', icon: I.Music, perm: ['audio.manage'] }]],
  ['Projects', [{ href: '/projects-hub/', label: 'All projects', icon: I.Building2, perm: ['crm.inventory', 'crm.leads.all', 'org.manage', 'construction.view', 'crm.bookings'] }, { href: '/crm/inventory/', label: 'Available units', icon: I.Building, perm: ['crm.leads.own'], unless: ['crm.inventory', 'crm.leads.all', 'org.manage', 'construction.view', 'crm.bookings'] }, { href: '/projects-hub/templates/', label: 'Project templates', icon: I.LayoutTemplate, perm: ['crm.inventory', 'crm.leads.all', 'org.manage', 'construction.view', 'crm.bookings'] }, { href: '/projects-hub/categories/', label: 'Categories & fields', icon: I.Shapes, perm: ['project.categories', 'crm.inventory.manage', 'crm.inventory'] }, { href: '/crm/prices/', label: 'Price approvals', icon: I.BadgePercent, perm: ['crm.price.approve', 'crm.inventory.manage'] }]],
  ...SALES_MODULES.filter(m => m.key !== 'setup').map(m => [m.label, m.links.map(l => ({ href: l.href, label: l.label, icon: l.icon, perm: l.perm, sales: true }))] as [string, Item[]]),
  ['Construction', [{ href: '/construction/', label: 'Construction & cost control', icon: I.HardHat, perm: ['construction.view', 'construction.manage'] }, { href: '/project-register/', label: 'Project register (archive)', icon: I.Archive, perm: ['org.manage', 'construction.view', 'crm.inventory'] }, { href: '/projects/', label: 'Projects', icon: I.Building2, perm: ['org.manage', 'employees.read'] }, { href: '/sites/', label: 'Sites & geofences', icon: I.MapPin, perm: ['org.manage', 'employees.read'] }, { href: '/materials/', label: 'Material stock', icon: I.Boxes, perm: ['materials.read'] }, { href: '/operations/', label: 'Purchase & site ops', icon: I.Truck, perm: ['materials.read', 'purchase.manage', 'tasks.manage'] }, { href: '/assets/', label: 'Asset inventory', icon: I.Laptop, perm: ['assets.manage'] }, { href: '/expiring/', label: 'Ending soon (papers)', icon: I.AlarmClock, perm: ['hr.lifecycle', 'org.manage', 'assets.manage'] }, { href: '/documents/', label: 'Document centre', icon: I.FileStack, perm: ['construction.view', 'org.manage', 'hr.lifecycle'] }]],
  ['Home loans', [{ href: '/loan/', label: 'Loan dashboard', icon: I.Landmark, perm: ['loan.manage', 'loan.work', 'loan.view'] }, { href: '/loan/files/', label: 'Loan files (unit-wise)', icon: I.FolderKanban, perm: ['loan.manage', 'loan.work', 'loan.view'] }, { href: '/loan/reports/', label: 'Agent daily reports', icon: I.ClipboardList, perm: ['loan.manage', 'loan.work', 'loan.view'] }, { href: '/loan/agents/', label: 'Loan agents & commission', icon: I.UserCog, perm: ['loan.manage', 'loan.view'] }]],
  ['My account', [{ href: '/portal/', label: 'My portal', icon: I.Home, roles: ['channel_partner', 'customer'] }, { href: '/loan/my/', label: 'My loan files', icon: I.FolderKanban, roles: ['loan_agent'] }, { href: '/vendor/', label: 'My orders, bills & payments', icon: I.Truck, roles: ['vendor'] }]],
];

/** Menu order: daily work first, Administration (with the Sales setup pages) always last. */
const ORDER = ['Overview', 'Projects', 'Pre-sales', 'Sales', 'Post-sales', 'Home loans', 'Construction', 'HR', 'Accounts', 'My account', 'Administration'];
NAV.sort((a, b) => ORDER.indexOf(a[0]) - ORDER.indexOf(b[0]));
NAV.find(([g]) => g === 'Administration')![1].splice(3, 0, ...SALES_MODULES.find(m => m.key === 'setup')!.links.map(l => ({ href: l.href, label: l.label, icon: l.icon, perm: l.perm, sales: true })));
/** Unit pages belong to a project: they are opened from inside it and keep "Projects" marked in the menu. */
const IN_PROJECT: Record<string, string> = { '/crm/inventory/': 'Inventory', '/crm/overview/': 'Inventory overview', '/crm/units/': 'Bulk edit units', '/crm/plans/': '3D & 2D plans', '/crm/charges/': 'Project charges', '/projects-hub/stacking/': 'Stacking plan', '/projects-hub/pricing/': 'Pricing & rate plan', '/projects-hub/unit-data/': 'Unit details sheet' };
const inProject = (path: string) => Object.keys(IN_PROJECT).find(h => path.startsWith(h)) ?? null;
/** What the menu remembers between pages (each page draws its own frame): the open group, the scroll place and the counts. */
const nav: { open: string | null; act: string | null; top: number; notes: any[]; pending: number; ver: string | null } = { open: null, act: null, top: 0, notes: [], pending: 0, ver: null };

const ALL_HREFS = NAV.flatMap(([, items]) => items.map(i => i.href.split('?')[0]));
/** One calm icon per menu group (orange), plain line icons for the pages – a professional, consistent look. */
const GROUP_ICON: Record<string, any> = { Overview: I.Gauge, Projects: I.Building2, HR: I.Users, Accounts: I.Calculator, 'Pre-sales': I.UserSearch, Sales: I.Building2, 'Post-sales': I.HandCoins, 'Sales setup': I.Settings2,
  Construction: I.HardHat, 'Home loans': I.Landmark, 'My account': I.UserRound, Administration: I.ShieldCheck, Employee: I.Smartphone };
/** "super_admin" → "Super admin" (first letter capital, the rest small). */
const nice = (s: string) => { const t = String(s ?? '').replace(/_/g, ' ').trim(); return t ? t[0].toUpperCase() + t.slice(1) : t; };

export function Shell({ children }: { children: ReactNode }) {
  const { me, branding, loading, can, logout, mode, setMode } = useApp(); const path = usePathname(); const router = useRouter();
  const [notes, setNotes] = useState<any[]>(() => nav.notes); const [open, setOpen] = useState(false); const [pwOpen, setPwOpen] = useState(false); const [pending, setPending] = useState(() => nav.pending);
  const [collapsed, setCollapsed] = useState(false); const [search, setSearch] = useState(''); const [openG, setOpenG] = useState<string | null>(() => nav.open); const side = useRef<HTMLElement>(null);
  const [mob, setMob] = useState(false); const [menuEd, setMenuEd] = useState(false);
  useEffect(() => { setSearch(location.search); setMob(false); }, [path]);
  // One group open at a time; the arrow closes every group, also the one with the current page (its name stays marked).
  const showGroup = (g: string | null) => { nav.open = g; setOpenG(g); try { sessionStorage.setItem('sdi.navopen', JSON.stringify([g, nav.act])); } catch {} };
  const toggleGroup = (g: string) => showGroup(openG === g ? null : g);
  useEffect(() => { startAppBridge(); startTranslator(); }, []);
  const [sheet, setSheet] = useState<string | null>(null); const barRef = useRef<HTMLDivElement>(null); const told = useRef('');
  useEffect(() => { setSheet(null); }, [path, search]);
  useEffect(() => { // the Android app opens a group from its own bar, and its Back key closes what is open on the page first
    const w = window as any; w.sdiGroup = (g: string) => { setMob(false); setSheet(x => x === g ? null : g); };
    w.sdiBack = () => { const x = document.querySelector<HTMLElement>('.gsheet .iconbtn, .shell.mob-open .nav-backdrop') ?? [...document.querySelectorAll<HTMLElement>('.overlay .modal-h button[aria-label="Close"]')].pop(); if (x) { x.click(); return true; } return false; };
  }, []);
  useEffect(() => { barRef.current?.querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'center' }); }, [path, loading, me]);
  // Report website crashes to Administration → System errors (at most 10 per page visit)
  useEffect(() => {
    let sent = 0; const seen = new Set<string>();
    const report = (message: string, stack?: string) => { if (!message || sent >= 10 || seen.has(message)) return; seen.add(message); sent++; post('/system/errors/client', { message, stack, page: location.pathname }).catch(() => {}); };
    const onErr = (e: ErrorEvent) => report(e.message, e.error?.stack);
    const onRej = (e: PromiseRejectionEvent) => { const r: any = e.reason; if (r?.status) return; report(r?.message ?? String(r), r?.stack); };
    window.addEventListener('error', onErr); window.addEventListener('unhandledrejection', onRej);
    return () => { window.removeEventListener('error', onErr); window.removeEventListener('unhandledrejection', onRej); };
  }, []);
  const [ver, setVer] = useState<string | null>(() => nav.ver);
  useEffect(() => { if (!nav.ver) get('/public/server-version').then(v => setVer(nav.ver = v?.version ?? (v?.commit ? v.commit : null))).catch(() => {}); }, []);
  useEffect(() => { try { setCollapsed(localStorage.getItem('sdi.menu') === 'mini'); } catch {} }, []);
  useEffect(() => { if (loading) return; if (!me) { router.replace('/login/'); return; } if (OUTSIDE.includes(me.role)) { const home = me.role === 'loan_agent' ? '/loan/my' : me.role === 'vendor' ? '/vendor' : '/portal'; if (!path.startsWith(home)) router.replace(home + '/'); return; } if (path === '/' && ['founder', 'director'].includes(me.role) && !sessionStorage.getItem('sdi.owner')) { sessionStorage.setItem('sdi.owner', '1'); router.replace('/owner/'); return; } if (path === '/' && !sessionStorage.getItem('sdi.today') && !sessionStorage.getItem('sdi.owner')) { sessionStorage.setItem('sdi.today', '1'); router.replace('/today/'); return; } if (!can('visitors.manage', 'meetings.request', 'employees.read', 'attendance.read', 'payroll.run', 'expenses.read_all', 'assets.manage', 'branding.manage', 'roles.manage', 'leave.manage', 'approvals.act', 'crm.leads.own', 'crm.leads.all', 'crm.bookings', 'crm.receipts', 'crm.inventory', 'loan.manage', 'loan.work')) router.replace('/m/'); }, [me, loading]);
  useEffect(() => { if (!me) return; const f = () => { get('/me/notifications').then(x => setNotes(nav.notes = x)).catch(() => {}); get('/approvals/inbox').then(x => setPending(nav.pending = x.length)).catch(() => {}); }; f(); const t = setInterval(f, 30000); return () => clearInterval(t); }, [me, path]);
  const actName = useRef<string | null>(null);
  useLayoutEffect(() => { if (side.current) side.current.scrollTop = nav.top; }, [loading]);
  useEffect(() => { // coming to a page of another group opens that group; staying in the same group keeps it as the person left it
    const g = actName.current; if (loading || !me || !g) return;
    if (nav.act == null) { try { const [o, a] = JSON.parse(sessionStorage.getItem('sdi.navopen') ?? '[]'); if (a === g) { nav.act = g; nav.open = o ?? null; setOpenG(nav.open); return; } } catch {} }
    if (nav.act !== g) { nav.act = g; showGroup(g); }
  });
  if (loading || !me) return <div className="empty" style={{ paddingTop: 120 }}>Loading…</div>;
  const hiddenMenu = new Set<string>((me as any).menu_hidden ?? []);
  const allowed = (i: Item) => (i.roles ? i.roles.includes(me.role) : !OUTSIDE.includes(me.role)) && (!i.perm || can(...i.perm)) && !(i.unless && can(...i.unless)) && !hiddenMenu.has(i.href) && !(i.href === '/m/' && inApp());
  const here = salesPlace(path, search);
  const isAct1 = (i: Item) => i.sales && path.startsWith('/crm') ? here?.l.href === i.href : i.href === '/' ? path === '/' : i.href === '/projects-hub/' && inProject(path) ? true : i.href.includes('?') ? path === i.href.split('?')[0] && search.includes(i.href.split('?')[1]) : path.startsWith(i.href.split('?')[0]) && !ALL_HREFS.some(h => h.length > i.href.length && h.startsWith(i.href) && path.startsWith(h)) && !here;
  // Merged pages: one menu entry (shown where its first allowed page sits), the others become tabs on the page.
  const ALL_ITEMS = NAV.flatMap(([, it]) => it);
  const membersOf = (key: string) => { const m = mergeOf(ALL_ITEMS.find(i => mergeOf(i.href)?.key === key)!.href)!; const seen = new Set<string>(); return m.hrefs.map(h => ALL_ITEMS.find(i => i.href === h && allowed(i))).filter((i): i is Item => !!i && !seen.has(i.href) && !!seen.add(i.href)); };
  const isAct = (i: Item): boolean => { const m = (i as any).merged as string | undefined; return m ? membersOf(m).some(isAct1) : isAct1(i); };
  const placed = new Set<string>();
  const menuOf = (items: Item[]) => items.filter(allowed).flatMap(i => { const m = mergeOf(i.href); if (!m) return [i]; if (placed.has(m.key)) return []; const mem = membersOf(m.key); if (mem.length < 2) return [i]; placed.add(m.key); return [{ ...mem[0], label: m.label, icon: m.icon, merged: m.key } as Item]; });
  const tabGroup = (() => { for (const it of ALL_ITEMS) { const m = mergeOf(it.href); if (!m || !allowed(it) || !isAct1(it)) continue; const mem = membersOf(m.key); if (mem.length > 1) return { m, mem, cur: it.href }; } return null; })();
  const groups = NAV.map(([g, items]) => [g, menuOf(items)] as [string, Item[]]).filter(([, v]) => v.length);
  const mini = collapsed && !mob; const actGroup = groups.find(([, v]) => v.some(isAct));
  actName.current = actGroup?.[0] ?? null; const ip = inProject(path); const ipId = Number(new URLSearchParams(search).get('project')) || null;
  if (inApp()) { const m = JSON.stringify({ groups: groups.map(([g, v]) => ({ name: g, pages: v.length })), active: actGroup?.[0] ?? null, badge: pending }); if (told.current !== m) { told.current = m; setTimeout(() => tell('sdiMenu', JSON.parse(m)), 0); } }
  const shown = groups.find(([g]) => g === sheet);
  const unread = notes.filter(n => !n.is_read).length; const name = me.employee ? `${me.employee.first_name} ${me.employee.last_name ?? ''}` : ((me as any).display_name ?? me.email);
  return <div className={`shell${collapsed && !mob ? ' collapsed' : ''}${mob ? ' mob-open' : ''}`}>
    <div className="nav-backdrop" onClick={() => setMob(false)} />
    <aside className="sidebar" ref={side} onScroll={e => { nav.top = e.currentTarget.scrollTop; }}>
      <div className="brand"><img src={branding?.logo_url ? apiBase() + branding.logo_url.slice(4) : '/sdi-mark.png'} alt="" onError={e => ((e.target as HTMLImageElement).src = '/sdi-mark.png')} /><div><b>{(branding?.company_name ?? 'SHREE DESHIK INFRA').toUpperCase()}</b><small>{branding?.tagline ?? 'YOUR FUTURE, OUR FOUNDATION'}</small></div></div>
      {mini ? <nav className="nav nav-mini">{groups.map(([g, vis]) => { const GI = GROUP_ICON[g] ?? I.Circle; const on = g === actGroup?.[0];
        return <Link key={g} href={vis[0].href} title={g} className={`mini-g${on ? ' active' : ''}`}><GI size={24} strokeWidth={1.9} /><span className="mini-l">{g}</span>{g === 'Overview' && pending > 0 && <span className="count">{pending}</span>}</Link>; })}</nav>
      : <nav className="nav">{groups.map(([g, vis]) => {
        const hasAct = vis.some(isAct); const open = openG === g; const GI = GROUP_ICON[g] ?? I.Circle;
        return <div key={g} className="nav-sec"><button type="button" className={`nav-group${hasAct ? ' on' : ''}`} onClick={() => toggleGroup(g)} aria-expanded={open} title={g}><GI size={15} strokeWidth={2.2} /><span className="lbl">{g}</span><I.ChevronDown size={14} className="chev" style={{ transform: open ? undefined : 'rotate(-90deg)' }} /></button>
          {open && vis.map(i => { const Ico = i.icon; const act = isAct(i);
          return <Link key={i.href} href={i.href} title={i.label} className={act ? 'active' : ''}><i className="ni"><Ico size={17} strokeWidth={1.9} /></i><span className="lbl">{i.label}</span>{i.href === '/approvals/' && pending > 0 && <span className="count">{pending}</span>}</Link>; })}</div>; })}
        <div className="nav-mobonly"><button type="button" onClick={() => { setMob(false); setPwOpen(true); }}><I.KeyRound size={16} />Change password</button>{!OUTSIDE.includes(me.role) && <Link href="/account/security/"><I.ShieldCheck size={16} />Two-step login</Link>}</div>
        {!OUTSIDE.includes(me.role) && <button type="button" className="nav-custom" onClick={() => setMenuEd(true)} title="Customize menu"><I.SlidersHorizontal size={15} /><span className="lbl">Customize menu</span></button>}
        {ver && <div className="nav-group lbl" style={{ textTransform: 'none', opacity: .7, marginTop: 14 }}>Website {/^\d/.test(ver) ? `v${ver}` : ver}</div>}
      </nav>}
    </aside>
    <div className="main">
      <header className="topbar">
        <button className="iconbtn menu-btn" title={collapsed ? 'Show full menu' : 'Hide menu – bigger screen'} onClick={() => { if (window.innerWidth <= 860) { setMob(m => !m); return; } const v = !collapsed; setCollapsed(v); try { localStorage.setItem('sdi.menu', v ? 'mini' : 'full'); } catch {} }}><I.Menu size={18} /></button>
        {OUTSIDE.includes(me.role) ? <div style={{ flex: 1 }} /> : <GlobalSearch />}
        <div className="spacer" />
        <select data-notr className="btn sm" title="Language / भाषा / ભાષા" value={getLang()} onChange={e => setLang(e.target.value as any)} style={{ width: 'auto' }}><option value="en">English</option><option value="hi">हिंदी</option><option value="gu">ગુજરાતી</option></select>
        <button className="iconbtn" title="Toggle dark mode" onClick={() => setMode(mode === 'dark' ? 'light' : 'dark')}>{mode === 'dark' ? <I.Sun size={16} /> : <I.Moon size={16} />}</button>
        <div style={{ position: 'relative' }}><button className="iconbtn" onClick={() => setOpen(o => !o)} title="Notifications"><I.Bell size={16} />{unread > 0 && <span className="dot" />}</button>
          {open && <div className="card" style={{ position: 'absolute', right: 0, top: 44, width: 360, maxHeight: 440, overflowY: 'auto', zIndex: 50, boxShadow: 'var(--shadow-lg)' }}>
            <div className="card-h"><h3>Notifications</h3><button className="btn sm ghost right" onClick={async () => { await post('/me/notifications/read'); setNotes(n => n.map(x => ({ ...x, is_read: true }))); }}>Mark all read</button></div>
            {notes.length === 0 ? <div className="empty">No notifications</div> : notes.slice(0, 30).map(n => <div key={n.id} style={{ padding: '10px 16px', borderBottom: '1px solid var(--c-border)', background: n.is_read ? undefined : 'var(--tint)' }}><b style={{ fontSize: 13 }}>{n.title}</b><div className="small muted">{n.body}</div><div className="small muted">{fmtDT(n.created_at)}</div></div>)}
          </div>}</div>
        <div className="userchip"><div className="avatar">{name.split(' ').map(s => s[0]).slice(0, 2).join('')}</div><div><b style={{ fontSize: 13 }}>{name}</b><small>{OUTSIDE.includes(me.role) ? ((me as any).login_phone ?? nice(me.role)) : nice([me.role, ...((me as any).extra_roles ?? [])].map((r: string) => r.replace(/_/g, ' ')).join(' + '))}</small></div></div>
        {can('settings.manage') && <AskClaude />}
        <button className="iconbtn hide-sm" title="Change password" onClick={() => setPwOpen(true)}><I.KeyRound size={16} /></button>
        {!OUTSIDE.includes(me.role) && <Link className="iconbtn hide-sm" title="Two-step login" href="/account/security/"><I.ShieldCheck size={16} /></Link>}
        <button className="iconbtn" title="Log out" onClick={logout}><I.LogOut size={16} /></button>
      </header>
      <main className="content"><FestiveTheme />{mini && actGroup && actGroup[1].length > 1 && !(path.startsWith('/crm') && here) && <div className="sec-tabs" role="tablist"><span className="sec-name">{actGroup[0]}</span>{actGroup[1].map(i => { const Ico = i.icon; return <Link key={i.href} href={i.href} className={isAct(i) ? 'on' : ''}><Ico size={15} />{i.label}{i.href === '/approvals/' && pending > 0 && <span className="count">{pending}</span>}</Link>; })}</div>}{ip && <div className="ip-back small"><Link href="/projects-hub/">Projects</Link><I.ChevronRight size={12} />{ipId && <><Link href={`/projects-hub/view/?id=${ipId}&tab=inventory`}><I.ArrowLeft size={13} />Back to the project</Link><I.ChevronRight size={12} /></>}<b>{IN_PROJECT[ip]}</b></div>}{tabGroup && <div className="page-tabs" role="tablist">{tabGroup.mem.map(i => { const Ico = i.icon; return <Link key={i.href} href={i.href} className={i.href === tabGroup.cur ? 'on' : ''}><Ico size={15} />{i.label}</Link>; })}</div>}{children}</main>
      {me?.employee && !inApp() && <LeaveNewsWatcher />}
      {!OUTSIDE.includes(me.role) && <Shree />}{!OUTSIDE.includes(me.role) && !path.startsWith('/agents') && <AgentAsk />}
    </div>
    <nav className="mbar" aria-label="Menu" ref={barRef} hidden={groups.length < 2}>{groups.map(([g]) => { const GI = GROUP_ICON[g] ?? I.Circle; const on = g === actGroup?.[0];
      return <button key={g} type="button" className={`${on ? 'on' : ''}${sheet === g ? ' open' : ''}`} aria-expanded={sheet === g} onClick={() => setSheet(sheet === g ? null : g)}><i><GI size={21} strokeWidth={2} />{g === 'Overview' && pending > 0 && <em>{pending}</em>}</i><span>{g}</span></button>; })}</nav>
    {shown && <div className="gsheet" onClick={ev => ev.target === ev.currentTarget && setSheet(null)}><div role="dialog" aria-label={shown[0]}><header><h2>{shown[0]}</h2><button className="iconbtn" aria-label="Close" onClick={() => setSheet(null)}><I.X size={18} /></button></header>
      <div className="gsheet-grid">{shown[1].map(i => { const Ico = i.icon; const act = isAct(i); return <Link key={i.href} href={i.href} className={act ? 'on' : ''} onClick={() => setSheet(null)}><i><Ico size={22} strokeWidth={1.9} />{i.href === '/approvals/' && pending > 0 && <em>{pending}</em>}</i><span>{i.label}</span></Link>; })}</div></div></div>}
    {menuEd && <MenuEditor groups={NAV.filter(([g]) => g !== 'My account').map(([g, items]) => [g, items.filter(i => !i.roles || i.roles.includes(me.role)).map(i => ({ href: i.href, label: i.label, icon: i.icon }))] as [string, any[]]).filter(([, it]) => it.length)} onClose={() => setMenuEd(false)} />}
    {(me.must_change_password || pwOpen) && <ChangePassword onDone={me.must_change_password ? undefined : () => setPwOpen(false)} forced={me.must_change_password} />}
  </div>;
}

export function ChangePassword({ onDone, forced = true }: { onDone?: () => void; forced?: boolean }) {
  const [v, setV] = useState({ current_password: '', new_password: '' }); const [err, setErr] = useState<any>(null); const toast = useToast();
  return <Modal title="Set a new password" onClose={() => onDone?.()} footer={<button className="btn primary" onClick={async () => { try { await post('/auth/change-password', v); toast('Password updated'); location.reload(); } catch (e) { setErr(e); } }}>Update password</button>}>
    <p className="muted" style={{ marginTop: 0 }}>{forced ? 'For security, change the temporary password before continuing.' : 'At least 10 characters with letters and numbers.'}</p><ErrorBox e={err} />
    <div className="form mt"><div className="fld full"><label>Current / temporary password</label><input type="password" value={v.current_password} onChange={e => setV({ ...v, current_password: e.target.value })} /></div>
      <div className="fld full"><label>New password</label><input type="password" value={v.new_password} onChange={e => setV({ ...v, new_password: e.target.value })} /><div className="hint">At least 10 characters with letters and numbers.</div></div></div>
  </Modal>;
}
