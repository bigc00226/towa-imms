import type { Metadata } from "next";
import { PagePlaceholder } from "@/components/common/page-placeholder";

export const metadata: Metadata = { title: "日別勤怠" };

export default function Page() {
  return <PagePlaceholder title="日別勤怠" phase={7} />;
}
