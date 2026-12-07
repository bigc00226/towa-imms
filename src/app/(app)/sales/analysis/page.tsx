import type { Metadata } from "next";
import { PagePlaceholder } from "@/components/common/page-placeholder";

export const metadata: Metadata = { title: "売上分析" };

export default function Page() {
  return <PagePlaceholder title="売上分析" phase={6} />;
}
