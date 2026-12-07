"use client";

import { useState } from "react";
import { create } from "zustand";
import { TriangleAlert } from "lucide-react";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

/**
 * 確認ダイアログ。削除・取消・確定など、元に戻しにくい操作の前に出す。
 *
 *   const confirm = useConfirm();
 *   if (await confirm({ title: "見積を削除しますか？", destructive: true })) { ... }
 *   const reason = await confirm({ title: "受注を取り消しますか？", reason: { label: "取消理由" } });
 *   if (reason !== false) cancel(reason);
 */
export interface ConfirmOptions {
  title: string;
  description?: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  /** 削除・取消など、取り返しのつかない操作 */
  destructive?: boolean;
  /** 理由の入力欄を出す（入力した理由が戻り値になる） */
  reason?: { label: string; placeholder?: string; required?: boolean };
  /** お知らせだけのとき（キャンセルを出さず、確認のボタン1つにする） */
  hideCancel?: boolean;
}

interface Pending extends ConfirmOptions {
  resolve: (value: false | string) => void;
}

const useConfirmStore = create<{ pending: Pending | null; seq: number; open: (p: Pending) => void; close: () => void }>()((set) => ({
  pending: null,
  seq: 0,
  open: (pending) => set((s) => ({ pending, seq: s.seq + 1 })),
  close: () => set({ pending: null }),
}));

type ConfirmFn = {
  (options: ConfirmOptions & { reason: NonNullable<ConfirmOptions["reason"]> }): Promise<false | string>;
  (options: ConfirmOptions): Promise<boolean>;
};

const confirmImpl = (options: ConfirmOptions) =>
  new Promise<boolean | string>((resolve) => {
    const prev = useConfirmStore.getState().pending;
    prev?.resolve(false);
    useConfirmStore.getState().open({
      ...options,
      resolve: (value) => resolve(options.reason ? value : value !== false),
    });
  });

export function useConfirm(): ConfirmFn {
  return confirmImpl as ConfirmFn;
}

export function ConfirmDialogHost() {
  const pending = useConfirmStore((s) => s.pending);
  const seq = useConfirmStore((s) => s.seq);
  const close = useConfirmStore((s) => s.close);
  // ダイアログを開くたびに入力欄を空にする（開いた確認ごとに key を変える）
  return <ConfirmDialogBody key={seq} pending={pending} close={close} />;
}

function ConfirmDialogBody({ pending, close }: { pending: Pending | null; close: () => void }) {
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);
  const required = pending?.reason?.required ?? Boolean(pending?.reason);
  const invalid = required && reason.trim() === "";

  const finish = (value: false | string) => {
    pending?.resolve(value);
    close();
  };

  const submit = () => {
    if (pending?.reason && invalid) {
      setTouched(true);
      return;
    }
    finish(pending?.reason ? reason.trim() : "ok");
  };

  return (
    <AlertDialog open={pending !== null} onOpenChange={(open) => !open && finish(false)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="flex items-center gap-2">
            {pending?.destructive && <TriangleAlert className="size-4 text-destructive" aria-hidden />}
            {pending?.title}
          </AlertDialogTitle>
          {pending?.description && <AlertDialogDescription asChild><div>{pending.description}</div></AlertDialogDescription>}
        </AlertDialogHeader>
        {pending?.reason && (
          <div className="space-y-1.5">
            <Label htmlFor="confirm-reason">
              {pending.reason.label}
              {required && <span className="ml-1 text-xs text-destructive">必須</span>}
            </Label>
            <Textarea
              id="confirm-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder={pending.reason.placeholder}
              rows={3}
              aria-invalid={touched && invalid}
              autoFocus
            />
            {touched && invalid && <p className="text-xs text-destructive">{pending.reason.label}を入力してください</p>}
          </div>
        )}
        <AlertDialogFooter>
          {!pending?.hideCancel && <AlertDialogCancel>{pending?.cancelLabel ?? "キャンセル"}</AlertDialogCancel>}
          <Button variant={pending?.destructive ? "destructive" : "default"} onClick={submit}>
            {pending?.confirmLabel ?? "実行する"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
