import type { Metadata } from "next";
import { PagePlaceholder } from "@/components/common/page-placeholder";

export const metadata: Metadata = { title: "生産指示編集" };

export default function Page() {
  return <PagePlaceholder title="生産指示編集" phase={5} />;
}
