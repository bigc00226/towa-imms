import type { Metadata } from "next";
import { PagePlaceholder } from "@/components/common/page-placeholder";

export const metadata: Metadata = { title: "マスタ管理" };

export default function Page() {
  return <PagePlaceholder title="マスタ管理" phase={3} />;
}
