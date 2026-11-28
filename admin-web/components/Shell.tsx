'use client';
import React, { useEffect, useState } from 'react';
import { usePathname } from 'next/navigation';
import { LayoutDashboard, Users, Network, Building2, Fingerprint, Clock3, SlidersHorizontal, CalendarCheck, Calculator, Bell, ShieldCheck, ScrollText, UserCircle, Menu, Moon, Sun, LogOut, Wallet, Receipt, Package, ListChecks, Briefcase, MapPinned, Music, Palette, FileBarChart } from 'lucide-react';
import { useBranding } from '@/lib/brand';
import { live, closeLive } from '@/lib/live';
import { api, can, logout, session } from '@/lib/api';
import { Toaster } from './ui';
import type { Permission } from '../../shared/src/permissions';

type Item = { href: string; label: string; icon: any; mod: string; perm?: Permission };
const NAV: [string, Item[]][] = [
  ['Overview', [{ href: '/', label: 'Dashboard', icon: LayoutDashboard, mod: '24', perm: 'attendance.team' }, { href: '/me', label: 'My Self-Service', icon: UserCircle, mod: '1' }]],
  ['People & Organisation', [{ href: '/employees', label: 'Employees', icon: Users, mod: '1', perm: 'employees.read' }, { href: '/organisation', label: 'Departments & Hierarchy', icon: Network, mod: '2', perm: 'org.read' },
    { href: '/projects', label: 'Projects & Sites', icon: Building2, mod: '3', perm: 'org.read' }]],
  ['Time & Attendance', [{ href: '/attendance', label: 'Attendance', icon: Fingerprint, mod: '4', perm: 'attendance.team' }, { href: '/gps', label: 'GPS Live & Routes', icon: MapPinned, mod: '5', perm: 'gps.view' }, { href: '/shifts', label: 'Shifts, Roster & Holidays', icon: Clock3, mod: '6', perm: 'attendance.team' },
    { href: '/rules', label: 'Rules Engine', icon: SlidersHorizontal, mod: '7', perm: 'rules.read' }, { href: '/leave', label: 'Leave & Approvals', icon: CalendarCheck, mod: '10–12' }]],
  ['Payroll & Money', [{ href: '/payroll', label: 'Payroll & Payslips', icon: Calculator, mod: '8–9', perm: 'payroll.read' },
    { href: '/allowances', label: 'Allowances & Advances', icon: Wallet, mod: '15', perm: 'allowances.read' },
    { href: '/expenses', label: 'Expenses & Ledgers', icon: Receipt, mod: '16–18', perm: 'expenses.team' }]],
  ['Operations', [{ href: '/assets', label: 'Assets & Inventory', icon: Package, mod: '13–14', perm: 'assets.read' },
    { href: '/tasks', label: 'Tasks & Performance', icon: ListChecks, mod: '22', perm: 'tasks.assign' },
    { href: '/hr', label: 'HR Lifecycle', icon: Briefcase, mod: '23', perm: 'exits.clear' }]],
  ['Insights & Studio', [{ href: '/reports', label: 'Reports & Exports', icon: FileBarChart, mod: '24', perm: 'reports.view' },
    { href: '/sounds', label: 'Sounds & Reminders', icon: Music, mod: '19–20', perm: 'reminders.manage' }, { href: '/branding', label: 'Branding & Themes', icon: Palette, mod: '21', perm: 'branding.write' }]],
  ['Administration', [{ href: '/notifications', label: 'Notifications', icon: Bell, mod: '24' }, { href: '/users', label: 'Users & Roles', icon: ShieldCheck, mod: '24', perm: 'users.manage' },
    { href: '/audit', label: 'Audit Logs', icon: ScrollText, mod: '24', perm: 'audit.read' }]],
];
const ROLE: Record<string, string> = { super_admin: 'Super Admin', hr_manager: 'HR Manager', accountant: 'Accountant', site_manager: 'Site Manager', department_head: 'Department Head', employee: 'Employee' };

export default function Shell({ title, children }: { title: string; children: React.ReactNode }) {
  const path = usePathname();
  const [ready, setReady] = useState(false);
  const [side, setSide] = useState(false);
  const [unread, setUnread] = useState(0);
  const [dark, setDark] = useState(false);
  const brand = useBranding();
  useEffect(() => {
    // live notifications over WebSocket (the count is also refreshed on every page load)
    const so = live(); if (!so) return;
    const onN = (n: any) => { setUnread((x) => x + 1); import('./ui').then((m) => m.toast(`🔔 ${n.title}`)); };
    so.on('notification', onN); return () => { so.off('notification', onN); };
  }, []);
  useEffect(() => {
    const s = session();
    if (!s) { window.location.href = '/login'; return; }
    if (s.mustChangePassword && path !== '/me') { window.location.href = '/me?password=1'; return; }
    setReady(true);
    try { const d = localStorage.getItem('sdi_dark') === '1'; setDark(d); document.documentElement.dataset.theme = d ? 'dark' : 'light'; } catch { /* ignore */ }
    api('/notifications/count').then((r) => setUnread(r.unread)).catch(() => {});
  }, [path]);
  if (!ready) return null;
  const s = session()!;
  const all = NAV.flatMap(([, items]) => items);
  const cur = all.find((i) => i.href === path) || all[0];
  return (
    <div className="root admin">
      <div className="shell standalone">
        <aside className={`side ${side ? 'open' : ''}`}>
          <div className="brand"><img src={brand?.theme?.logo || '/brand/mark.png'} alt="" /><div><b>{(brand?.company?.name || 'Shree Deshik Infra').toUpperCase()}</b><small>{(brand?.company?.tagline || 'Your Future, Our Foundation').toUpperCase()}</small></div></div>
          <nav>{NAV.map(([group, items]) => {
            const visible = items.filter((i) => !i.perm || can(i.perm));
            if (!visible.length) return null;
            return <React.Fragment key={group}><div className="nav-group">{group}</div>
              {visible.map((i) => <a key={i.href} href={i.href} className={`navlink ${path === i.href ? 'on' : ''}`}><i.icon size={17} /><span>{i.label}</span><em>{i.mod}</em></a>)}</React.Fragment>;
          })}</nav>
        </aside>
        <div className="main" onClick={() => side && setSide(false)}>
          <header className="top">
            <button className="icon-btn burger" onClick={(e) => { e.stopPropagation(); setSide(!side); }} aria-label="Menu"><Menu size={20} /></button>
            <b className="top-title">{title}</b><span className="mod-tag">Module {cur.mod}</span><span className="grow" />
            <a className="icon-btn" href="/notifications" aria-label="Notifications"><Bell size={19} />{unread > 0 && <i className="dotn">{unread}</i>}</a>
            <button className="icon-btn" aria-label="Dark mode" onClick={() => { const d = !dark; setDark(d); document.documentElement.dataset.theme = d ? 'dark' : 'light'; try { localStorage.setItem('sdi_dark', d ? '1' : '0'); } catch { /* ignore */ } }}>{dark ? <Sun size={18} /> : <Moon size={18} />}</button>
            <span className="me"><span className="av">{s.user.name.split(' ').map((x) => x[0]).slice(0, 2).join('')}</span><span className="who-t"><b>{s.user.name}</b><small>{ROLE[s.user.role]}</small></span></span>
            <button className="icon-btn" onClick={() => { closeLive(); logout(); }} aria-label="Log out"><LogOut size={18} /></button>
          </header>
          {children}
        </div>
      </div>
      <Toaster />
    </div>
  );
}
