'use client';
import { AdminPage } from '@/components/AdminPage';
import { InventoryHub } from '@/components/InventoryHub';
/** Inventory Reports: the same project-wise screen opened on the Overview (project-wise table, availability, recent bookings) with Export. */
export default function Page() { return <AdminPage><InventoryHub initialTab="overview" title="Inventory Reports" /></AdminPage>; }
