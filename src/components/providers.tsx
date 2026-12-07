"use client";

import { ConfirmDialogHost } from "@/components/common/confirm-dialog";
import { StoreProvider } from "@/components/common/store-provider";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";

export function Providers({ children }: { children: React.ReactNode }) {
  return (
    <TooltipProvider delayDuration={300}>
      <StoreProvider>{children}</StoreProvider>
      <ConfirmDialogHost />
      <Toaster position="top-right" richColors closeButton />
    </TooltipProvider>
  );
}
