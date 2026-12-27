import type { Metadata } from "next";
import { AdminPage } from "@/features/admin/admin-page";

export const metadata: Metadata = { title: "Administração das lojas | RpmDelivery", robots: { index: false } };

export default function AdministrationPage() { return <AdminPage />; }
