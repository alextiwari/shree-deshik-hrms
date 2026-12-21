'use client';
// Sales → Project charges: same charge engine as the Project Command Center (Charges tab).
import { ExcelSync } from './ExcelSync';
import { useEffect, useState } from 'react';
import { ErrorBox, PageHead, useLoad } from '@/components/ui';
import { useApp } from '@/lib/ctx';
import { ChargeEditor } from './ChargeEditor';

export function ProjectCharges() {
  const P = useLoad<any[]>('/crm/all-projects'); const { can } = useApp(); const edit = can('crm.inventory.manage', 'settings.manage');
  const [pid, setPid] = useState('');
  useEffect(() => { if (!pid && P.data?.length) setPid(String(P.data.find((x: any) => x.for_sale)?.id ?? P.data[0].id)); }, [P.data, pid]);
  return <><PageHead title="Project charges" sub="Extra amounts on top of the agreement value – set once per project. A charge can depend on Jantri, on other charges, on area slabs or on a formula.">
      <select value={pid} onChange={e => setPid(e.target.value)} style={{ minWidth: 220 }}>{(P.data ?? []).map((p: any) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
      {pid && <a className="btn" href={`/projects-hub/view/?id=${pid}&tab=charges`}>Open in project</a>}{edit && <ExcelSync base="/crm/sheets/charges" name="Project charges" onDone={() => location.reload()} />}</PageHead>
    <ErrorBox e={P.error} />
    {pid && <ChargeEditor key={pid} pid={Number(pid)} can={edit} />}</>;
}
