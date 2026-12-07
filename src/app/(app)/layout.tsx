import { AppShell } from "@/components/layout/app-shell";

/** サイドバーとヘッダーを持つ業務画面のレイアウト */
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return <AppShell>{children}</AppShell>;
}
