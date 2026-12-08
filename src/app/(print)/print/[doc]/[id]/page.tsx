import type { Metadata } from "next";
import { ClientView, DetailSkeleton } from "@/components/common/client-view";
import { PrintView } from "@/components/print/print-view";

export const metadata: Metadata = { title: "帳票の印刷" };

export default function Page() {
  return (
    <ClientView
      fallback={
        <div className="mx-auto max-w-[210mm] p-6">
          <DetailSkeleton />
        </div>
      }
    >
      <PrintView />
    </ClientView>
  );
}
