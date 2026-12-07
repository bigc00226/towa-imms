import type { Metadata } from "next";
import { PagePlaceholder } from "@/components/common/page-placeholder";

export const metadata: Metadata = { title: "部門マスタ" };

export default function Page() {
  return <PagePlaceholder title="部門マスタ" phase={3} />;
}
