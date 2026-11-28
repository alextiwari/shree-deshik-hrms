'use client';
import { ReactNode } from 'react';
import { AppProvider } from '@/lib/ctx';
import { Shell } from './Shell';
import { ToastProvider } from './ui';
export function AdminPage({ children }: { children: ReactNode }) { return <AppProvider><ToastProvider><Shell>{children}</Shell></ToastProvider></AppProvider>; }
