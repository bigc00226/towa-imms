import type { Metadata } from "next";
import { PagePlaceholder } from "@/components/common/page-placeholder";

export const metadata: Metadata = { title: "受注編集" };

export default function Page() {
  return <PagePlaceholder title="受注編集" phase={4} />;
}
