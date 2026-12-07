import type { Metadata } from "next";
import { PagePlaceholder } from "@/components/common/page-placeholder";

export const metadata: Metadata = { title: "生産スケジュール" };

export default function Page() {
  return <PagePlaceholder title="生産スケジュール" phase={5} />;
}
