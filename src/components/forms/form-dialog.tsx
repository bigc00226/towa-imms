"use client";

import { Loader2 } from "lucide-react";
import { useConfirm } from "@/components/common/confirm-dialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { cn } from "@/lib/utils";

/**
 * 入力ダイアログ（項目の少ないマスタの登録・編集、引当・入荷など）。
 * 入力途中で閉じようとしたら（キャンセル・Esc・外側のクリック）、破棄してよいか確かめる。
 */
export function FormDialog({
  open,
  onClose,
  title,
  description,
  dirty,
  submitting,
  onSubmit,
  submitLabel,
  wide = false,
  size,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: React.ReactNode;
  dirty: boolean;
  submitting?: boolean;
  onSubmit: (e?: React.BaseSyntheticEvent) => Promise<void>;
  submitLabel: string;
  wide?: boolean;
  /** 幅（wide より優先）。明細の表を載せるときは xl */
  size?: "default" | "wide" | "xl";
  children: React.ReactNode;
}) {
  const confirm = useConfirm();
  const requestClose = async () => {
    if (dirty) {
      const ok = await confirm({ title: "入力内容を破棄しますか？", description: "保存していない入力は失われます。", confirmLabel: "破棄する", cancelLabel: "入力に戻る", destructive: true });
      if (!ok) return;
    }
    onClose();
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !next && void requestClose()}>
      <DialogContent className={cn("max-h-[calc(100dvh-2rem)] overflow-y-auto", { default: "sm:max-w-lg", wide: "sm:max-w-2xl", xl: "sm:max-w-4xl" }[size ?? (wide ? "wide" : "default")])}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description ? <DialogDescription>{description}</DialogDescription> : <DialogDescription className="sr-only">{title}</DialogDescription>}
        </DialogHeader>
        <form onSubmit={onSubmit} noValidate className="space-y-5">
          <div className="grid gap-4 sm:grid-cols-2">{children}</div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => void requestClose()}>
              キャンセル
            </Button>
            <Button type="submit" disabled={submitting}>
              {submitting && <Loader2 className="size-4 animate-spin" />}
              {submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
