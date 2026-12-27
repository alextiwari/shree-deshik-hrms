'use client';
import { AdminPage } from '@/components/AdminPage';
import { ProjectInventory } from '@/components/ProjectInventory';
import { CrmDues } from '@/components/Crm2';
export default function Page() { return <AdminPage><ProjectInventory mode="postsales" /><CrmDues /></AdminPage>; }
