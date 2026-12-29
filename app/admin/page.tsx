import type { Metadata } from "next";
import { AdminApp } from "../components/admin-app";

export const metadata: Metadata = {
  title: "管理画面 | 発表進行",
  robots: { index: false },
};

export default function AdminPage() {
  return <AdminApp />;
}
