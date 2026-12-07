import type { Metadata } from "next";
import { PagePlaceholder } from "@/components/common/page-placeholder";

export const metadata: Metadata = { title: "見積一覧" };

export default function Page() {
  return <PagePlaceholder title="見積一覧" phase={4} />;
}
