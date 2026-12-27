'use client';
import { AdminPage } from '@/components/AdminPage';
import { ProjectInventory } from '@/components/ProjectInventory';
import { CrmCollections } from '@/components/Collections';
export default function Page() { return <AdminPage><ProjectInventory mode="postsales" /><CrmCollections /></AdminPage>; }
