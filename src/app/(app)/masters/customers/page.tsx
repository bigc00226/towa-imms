import type { Metadata } from "next";
import { PagePlaceholder } from "@/components/common/page-placeholder";

export const metadata: Metadata = { title: "顧客マスタ" };

export default function Page() {
  return <PagePlaceholder title="顧客マスタ" phase={3} />;
}
