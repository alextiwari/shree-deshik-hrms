'use client';
import React from 'react';
import Shell from '@/components/Shell';
import { Page, Card, Badge, toast } from '@/components/ui';
import { api, fmtDT } from '@/lib/api';
import { act, useLoad } from '@/lib/hooks';

export default function Notifications() {
  const [list, reload] = useLoad<any[]>('/notifications');
  return (
    <Shell title="Notifications">
      <Page title="Notifications" sub="In-app inbox (push to phones when Firebase is configured)" actions={<button className="btn" onClick={() => act(() => api('/notifications/read-all', { body: {} }), 'All marked read', toast, reload)}>Mark all read</button>}>
        <Card>{(list || []).map((n: any) => <a key={n.id} href={n.module === 'leave' ? '/leave' : '#'} onClick={() => api(`/notifications/${n.id}/read`, { body: {} }).catch(() => {})} className="notif" style={{ display: 'block', padding: '10px 4px', borderBottom: '1px solid var(--line)', background: n.is_read ? '' : 'var(--soft)' }}>
          <div className="row between"><b>{n.title}</b><span className="small muted">{fmtDT(n.created_at)}</span></div><div className="small">{n.body}</div>
          {n.is_approval_request && <Badge tone="warn">Your approval needed</Badge>}</a>)}
          {list && !list.length && <div className="empty">No notifications</div>}</Card>
      </Page>
    </Shell>
  );
}
