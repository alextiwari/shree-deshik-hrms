'use client';
import { AdminPage } from '@/components/AdminPage';
import { ProjectInventory } from '@/components/ProjectInventory';
import { CrmBookings } from '@/components/Crm';
export default function Page() { return <AdminPage><ProjectInventory mode="booking" /><CrmBookings /></AdminPage>; }
