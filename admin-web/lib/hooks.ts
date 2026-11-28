'use client';
import { useCallback, useEffect, useState } from 'react';
import { api } from './api';
export function useLoad<T = any>(path: string | null, deps: unknown[] = []): [T | null, () => void, string] {
  const [data, setData] = useState<T | null>(null); const [err, setErr] = useState('');
  const load = useCallback(() => { if (!path) return; api<T>(path).then((d) => { setData(d); setErr(''); }).catch((e) => setErr(e.message)); }, [path]); // eslint-disable-line
  useEffect(() => { load(); }, [load, ...deps]); // eslint-disable-line
  return [data, load, err];
}
/** run an action, toast result, reload */
export async function act(fn: () => Promise<unknown>, ok: string, toast: (m: string, t?: string) => void, after?: () => void) {
  try { await fn(); toast(ok); after && after(); return true; } catch (e: any) { toast(e.message, 'bad'); return false; }
}
