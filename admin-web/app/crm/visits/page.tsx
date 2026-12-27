'use client';
import { AdminPage } from '@/components/AdminPage';
import { ProjectInventory } from '@/components/ProjectInventory';
import { CrmVisits } from '@/components/Crm';
export default function Page() { return <AdminPage><ProjectInventory mode="presales" /><CrmVisits /></AdminPage>; }
