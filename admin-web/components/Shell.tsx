'use client';
import { ReactNode, useEffect, useState } from 'react';
import { getLang, setLang, startTranslator } from '@/lib/i18n';
import Shree from './Shree';
import { usePathname, useRouter } from 'next/navigation';
import Link from 'next/link';
import * as I from 'lucide-react';
import { useApp } from '@/lib/ctx';
import { LeaveNewsWatcher } from '@/components/Leave';
import { get, post, fmtDT, apiBase } from '@/lib/api';
import { Modal, ErrorBox, useToast } from './ui';
import { AskClaude } from './AskClaude';
import { GlobalSearch } from './GlobalSearch';

type Item = { href: string; label: string; icon: any; perm?: string[]; roles?: string[] };
const OUTSIDE = ['channel_partner', 'customer', 'loan_agent', 'vendor'];
const NAV: [string, Item[]][] = [
  ['Overview', [{ href: '/executive/', label: 'Executive dashboard', icon: I.Gauge, perm: ['reports.read', 'accounts.read'] }, { href: '/owner/', label: 'आज (Owner)', icon: I.Crown, perm: ['meetings.host', 'attendance.read'] }, { href: '/', label: 'Dashboard', icon: I.LayoutDashboard, perm: ['attendance.read', 'employees.read'] }, { href: '/approvals/', label: 'My approvals', icon: I.Inbox }, { href: '/team/', label: 'My team', icon: I.UsersRound, perm: ['tasks.manage', 'attendance.read', 'approvals.act'] }, { href: '/tasks/', label: 'Tasks', icon: I.ListTodo }, { href: '/checklists/', label: 'Daily checklists', icon: I.ClipboardCheck, perm: ['tasks.manage', 'approvals.act', 'employees.read'] }, { href: '/meetings/', label: 'Meetings', icon: I.CalendarClock, perm: ['meetings.request', 'meetings.host', 'visitors.manage'] }, { href: '/reception/', label: 'Reception', icon: I.ConciergeBell, perm: ['visitors.manage', 'meetings.host'] }]],
  ['HR', [{ href: '/employees/', label: 'Employees', icon: I.Users, perm: ['employees.read'] }, { href: '/insurance/', label: 'Health insurance', icon: I.HeartPulse, perm: ['employees.read'] }, { href: '/birthdays/', label: 'Birthdays', icon: I.Cake, perm: ['employees.read'] }, { href: '/policies-hr/', label: 'HR policies', icon: I.BookCheck, perm: ['hr.lifecycle', 'policies.approve'] }, { href: '/roster/', label: 'Shift roster', icon: I.CalendarRange, perm: ['attendance.manage', 'tasks.manage', 'approvals.act'] }, { href: '/overtime/', label: 'Overtime approval', icon: I.Clock4, perm: ['approvals.act', 'tasks.manage', 'attendance.read'] }, { href: '/ratings/', label: 'Monthly rating', icon: I.Star, perm: ['tasks.manage', 'approvals.act', 'hr.lifecycle'] }, { href: '/departments/', label: 'Departments', icon: I.Network, perm: ['org.manage', 'employees.read'] }, { href: '/designations/', label: 'Designations', icon: I.BadgeCheck, perm: ['org.manage', 'employees.read'] }, { href: '/hr/', label: 'HR lifecycle', icon: I.UserPlus, perm: ['hr.lifecycle'] }, { href: '/requests/', label: 'Employee requests', icon: I.MessageSquareMore, perm: ['hr.lifecycle', 'payroll.run'] }, { href: '/attendance/', label: 'Attendance', icon: I.CalendarCheck, perm: ['attendance.read'] }, { href: '/attendance/missed/', label: 'Missed punch-out', icon: I.AlarmClockOff, perm: ['attendance.read'] }, { href: '/gps/', label: 'GPS live map', icon: I.Navigation, perm: ['gps.view'] }, { href: '/shifts/', label: 'Shifts & hours', icon: I.Clock, perm: ['shifts.manage', 'employees.read'] }, { href: '/leave/', label: 'Leave management', icon: I.Plane, perm: ['leave.manage', 'leave.reports'] }, { href: '/leave/team/', label: 'Team leave', icon: I.CalendarRange, perm: ['leave.team', 'leave.manage'] }, { href: '/leave/reports/', label: 'Leave reports', icon: I.FileSpreadsheet, perm: ['leave.manage', 'leave.reports', 'leave.team'] }, { href: '/leave/my/', label: 'My leave', icon: I.CalendarHeart }]],
  ['Accounts', [{ href: '/salary-rules/', label: 'Salary & attendance rules', icon: I.SlidersHorizontal, perm: ['policies.manage', 'policies.approve', 'payroll.run'] }, { href: '/payroll/', label: 'Payroll', icon: I.Calculator, perm: ['payroll.run', 'payroll.approve', 'payroll.lock'] }, { href: '/payslips/', label: 'Salary slips', icon: I.FileText, perm: ['payroll.run', 'payroll.lock'] }, { href: '/payroll-tools/', label: 'Payslip WhatsApp & PF/ESI/TDS', icon: I.FileSpreadsheet, perm: ['payroll.run', 'payroll.lock', 'payroll.approve'] }, { href: '/incentives/', label: 'Incentives & bonus', icon: I.Gift, perm: ['payroll.run', 'payroll.approve'] }, { href: '/allowances/', label: 'Allowances & benefits', icon: I.Fuel, perm: ['allowances.manage'] }, { href: '/expenses/', label: 'Expense claims', icon: I.Receipt, perm: ['expenses.read_all'] }, { href: '/reimbursements/', label: 'Reimbursements', icon: I.Wallet, perm: ['payments.record', 'ledger.read'] }, { href: '/ledger/', label: 'Financial ledgers', icon: I.BookOpen, perm: ['ledger.read'] }, { href: '/accounts/', label: 'Accounts & books (double entry)', icon: I.Scale, perm: ['accounts.read'] }]],
  ['Pre-sales (leads)', [{ href: '/crm/', label: 'Sales dashboard', icon: I.TrendingUp, perm: ['crm.leads.own', 'crm.leads.all', 'crm.bookings'] }, { href: '/crm/leads/', label: 'Leads', icon: I.Contact, perm: ['crm.leads.own', 'crm.leads.all'] }, { href: '/crm/telecall/', label: 'Telecalling', icon: I.Headphones, perm: ['crm.telecall'] }, { href: '/crm/quotations/', label: 'Quotations', icon: I.FileSignature, perm: ['crm.leads.own', 'crm.leads.all'] }, { href: '/crm/visits/', label: 'Site visits', icon: I.MapPinned, perm: ['crm.leads.own', 'crm.leads.all'] }, { href: '/crm/campaigns/', label: 'Marketing campaigns', icon: I.Megaphone, perm: ['crm.campaigns', 'crm.leads.all', 'payments.record'] }, { href: '/crm/sources/', label: 'Lead sources (FB, WhatsApp, web)', icon: I.Plug, perm: ['crm.leads.all', 'settings.manage'] }, { href: '/crm/whatsapp/', label: 'WhatsApp kit (brochure, links)', icon: I.MessageCircle, perm: ['crm.inventory.manage', 'settings.manage', 'crm.leads.all'] }, { href: '/crm/shares/', label: 'WhatsApp share report', icon: I.Send, perm: ['crm.leads.all'] }]],
  ['Sales', [{ href: '/crm/overview/', label: 'Inventory overview', icon: I.PieChart, perm: ['crm.inventory', 'crm.bookings'] }, { href: '/crm/inventory/', label: 'Projects & inventory', icon: I.LayoutGrid, perm: ['crm.inventory', 'crm.leads.own'] }, { href: '/crm/units/', label: 'Inventory manager (bulk edit)', icon: I.Table2, perm: ['crm.inventory', 'crm.inventory.manage'] }, { href: '/crm/plans/', label: 'Projects 3D & site plan', icon: I.Box, perm: ['crm.inventory', 'crm.leads.own', 'crm.leads.all'] }, { href: '/crm/bookings/', label: 'Bookings & buyers', icon: I.BadgeCheck, perm: ['crm.bookings', 'crm.receipts'] }, { href: '/crm/charges/', label: 'Project charges (GST, stamp…)', icon: I.Percent, perm: ['crm.inventory', 'crm.bookings', 'crm.inventory.manage'] }, { href: '/crm/prices/', label: 'Price approvals', icon: I.BadgeIndianRupee, perm: ['crm.price.approve', 'crm.inventory.manage'] }, { href: '/crm/targets/', label: 'Targets & incentives', icon: I.Target, perm: ['sales.targets', 'crm.leads.own', 'crm.leads.all'] }, { href: '/crm/masters/', label: 'Sales masters', icon: I.ListChecks, perm: ['crm.leads.all', 'crm.inventory.manage', 'settings.manage'] }]],
  ['Post-sales & clients', [{ href: '/crm/clients/', label: 'Clients (birthday, login)', icon: I.HeartHandshake, perm: ['crm.bookings', 'crm.receipts', 'crm.leads.all'] }, { href: '/crm/dues/', label: 'Dues & demands', icon: I.AlarmClock, perm: ['crm.receipts', 'crm.leads.all'] }, { href: '/crm/requests/', label: 'Buyer requests', icon: I.LifeBuoy, perm: ['crm.bookings', 'crm.receipts', 'crm.leads.all'] }]],
  ['Brokers & CP', [{ href: '/crm/partners/', label: 'Channel partners', icon: I.Handshake, perm: ['crm.leads.all'] }]],
  ['Construction', [{ href: '/construction/', label: 'Construction & cost control', icon: I.HardHat, perm: ['construction.view', 'construction.manage'] }, { href: '/project-register/', label: 'Project register (archive)', icon: I.Archive, perm: ['org.manage', 'construction.view', 'crm.inventory'] }, { href: '/projects/', label: 'Projects', icon: I.Building2, perm: ['org.manage', 'employees.read'] }, { href: '/sites/', label: 'Sites & geofences', icon: I.MapPin, perm: ['org.manage', 'employees.read'] }, { href: '/materials/', label: 'Material stock', icon: I.Boxes, perm: ['materials.read'] }, { href: '/operations/', label: 'Purchase & site ops', icon: I.Truck, perm: ['materials.read', 'purchase.manage', 'tasks.manage'] }, { href: '/assets/', label: 'Asset inventory', icon: I.Laptop, perm: ['assets.manage'] }, { href: '/expiring/', label: 'Ending soon (papers)', icon: I.AlarmClock, perm: ['hr.lifecycle', 'org.manage', 'assets.manage'] }, { href: '/documents/', label: 'Document centre', icon: I.FileStack, perm: ['construction.view', 'org.manage', 'hr.lifecycle'] }]],
  ['Home loans', [{ href: '/loan/', label: 'Loan dashboard', icon: I.Landmark, perm: ['loan.manage', 'loan.work', 'loan.view'] }, { href: '/loan/files/', label: 'Loan files (unit-wise)', icon: I.FolderKanban, perm: ['loan.manage', 'loan.work', 'loan.view'] }, { href: '/loan/reports/', label: 'Agent daily reports', icon: I.ClipboardList, perm: ['loan.manage', 'loan.work', 'loan.view'] }, { href: '/loan/agents/', label: 'Loan agents & commission', icon: I.UserCog, perm: ['loan.manage', 'loan.view'] }]],
  ['My account', [{ href: '/portal/', label: 'My portal', icon: I.Home, roles: ['channel_partner', 'customer'] }, { href: '/loan/my/', label: 'My loan files', icon: I.FolderKanban, roles: ['loan_agent'] }, { href: '/vendor/', label: 'My orders, bills & payments', icon: I.Truck, roles: ['vendor'] }]],
  ['Administration', [{ href: '/reports/', label: 'Reports & analytics', icon: I.BarChart3, perm: ['reports.read'] }, { href: '/users/', label: 'Users, roles & permissions', icon: I.ShieldCheck, perm: ['roles.manage', 'audit.read'] }, { href: '/permission-center/', label: 'Permission center', icon: I.KeyRound, perm: ['roles.manage', 'audit.read'] }, { href: '/settings/', label: 'System settings', icon: I.Settings, perm: ['settings.manage', 'workflows.manage'] }, { href: '/audit/', label: 'Audit logs', icon: I.ScrollText, perm: ['audit.read'] }, { href: '/errors/', label: 'System errors', icon: I.AlertTriangle, perm: ['settings.manage'] }, { href: '/backups/', label: 'Backups', icon: I.DatabaseBackup, roles: ['super_admin'] }, { href: '/branding/', label: 'Branding & themes', icon: I.Palette, perm: ['branding.manage'] }, { href: '/audio/', label: 'Voice & ringtone studio', icon: I.Music, perm: ['audio.manage'] }]],
];

const ALL_HREFS = NAV.flatMap(([, items]) => items.map(i => i.href));
/** Colourful menu icons (like the demo): every menu item gets its own bright colour, the same on every visit. */
const ICON_COLORS = ['#F97316', '#22C55E', '#3B82F6', '#A855F7', '#EC4899', '#14B8A6', '#EAB308', '#EF4444', '#6366F1', '#06B6D4', '#84CC16', '#F43F5E'];
const iconColor = (href: string) => { let h = 7; for (const ch of href) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return ICON_COLORS[h % ICON_COLORS.length]; };

export function Shell({ children }: { children: ReactNode }) {
  const { me, branding, loading, can, logout, mode, setMode } = useApp(); const path = usePathname(); const router = useRouter();
  const [notes, setNotes] = useState<any[]>([]); const [open, setOpen] = useState(false); const [pwOpen, setPwOpen] = useState(false); const [pending, setPending] = useState(0);
  const [collapsed, setCollapsed] = useState(false);
  useEffect(() => { startTranslator(); }, []);
  // Report website crashes to Administration → System errors (at most 10 per page visit)
  useEffect(() => {
    let sent = 0; const seen = new Set<string>();
    const report = (message: string, stack?: string) => { if (!message || sent >= 10 || seen.has(message)) return; seen.add(message); sent++; post('/system/errors/client', { message, stack, page: location.pathname }).catch(() => {}); };
    const onErr = (e: ErrorEvent) => report(e.message, e.error?.stack);
    const onRej = (e: PromiseRejectionEvent) => { const r: any = e.reason; if (r?.status) return; report(r?.message ?? String(r), r?.stack); };
    window.addEventListener('error', onErr); window.addEventListener('unhandledrejection', onRej);
    return () => { window.removeEventListener('error', onErr); window.removeEventListener('unhandledrejection', onRej); };
  }, []);
  const [ver, setVer] = useState<string | null>(null);
  useEffect(() => { get('/public/server-version').then(v => setVer(v?.version ?? (v?.commit ? v.commit : null))).catch(() => {}); }, []);
  useEffect(() => { try { setCollapsed(localStorage.getItem('sdi.menu') === 'mini'); } catch {} }, []);
  useEffect(() => { if (loading) return; if (!me) { router.replace('/login/'); return; } if (OUTSIDE.includes(me.role)) { const home = me.role === 'loan_agent' ? '/loan/my' : me.role === 'vendor' ? '/vendor' : '/portal'; if (!path.startsWith(home)) router.replace(home + '/'); return; } if (path === '/' && ['founder', 'director'].includes(me.role) && !sessionStorage.getItem('sdi.owner')) { sessionStorage.setItem('sdi.owner', '1'); router.replace('/owner/'); return; } if (!can('visitors.manage', 'meetings.request', 'employees.read', 'attendance.read', 'payroll.run', 'expenses.read_all', 'assets.manage', 'branding.manage', 'roles.manage', 'leave.manage', 'approvals.act')) router.replace('/m/'); }, [me, loading]);
  useEffect(() => { if (!me) return; const f = () => { get('/me/notifications').then(setNotes).catch(() => {}); get('/approvals/inbox').then(x => setPending(x.length)).catch(() => {}); }; f(); const t = setInterval(f, 30000); return () => clearInterval(t); }, [me, path]);
  if (loading || !me) return <div className="empty" style={{ paddingTop: 120 }}>Loading…</div>;
  const unread = notes.filter(n => !n.is_read).length; const name = me.employee ? `${me.employee.first_name} ${me.employee.last_name ?? ''}` : ((me as any).display_name ?? me.email);
  return <div className={`shell${collapsed ? ' collapsed' : ''}`}>
    <aside className="sidebar">
      <div className="brand"><img src={branding?.logo_url ? apiBase() + branding.logo_url.slice(4) : '/sdi-mark.png'} alt="" onError={e => ((e.target as HTMLImageElement).src = '/sdi-mark.png')} /><div><b>{(branding?.company_name ?? 'SHREE DESHIK INFRA').toUpperCase()}</b><small>{branding?.tagline ?? 'YOUR FUTURE, OUR FOUNDATION'}</small></div></div>
      <nav className="nav">{NAV.map(([g, items]) => { const vis = items.filter(i => (i.roles ? i.roles.includes(me.role) : !OUTSIDE.includes(me.role)) && (!i.perm || can(...i.perm))); if (!vis.length) return null;
        return <div key={g}><div className="nav-group">{g}</div>{vis.map(i => { const Ico = i.icon; const act = i.href === '/' ? path === '/' : path.startsWith(i.href) && !ALL_HREFS.some(h => h.length > i.href.length && h.startsWith(i.href) && path.startsWith(h));
          return <Link key={i.href} href={i.href} title={i.label} className={act ? 'active' : ''}><i className="ni" style={{ ['--ic' as any]: iconColor(i.href) }}><Ico size={15} strokeWidth={2.3} /></i><span className="lbl">{i.label}</span>{i.href === '/approvals/' && pending > 0 && <span className="count">{pending}</span>}</Link>; })}</div>; })}
        {!OUTSIDE.includes(me.role) && <><div className="nav-group">Employee</div><Link href="/m/" title="Employee App (preview)"><I.Smartphone size={16} /><span className="lbl">Employee App (preview)</span></Link></>}
        {ver && <div className="nav-group lbl" style={{ textTransform: 'none', opacity: .7, marginTop: 14 }}>Website {/^\d/.test(ver) ? `v${ver}` : ver}</div>}
      </nav>
    </aside>
    <div className="main">
      <header className="topbar">
        <button className="iconbtn" title={collapsed ? 'Show menu' : 'Hide menu labels'} onClick={() => { const v = !collapsed; setCollapsed(v); try { localStorage.setItem('sdi.menu', v ? 'mini' : 'full'); } catch {} }}><I.PanelLeft size={16} /></button>
        {OUTSIDE.includes(me.role) ? <div style={{ flex: 1 }} /> : <GlobalSearch />}
        <div className="spacer" />
        <select data-notr className="btn sm" title="Language / भाषा / ભાષા" value={getLang()} onChange={e => setLang(e.target.value as any)} style={{ width: 'auto' }}><option value="en">English</option><option value="hi">हिंदी</option><option value="gu">ગુજરાતી</option></select>
        <button className="iconbtn" title="Toggle dark mode" onClick={() => setMode(mode === 'dark' ? 'light' : 'dark')}>{mode === 'dark' ? <I.Sun size={16} /> : <I.Moon size={16} />}</button>
        <div style={{ position: 'relative' }}><button className="iconbtn" onClick={() => setOpen(o => !o)} title="Notifications"><I.Bell size={16} />{unread > 0 && <span className="dot" />}</button>
          {open && <div className="card" style={{ position: 'absolute', right: 0, top: 44, width: 360, maxHeight: 440, overflowY: 'auto', zIndex: 50, boxShadow: 'var(--shadow-lg)' }}>
            <div className="card-h"><h3>Notifications</h3><button className="btn sm ghost right" onClick={async () => { await post('/me/notifications/read'); setNotes(n => n.map(x => ({ ...x, is_read: true }))); }}>Mark all read</button></div>
            {notes.length === 0 ? <div className="empty">No notifications</div> : notes.slice(0, 30).map(n => <div key={n.id} style={{ padding: '10px 16px', borderBottom: '1px solid var(--c-border)', background: n.is_read ? undefined : 'var(--tint)' }}><b style={{ fontSize: 13 }}>{n.title}</b><div className="small muted">{n.body}</div><div className="small muted">{fmtDT(n.created_at)}</div></div>)}
          </div>}</div>
        <div className="userchip"><div className="avatar">{name.split(' ').map(s => s[0]).slice(0, 2).join('')}</div><div><b style={{ fontSize: 13 }}>{name}</b><small>{OUTSIDE.includes(me.role) ? ((me as any).login_phone ?? me.role.replace('_', ' ')) : [me.role, ...((me as any).extra_roles ?? [])].map((r: string) => r.replace(/_/g, ' ')).join(' + ')}</small></div></div>
        {can('settings.manage') && <AskClaude />}
        <button className="iconbtn" title="Change password" onClick={() => setPwOpen(true)}><I.KeyRound size={16} /></button>
        {!OUTSIDE.includes(me.role) && <Link className="iconbtn" title="Two-step login" href="/account/security/"><I.ShieldCheck size={16} /></Link>}
        <button className="iconbtn" title="Log out" onClick={logout}><I.LogOut size={16} /></button>
      </header>
      <main className="content">{children}</main>
      {me?.employee && <LeaveNewsWatcher />}
      {!OUTSIDE.includes(me.role) && <Shree />}
    </div>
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
