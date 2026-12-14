'use client';
// QR code for new employees: scan with the phone camera → the newest Android app downloads (the server always keeps the latest APK).
import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import * as I from 'lucide-react';
import { AdminPage } from '@/components/AdminPage';
import { PageHead, useLoad, useToast } from '@/components/ui';

function AppQr() {
  const toast = useToast(); const v = useLoad<any>('/public/app-version'); const [src, setSrc] = useState(''); const [url, setUrl] = useState('');
  useEffect(() => { const u = `${location.origin}/download/SDI-Employee.apk`; setUrl(u); QRCode.toDataURL(u, { width: 560, margin: 1, color: { dark: '#0F1B2D', light: '#FFFFFF' } }).then(setSrc).catch(() => setSrc('')); }, []);
  const ver = v.data?.version ? `v${v.data.version}` : null;
  return <>
    <PageHead title="App download QR" sub="New employees scan this with their phone camera. The newest app always downloads – no old version to share." />
    <div className="qr-wrap">
      <div className="card qr-card">
        <div className="qr-brand"><img src="/sdi-mark.png" alt="" /><div><b>SDI HRMS app</b><small>Shree Deshik Infra · Android</small></div>{ver && <span className="badge b-green">{ver}</span>}</div>
        {src ? <img className="qr-img" src={src} alt="QR code to download the SDI HRMS Android app" /> : <div className="empty">Making QR…</div>}
        <div className="small muted" style={{ wordBreak: 'break-all', textAlign: 'center' }}>{url}</div>
        <div className="row" style={{ gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>
          <a className="btn primary" href={url}><I.Download size={15} />Download app</a>
          <button className="btn" onClick={async () => { try { await navigator.clipboard.writeText(url); toast('Link copied'); } catch { toast('Copy did not work – long-press the link', true); } }}><I.Copy size={15} />Copy link</button>
          {src && <a className="btn" href={src} download="SDI-HRMS-app-QR.png"><I.Image size={15} />Save QR image</a>}
        </div>
      </div>
      <div className="card"><div className="card-b">
        <h3 className="mb">How a new employee installs</h3>
        <ol className="qr-steps"><li>Open the phone camera and point it at the QR code.</li><li>Tap the link → <b>SDI-Employee.apk</b> downloads.</li><li>Open the file. If Android asks, allow <b>Install unknown apps</b> for Chrome / Files.</li><li>Install, open, and log in with the mobile number or Employee ID given by HR.</li></ol>
        <p className="small muted">The QR never changes. Every time the website is updated, this link gives the newest app, and phones that already have the app get the Update popup.</p>
      </div></div>
    </div>
  </>;
}
export default function Page() { return <AdminPage><AppQr /></AdminPage>; }
