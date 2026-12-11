import './globals.css';
import 'leaflet/dist/leaflet.css';
import type { Metadata, Viewport } from 'next';
export const metadata: Metadata = { title: 'Shree Deshik Infra – HRMS', description: 'Shree Deshik Infra HRMS & Workforce ERP', icons: { icon: '/favicon.png', apple: '/icon-180.png' }, manifest: '/manifest.webmanifest', appleWebApp: { capable: true, title: 'SDI HRMS', statusBarStyle: 'default' } };
export const viewport: Viewport = { width: 'device-width', initialScale: 1, themeColor: '#14264B' };
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}<script dangerouslySetInnerHTML={{ __html: "if('serviceWorker' in navigator&&location.protocol==='https:'){window.addEventListener('load',function(){navigator.serviceWorker.register('/sw.js').catch(function(){})})}" }} /></body></html>;
}
