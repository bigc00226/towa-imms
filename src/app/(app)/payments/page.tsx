import type { Metadata } from "next";
import { PagePlaceholder } from "@/components/common/page-placeholder";

export const metadata: Metadata = { title: "入金一覧" };

export default function Page() {
  return <PagePlaceholder title="入金一覧" phase={7} />;
}
