'use client';
import React from 'react';
import Shell from '@/components/Shell';
import { Page, Card, Table } from '@/components/ui';
import { fmtDT } from '@/lib/api';
import { useLoad } from '@/lib/hooks';

export default function Audit() {
  const [rows] = useLoad<any[]>('/audit?limit=1000');
  return (
    <Shell title="Audit Logs">
      <Page title="Audit Logs" sub="Append-only – the database rejects any change or deletion">
        <Card pad={false}><div className="pad"><Table rows={rows || []} pageSize={25} filters={[{ key: 'e', label: 'Area', get: (a: any) => a.entity }, { key: 'u', label: 'User', get: (a: any) => a.login || 'system' }]}
          cols={[{ h: 'Time', text: (a: any) => fmtDT(a.at), sort: (a: any) => a.id }, { h: 'User', text: (a: any) => a.login || 'system' }, { h: 'Role', text: (a: any) => a.role || '' }, { h: 'Action', text: (a: any) => a.action.replace(/_/g, ' ') },
            { h: 'Record', text: (a: any) => `${a.entity} ${a.entity_id ?? ''}` }, { h: 'Details', render: (a: any) => <span className="small muted">{a.after_data ? JSON.stringify(a.after_data).slice(0, 120) : ''}</span> }]} /></div></Card>
      </Page>
    </Shell>
  );
}
