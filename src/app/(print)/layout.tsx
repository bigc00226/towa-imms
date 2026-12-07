/** 帳票の印刷用レイアウト（サイドバー・ヘッダーなし） */
export default function PrintLayout({ children }: { children: React.ReactNode }) {
  return <div className="min-h-svh bg-neutral-200 print:bg-white">{children}</div>;
}
