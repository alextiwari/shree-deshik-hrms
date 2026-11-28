import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { LayoutDashboard, Users, Network, Building2, Fingerprint, Map, Clock3, SlidersHorizontal, Calculator, FileText, CalendarCheck, Receipt, Wallet, BookOpen, Package, Fuel, AudioLines, Palette, ListChecks, Briefcase, BarChart3, ShieldCheck, Settings as Cog, ScrollText, Monitor, Smartphone, Menu, Moon, Sun } from 'lucide-react';
import { useStore, update, emp, Any } from './store';
import { Toaster } from './ui';
import { can } from './engine';
import { Dashboard, Employees, Organisation, Projects, Shifts, Rules, Attendance } from './admin1';
import { GPS, Payroll, Payslips, Leave, Allowances } from './admin2';
import { Expenses, Reimburse, Ledger, Assets, Audio, Branding, Tasks, HR, Reports, Roles, Settings, Audit } from './admin3';
import { EmployeeApp } from './employee';

const NAV: Any[] = [
  ['Overview'],
  ['dashboard', 'Overview Dashboard', LayoutDashboard, Dashboard, '24', 'dashboard'],
  ['People & Organisation'],
  ['employees', 'Employees', Users, Employees, '1', 'employees'],
  ['org', 'Departments & Hierarchy', Network, Organisation, '2', 'employees'],
  ['projects', 'Projects & Sites', Building2, Projects, '3', 'projects'],
  ['Time & Attendance'],
  ['attendance', 'Attendance', Fingerprint, Attendance, '4', 'attendance'],
  ['gps', 'GPS Live Map', Map, GPS, '5', 'gps'],
  ['shifts', 'Shifts & Roster', Clock3, Shifts, '6', 'attendance'],
  ['rules', 'Rules Engine', SlidersHorizontal, Rules, '7', 'rules'],
  ['leave', 'Leave & Approvals', CalendarCheck, Leave, '10–12', 'leave'],
  ['Payroll & Finance'],
  ['payroll', 'Payroll', Calculator, Payroll, '8', 'payroll'],
  ['payslips', 'Salary Slips', FileText, Payslips, '9', 'payslips'],
  ['allowances', 'Allowances', Fuel, Allowances, '15', 'allowances'],
  ['expenses', 'Expense Approvals', Receipt, Expenses, '16–17', 'expenses'],
  ['reimburse', 'Reimbursements', Wallet, Reimburse, '18', 'reimburse'],
  ['ledger', 'Employee Ledgers', BookOpen, Ledger, '18', 'ledger'],
  ['Operations'],
  ['assets', 'Asset Inventory', Package, Assets, '13–14', 'assets'],
  ['tasks', 'Tasks & Performance', ListChecks, Tasks, '22', 'tasks'],
  ['hr', 'HR Lifecycle & Exit', Briefcase, HR, '23', 'hr'],
  ['Studio & Brand'],
  ['audio', 'Voice & Ringtone Studio', AudioLines, Audio, '19–20', 'audio'],
  ['branding', 'Branding & Themes', Palette, Branding, '21', 'branding'],
  ['Administration'],
  ['reports', 'Reports & Analytics', BarChart3, Reports, '24', 'reports'],
  ['roles', 'Roles & Permissions', ShieldCheck, Roles, '24', 'roles'],
  ['settings', 'System Settings', Cog, Settings, '24', 'settings'],
  ['audit', 'Audit Logs', ScrollText, Audit, '24', 'audit'],
];
const PAGES = NAV.filter((n) => n.length > 1);
function groupHasItems(i: number, allowed: (n: Any) => boolean) {
  for (let j = i + 1; j < NAV.length && NAV[j].length > 1; j++) if (allowed(NAV[j])) return true;
  return false;
}
const pageFromHash = () => { const h = (location.hash || '').slice(1); return PAGES.some((p) => p[0] === h) ? h : 'dashboard'; };

function shade(hex: string, amt: number) {
  const n = parseInt(hex.slice(1), 16); const c = (x: number) => Math.max(0, Math.min(255, x + amt));
  return `#${[c(n >> 16), c((n >> 8) & 255), c(n & 255)].map((x) => x.toString(16).padStart(2, '0')).join('')}`;
}

function App() {
  const s = useStore();
  const [page, setPage] = useState(pageFromHash());
  const [side, setSide] = useState(false);
  (window as Any).__go = (k: string) => { setPage(k); setSide(false); try { history.replaceState(null, '', `#${k}`); } catch { /* sandbox */ } window.scrollTo(0, 0); };
  useEffect(() => { const f = () => setPage(pageFromHash()); window.addEventListener('hashchange', f); return () => window.removeEventListener('hashchange', f); }, []);
  const mode = s.session.mode;
  const theme = s.themes.find((t: Any) => t.active && t.app === (mode === 'employee' ? 'employee' : 'admin')) || s.themes[0];
  useEffect(() => {
    const r = document.documentElement;
    r.style.setProperty('--brand', theme.primary); r.style.setProperty('--brand-600', shade(theme.primary, -28)); r.style.setProperty('--navy', theme.navy);
    r.style.setProperty('--accent', theme.accent); r.style.setProperty('--radius', `${theme.radius}px`);
    r.dataset.theme = s.mode;
    if (s.company.favicon) { const l = document.querySelector('link[rel=icon]') as HTMLLinkElement; if (l) l.href = s.company.favicon; }
    document.title = `${s.company.name} – HRMS Preview`;
  }, [theme, s.mode, s.company.favicon, s.company.name]);
  const role = s.session.adminRole;
  const allowed = (n: Any) => role === 'Super Admin' || can(role, n[5]);
  const cur = PAGES.find((p) => p[0] === page) || PAGES[0];
  const Cur = allowed(cur) ? cur[3] : () => <div className="page"><div className="alert bad">{role} does not have access to {cur[1]}.</div></div>;
  return (
    <div className={`root ${mode}`}>
      <div className="preview-bar">
        <b>PREVIEW</b><span className="small">Sample data · for layout & flow approval</span><span className="grow" />
        <div className="seg" role="group" aria-label="Application">
          <button className={mode === 'admin' ? 'on' : ''} onClick={() => update((x) => { x.session.mode = 'admin'; })}><Monitor size={15} />Desktop Admin</button>
          <button className={mode === 'employee' ? 'on' : ''} onClick={() => update((x) => { x.session.mode = 'employee'; })}><Smartphone size={15} />Employee App</button>
        </div>
        {mode === 'admin' ? <label className="small">View as <select className="inp sm" value={role} onChange={(e) => update((x) => { x.session.adminRole = e.target.value; })}>{s.roles.filter((r: string) => r !== 'Employee').map((r: string) => <option key={r}>{r}</option>)}</select></label>
          : <label className="small">Employee <select className="inp sm" value={s.session.employeeId} onChange={(e) => update((x) => { x.session.employeeId = Number(e.target.value); })}>{s.employees.filter((e: Any) => e.status !== 'Exited').map((e: Any) => <option key={e.id} value={e.id}>{e.name}</option>)}</select></label>}
        <button className="icon-btn light" aria-label="Toggle dark mode" onClick={() => update((x) => { x.mode = x.mode === 'dark' ? 'light' : 'dark'; })}>{s.mode === 'dark' ? <Sun size={17} /> : <Moon size={17} />}</button>
      </div>
      {mode === 'employee' ? <EmployeeApp /> : (
        <div className="desk">
          <div className="win-bar"><span className="win-dots"><i /><i /><i /></span><span className="small">Shree Deshik HRMS – Windows Desktop (Admin, HR, Accountant, Management)</span></div>
          <div className="shell">
            <aside className={`side ${side ? 'open' : ''}`}>
              <div className="brand">{s.company.logo ? <img src={s.company.logo} alt="" /> : <span className="logo-fallback">SD</span>}<div><b>{s.company.name.toUpperCase()}</b><small>{s.company.tagline.toUpperCase()}</small></div></div>
              <nav>{NAV.map((n, i) => n.length === 1 ? (groupHasItems(i, allowed) ? <div key={n[0]} className="nav-group">{n[0]}</div> : null)
                : allowed(n) && <button key={n[0]} className={page === n[0] ? 'on' : ''} onClick={() => (window as Any).__go(n[0])}>{React.createElement(n[2], { size: 17 })}<span>{n[1]}</span><em>{n[4]}</em></button>)}</nav>
            </aside>
            <div className="main" onClick={() => side && setSide(false)}>
              <header className="top"><button className="icon-btn burger" onClick={(e) => { e.stopPropagation(); setSide(!side); }} aria-label="Menu"><Menu size={20} /></button>
                <b className="top-title">{cur[1]}</b><span className="mod-tag">Module {cur[4]}</span><span className="grow" />
                <span className="me"><span className="av">{(role === 'Super Admin' ? 'Rajesh Shah' : role === 'HR Manager' ? 'Anita Desai' : role === 'Accountant' ? 'Mahesh Agarwal' : role === 'Site Manager' ? 'Nilesh Bhatt' : 'Vikram Mehta').split(' ').map((x) => x[0]).join('')}</span><span className="who-t"><b>{({ 'Super Admin': 'Rajesh Shah', 'HR Manager': 'Anita Desai', Accountant: 'Mahesh Agarwal', 'Site Manager': 'Nilesh Bhatt', 'Department Head': 'Vikram Mehta' } as Any)[role]}</b><small>{role}</small></span></span></header>
              <Cur key={page + role} />
            </div>
          </div>
        </div>
      )}
      <Toaster />
    </div>
  );
}
void emp;
createRoot(document.getElementById('root')!).render(<App />);
