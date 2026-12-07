import type { Metadata } from "next";
import { PagePlaceholder } from "@/components/common/page-placeholder";

export const metadata: Metadata = { title: "システム設定" };

export default function Page() {
  return <PagePlaceholder title="システム設定" phase={2} />;
}
