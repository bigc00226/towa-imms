import type { Metadata } from "next";
import { PagePlaceholder } from "@/components/common/page-placeholder";

export const metadata: Metadata = { title: "請求書作成" };

export default function Page() {
  return <PagePlaceholder title="請求書作成" phase={7} />;
}
