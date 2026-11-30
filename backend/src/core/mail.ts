import nodemailer from 'nodemailer';
import { Db } from './db';
import { decrypt } from './crypto';

/** Sends email through the company mailbox set in Settings → Email (e.g. noreply@sdihrms.com on Hostinger). */
export async function mailConfig(db: Db) {
  const r = await db.one(`SELECT value FROM system_settings WHERE key='mail'`); const s = await db.one(`SELECT value FROM system_settings WHERE key='mail_secret'`);
  return { ...(r?.value ?? {}), pass: decrypt(s?.value?.pass ?? null) } as { host?: string; port?: number; secure?: boolean; user?: string; from_name?: string; pass?: string | null };
}
export async function mailReady(db: Db) { const c = await mailConfig(db); return !!(c.host && c.user && c.pass); }
export async function sendMail(db: Db, to: string, subject: string, text: string, html?: string) {
  const c = await mailConfig(db); if (!c.host || !c.user || !c.pass) throw new Error('Email is not set up (Settings → Email)');
  const t = nodemailer.createTransport({ host: c.host, port: Number(c.port ?? 465), secure: c.secure !== false, auth: { user: c.user, pass: c.pass }, connectionTimeout: 15000 });
  await t.sendMail({ from: `"${c.from_name || 'SDI HRMS'}" <${c.user}>`, to, subject, text, html });
}
