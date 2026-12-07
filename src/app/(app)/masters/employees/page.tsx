import type { Metadata } from "next";
import { PagePlaceholder } from "@/components/common/page-placeholder";

export const metadata: Metadata = { title: "社員マスタ" };

export default function Page() {
  return <PagePlaceholder title="社員マスタ" phase={3} />;
}
