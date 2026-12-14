'use client';
// One place for the whole Sales CRM: module tabs (Leads & visits, Inventory, Bookings, Payments, Associates, Reports, Setup)
// and the pages of the open module, shown on top of every Sales page. Only what the user may open is shown.
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import { useApp } from '@/lib/ctx';
import { SALES_MODULES, salesPlace } from '@/lib/sales-nav';

export function SalesBar() {
  const path = usePathname(); const { can } = useApp(); const [search, setSearch] = useState(''); useEffect(() => { setSearch(location.search); }, [path]); const here = salesPlace(path, search);
  if (!here) return null;
  const mods = SALES_MODULES.map(m => ({ ...m, links: m.links.filter(l => can(...l.perm)) })).filter(m => m.links.length);
  const cur = mods.find(m => m.key === here.m.key);
  return <div className="salesbar">
    <div className="salesbar-mods">{mods.map(m => { const Ic = m.icon; return <Link key={m.key} href={m.links[0].href} className={m.key === here.m.key ? 'on' : ''}><Ic size={15} />{m.label}</Link>; })}</div>
    {cur && cur.links.length > 1 && <div className="salesbar-sub">{cur.links.map(l => <Link key={l.href} href={l.href} className={l.href === here.l.href ? 'on' : ''}>{l.label}</Link>)}</div>}
  </div>;
}
