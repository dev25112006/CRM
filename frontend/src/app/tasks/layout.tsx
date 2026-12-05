import type { Metadata } from "next";
import CrmShell from "../components/CrmShell";
import "../activities/activities.css";

export const metadata: Metadata = {
  title: "Tasks | LeadPilot",
  description: "Assign and track team tasks in your CRM workspace.",
};

export default function TasksLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <CrmShell active="Tasks">{children}</CrmShell>;
}
