import type { Metadata } from "next";
import { PagePlaceholder } from "@/components/common/page-placeholder";

export const metadata: Metadata = { title: "帳票" };

export default function Page() {
  return (
    <div className="mx-auto max-w-4xl p-6">
      <PagePlaceholder title="帳票" phase={8} />
    </div>
  );
}
