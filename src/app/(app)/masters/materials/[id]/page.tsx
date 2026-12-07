import type { Metadata } from "next";
import { PagePlaceholder } from "@/components/common/page-placeholder";

export const metadata: Metadata = { title: "材料詳細" };

export default function Page() {
  return <PagePlaceholder title="材料詳細" phase={3} />;
}
