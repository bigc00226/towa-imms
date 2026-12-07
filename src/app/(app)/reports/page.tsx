import type { Metadata } from "next";
import { PagePlaceholder } from "@/components/common/page-placeholder";

export const metadata: Metadata = { title: "レポート" };

export default function Page() {
  return <PagePlaceholder title="レポート" phase={8} />;
}
