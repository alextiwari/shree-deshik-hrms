'use client';
import React, { useState } from 'react';
import { Plus, Building2 } from 'lucide-react';
import Shell from '@/components/Shell';
import { Page, Card, Table, Tabs, Modal, Form, toast } from '@/components/ui';
import { api, can } from '@/lib/api';
import { act, useLoad } from '@/lib/hooks';

function Tree({ nodes }: { nodes: any[] }) {
  return <ul>{nodes.map((n) => <li key={n.id}><span className="node"><b>{n.full_name}</b><span className="small muted">{n.designation || n.code}</span></span>{n.reports.length > 0 && <Tree nodes={n.reports} />}</li>)}</ul>;
}
export default function Organisation() {
  const [tab, setTab] = useState('tree');
  const [tree] = useLoad<any[]>('/hierarchy'); const [deps, rDeps] = useLoad<any[]>('/departments'); const [des, rDes] = useLoad<any[]>('/designations');
  const [company, rCo] = useLoad<any>('/company'); const [emps] = useLoad<any>('/employees?pageSize=200');
  const [edit, setEdit] = useState<any>(null); const [co, setCo] = useState<any>(null);
  const empOpts = (emps?.rows || []).map((e: any) => [e.id, `${e.full_name} (${e.code})`]);
  async function save() {
    const kind = edit.kind; const body: any = { name: edit.name };
    if (kind === 'departments') { body.headEmployeeId = edit.headEmployeeId || null; body.parentId = edit.parentId || null; } else body.level = Number(edit.level || 0);
    if (await act(() => (edit.id ? api(`/${kind}/${edit.id}`, { method: 'PATCH', body }) : api(`/${kind}`, { body })), 'Saved', toast, kind === 'departments' ? rDeps : rDes)) setEdit(null);
  }
  return (
    <Shell title="Departments & Hierarchy">
      <Page title="Company & Organisation" sub="Module 2 · departments, designations, reporting lines, company head">
        <Tabs value={tab} onChange={setTab} tabs={[['tree', 'Reporting hierarchy'], ['departments', 'Departments'], ['designations', 'Designations'], ['company', 'Company']]} />
        {tab === 'tree' && <Card><ul className="tree"><li><span className="node root"><Building2 size={16} /><b>{company?.name || 'Company'}</b></span>{tree && <Tree nodes={tree} />}</li></ul></Card>}
        {tab === 'departments' && <Card right={can('org.write') && <button className="btn primary" onClick={() => setEdit({ kind: 'departments' })}><Plus size={16} />Department</button>} title="Departments">
          <Table rows={deps || []} onRow={(d: any) => can('org.write') && setEdit({ kind: 'departments', id: d.id, name: d.name, headEmployeeId: d.head_employee_id || '', parentId: d.parent_id || '' })}
            cols={[{ h: 'Department', key: 'name' }, { h: 'Head', text: (d: any) => d.head_name || '—' }, { h: 'Employees', right: true, key: 'employees' }]} /></Card>}
        {tab === 'designations' && <Card right={can('org.write') && <button className="btn primary" onClick={() => setEdit({ kind: 'designations', level: 0 })}><Plus size={16} />Designation</button>} title="Designations">
          <Table rows={des || []} onRow={(d: any) => can('org.write') && setEdit({ kind: 'designations', id: d.id, name: d.name, level: d.level })} cols={[{ h: 'Designation', key: 'name' }, { h: 'Level', right: true, key: 'level' }]} /></Card>}
        {tab === 'company' && company && <Card title="Company" right={can('org.write') && <button className="btn" onClick={() => setCo({ name: company.name, tagline: company.tagline || '', headEmployeeId: company.head_employee_id || '' })}>Edit</button>}>
          <div className="grid g3 tight"><div className="kv"><span className="small muted">Name</span><b>{company.name}</b></div><div className="kv"><span className="small muted">Tagline</span><b>{company.tagline}</b></div>
            <div className="kv"><span className="small muted">Company Head (approvals)</span><b>{company.head_name || 'Not set'}</b></div></div></Card>}
        {edit && <Modal title={`${edit.id ? 'Edit' : 'New'} ${edit.kind === 'departments' ? 'department' : 'designation'}`} onClose={() => setEdit(null)} footer={<button className="btn primary" onClick={save}>Save</button>}>
          <Form value={edit} onChange={setEdit} fields={edit.kind === 'departments' ? [{ k: 'name', label: 'Name', req: true }, { k: 'headEmployeeId', label: 'Department head', type: 'select', num: true, options: empOpts },
            { k: 'parentId', label: 'Parent department', type: 'select', num: true, options: (deps || []).filter((d: any) => d.id !== edit.id).map((d: any) => [d.id, d.name]) }] : [{ k: 'name', label: 'Name', req: true }, { k: 'level', label: 'Level (seniority)', type: 'number' }]} /></Modal>}
        {co && <Modal title="Company" onClose={() => setCo(null)} footer={<button className="btn primary" onClick={async () => { if (await act(() => api('/company', { method: 'PUT', body: { ...co, headEmployeeId: co.headEmployeeId || null } }), 'Company saved', toast, rCo)) setCo(null); }}>Save</button>}>
          <Form value={co} onChange={setCo} fields={[{ k: 'name', label: 'Company name', req: true }, { k: 'tagline', label: 'Tagline' }, { k: 'headEmployeeId', label: 'Company Head', type: 'select', num: true, options: empOpts }]} /></Modal>}
      </Page>
    </Shell>
  );
}
