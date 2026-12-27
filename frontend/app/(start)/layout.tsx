import "@/components/site/site.css";
import { WorkspaceProvider } from "@/lib/workspace";

/** The welcome has no menus: one thing at a time. */
export default function StartLayout({ children }: { children: React.ReactNode }) {
  return <WorkspaceProvider>{children}</WorkspaceProvider>;
}
