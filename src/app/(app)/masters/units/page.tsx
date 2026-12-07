import type { Metadata } from "next";
import { PagePlaceholder } from "@/components/common/page-placeholder";

export const metadata: Metadata = { title: "単位マスタ" };

export default function Page() {
  return <PagePlaceholder title="単位マスタ" phase={3} />;
}
