import type { Metadata } from "next";
import { PagePlaceholder } from "@/components/common/page-placeholder";

export const metadata: Metadata = { title: "売掛金残高レポート" };

export default function Page() {
  return <PagePlaceholder title="売掛金残高レポート" phase={8} />;
}
