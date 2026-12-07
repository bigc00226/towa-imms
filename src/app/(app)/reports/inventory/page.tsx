import type { Metadata } from "next";
import { PagePlaceholder } from "@/components/common/page-placeholder";

export const metadata: Metadata = { title: "在庫評価レポート" };

export default function Page() {
  return <PagePlaceholder title="在庫評価レポート" phase={8} />;
}
