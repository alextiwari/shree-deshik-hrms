import { PERMISSION_MATRIX, hasPermission } from '@sdi/shared';
import { AuthUser } from './auth';

/** A division = the people who can use that part of the app. Attendance, leave, tasks and own salary are used by everyone. */
const inGroups = (...g: string[]) => [...new Set(PERMISSION_MATRIX.filter(m => g.includes(m.group)).flatMap(m => Object.values(m.actions)).filter(Boolean) as string[])];
const byPerm = (perms: string[]) => (u: AuthUser) => perms.some(p => hasPermission(u.permissions, p));
export const isAdminUser = (u: AuthUser) => [u.role, ...(u.extraRoles ?? [])].some(r => r === 'admin' || r === 'super_admin');
export const DIVISIONS: Record<string, { name: string; has: (u: AuthUser) => boolean }> = {
  admin: { name: 'Admin & PTKS', has: isAdminUser },
  sales: { name: 'Sales CRM', has: byPerm(inGroups('Sales CRM')) },
  loan: { name: 'Home loans', has: byPerm([...inGroups('Home loans'), 'loan.agent']) },
  hr: { name: 'HR', has: byPerm(inGroups('HR')) },
  payroll: { name: 'Payroll', has: byPerm(inGroups('Payroll')) },
  accounts: { name: 'Accounts', has: byPerm(inGroups('Accounts')) },
  construction: { name: 'Construction & materials', has: byPerm(inGroups('Construction')) },
  portal: { name: 'Partners, buyers & vendors', has: byPerm(['partner.portal', 'customer.portal', 'vendor.portal']) },
  everyone: { name: 'Everyone (attendance, leave, tasks)', has: () => true },
};

/**
 * One line for every app build that phones must have, with the divisions whose screens changed. Only those people get the update popup
 * (and must update); all others keep working on the app they have. Build = number of the GitHub build from main (the next one is +1).
 * A security fix, or a server change that old apps cannot work with, always goes to 'everyone'.
 */
export const APP_RELEASES: { build: number; divisions: string[] }[] = [
  { build: 136, divisions: ['admin'] },   // PTKS petty cash
  { build: 137, divisions: ['admin'] },   // PTKS bill photos
  { build: 138, divisions: ['admin'] },   // PTKS: type the date, search by date
];

/** The oldest build this person may still use: from the list above and from what the admin sent by hand. Builds not on the server yet do not count. */
export function neededBuild(u: AuthUser, latest: number, sent: { build: number; divisions: string[] }[] = []) {
  return [...APP_RELEASES, ...sent].filter(r => r.build <= latest && r.divisions.some(d => DIVISIONS[d]?.has(u))).reduce((a, r) => Math.max(a, r.build), 0);
}
