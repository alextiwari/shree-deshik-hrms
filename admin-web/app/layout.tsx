import './globals.css';
import type { Metadata } from 'next';
export const metadata: Metadata = { title: 'Shree Deshik Infra – HRMS', description: 'Your Future, Our Foundation', icons: { icon: '/brand/icon-256.png' } };
export default function RootLayout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
