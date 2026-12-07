import type { Metadata } from "next";
import { PagePlaceholder } from "@/components/common/page-placeholder";

export const metadata: Metadata = { title: "作業実績一覧" };

export default function Page() {
  return <PagePlaceholder title="作業実績一覧" phase={5} />;
}
