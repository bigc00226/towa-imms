import type { Metadata } from "next";
import { PagePlaceholder } from "@/components/common/page-placeholder";

export const metadata: Metadata = { title: "工数分析レポート" };

export default function Page() {
  return <PagePlaceholder title="工数分析レポート" phase={8} />;
}
