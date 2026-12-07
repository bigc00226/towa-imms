import type { Metadata } from "next";
import { PagePlaceholder } from "@/components/common/page-placeholder";

export const metadata: Metadata = { title: "月別勤怠集計" };

export default function Page() {
  return <PagePlaceholder title="月別勤怠集計" phase={7} />;
}
