'use client';
import { AdminPage } from '@/components/AdminPage';
import { ProjectInventory } from '@/components/ProjectInventory';
import { ChequeRegister } from '@/components/Payments';
export default function Page() { return <AdminPage><ProjectInventory mode="postsales" /><ChequeRegister /></AdminPage>; }
