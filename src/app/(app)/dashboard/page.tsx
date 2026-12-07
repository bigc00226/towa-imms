import type { Metadata } from "next";
import { PagePlaceholder } from "@/components/common/page-placeholder";

export const metadata: Metadata = { title: "ダッシュボード" };

export default function Page() {
  return <PagePlaceholder title="ダッシュボード" phase={2} />;
}
