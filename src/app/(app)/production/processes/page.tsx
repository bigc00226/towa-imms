import type { Metadata } from "next";
import { PagePlaceholder } from "@/components/common/page-placeholder";

export const metadata: Metadata = { title: "工程進捗" };

export default function Page() {
  return <PagePlaceholder title="工程進捗" phase={5} />;
}
