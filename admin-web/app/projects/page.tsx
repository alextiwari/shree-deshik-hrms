'use client';
import React, { useState } from 'react';
import { Plus, MapPin } from 'lucide-react';
import Shell from '@/components/Shell';
import { Page, Card, Table, Modal, Form, Badge, toast } from '@/components/ui';
import { api, can, inr } from '@/lib/api';
import { act, useLoad } from '@/lib/hooks';

export default function Projects() {
  const [projects, reload] = useLoad<any[]>('/projects'); const [sites, rSites] = useLoad<any[]>('/sites'); const [emps] = useLoad<any>('/employees?pageSize=200');
  const [p, setP] = useState<any>(null); const [s, setS] = useState<any>(null);
  return (
    <Shell title="Projects & Sites">
      <Page title="Projects, Sites & Workforce Deployment" sub="Module 3 · geofenced sites used for GPS attendance"
        actions={can('org.write') && <><button className="btn" onClick={() => setS({ radiusM: 200 })}><MapPin size={16} />Add site</button><button className="btn primary" onClick={() => setP({ projectType: 'Residential', status: 'Active' })}><Plus size={16} />Add project</button></>}>
        <div className="grid g2">{(projects || []).map((x: any) => (
          <Card key={x.id} title={`${x.name} (${x.code})`} right={<Badge tone={x.status === 'Active' ? 'ok' : 'muted'}>{x.status}</Badge>}>
            <p className="small muted">{x.project_type} · {x.location || '—'} · Budget {inr(x.budget)} · Manager {x.manager_name || '—'}</p>
            <p className="small"><b>{x.deployed}</b> employees deployed</p>
            <p className="small"><b>Sites:</b> {(x.sites || []).map((y: any) => `${y.name} (${y.radius_m} m)`).join(', ') || '—'}</p>
            {can('org.write') && <button className="btn sm mt" onClick={() => setP({ id: x.id, code: x.code, name: x.name, location: x.location || '', projectType: x.project_type, status: x.status, budget: x.budget ?? '', managerEmployeeId: x.manager_employee_id || '' })}>Edit</button>}
          </Card>))}</div>
        {!projects?.length && <div className="alert info">No projects yet.</div>}
        <Card title="All sites (geofences)"><Table rows={sites || []} onRow={(y: any) => can('org.write') && setS({ id: y.id, projectId: y.project_id || '', name: y.name, address: y.address || '', latitude: y.latitude, longitude: y.longitude, radiusM: y.radius_m })}
          cols={[{ h: 'Site', key: 'name' }, { h: 'Project', text: (y: any) => y.project_name || 'Head office / none' }, { h: 'Latitude', right: true, key: 'latitude' }, { h: 'Longitude', right: true, key: 'longitude' }, { h: 'Radius', right: true, text: (y: any) => `${y.radius_m} m` }]} /></Card>
        {p && <Modal title={p.id ? 'Edit project' : 'New project'} onClose={() => setP(null)} footer={<button className="btn primary" onClick={async () => {
          const body = { ...p, budget: p.budget === '' ? undefined : Number(p.budget), managerEmployeeId: p.managerEmployeeId || null }; delete body.id;
          if (await act(() => (p.id ? api(`/projects/${p.id}`, { method: 'PATCH', body }) : api('/projects', { body })), 'Project saved', toast, reload)) setP(null);
        }}>Save</button>}><Form value={p} onChange={setP} fields={[{ k: 'code', label: 'Code', req: true }, { k: 'name', label: 'Name', req: true }, { k: 'location', label: 'Location' },
          { k: 'projectType', label: 'Type', type: 'select', options: ['Residential', 'Commercial', 'Industrial', 'Infrastructure'] }, { k: 'status', label: 'Status', type: 'select', options: ['Planning', 'Active', 'On hold', 'Completed'] },
          { k: 'budget', label: 'Budget (₹)', type: 'number' }, { k: 'managerEmployeeId', label: 'Project / site manager', type: 'select', num: true, options: (emps?.rows || []).map((e: any) => [e.id, e.full_name]) }]} /></Modal>}
        {s && <Modal title={s.id ? 'Edit site' : 'New site'} onClose={() => setS(null)} footer={<button className="btn primary" onClick={async () => {
          const body = { ...s, projectId: s.projectId || null, latitude: Number(s.latitude), longitude: Number(s.longitude), radiusM: Number(s.radiusM) }; delete body.id;
          if (await act(() => (s.id ? api(`/sites/${s.id}`, { method: 'PATCH', body }) : api('/sites', { body })), 'Site saved', toast, () => { rSites(); reload(); })) setS(null);
        }}>Save</button>}><p className="small muted">Tip: copy latitude/longitude from Google Maps (right-click the site → coordinates).</p>
          <Form value={s} onChange={setS} fields={[{ k: 'name', label: 'Site name', req: true }, { k: 'projectId', label: 'Project', type: 'select', num: true, options: (projects || []).map((x: any) => [x.id, x.name]) },
            { k: 'latitude', label: 'Latitude', type: 'number', step: 'any', req: true }, { k: 'longitude', label: 'Longitude', type: 'number', step: 'any', req: true }, { k: 'radiusM', label: 'Geofence radius (m)', type: 'number' }, { k: 'address', label: 'Address' }]} /></Modal>}
      </Page>
    </Shell>
  );
}
