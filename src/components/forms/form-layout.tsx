"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { Loader2 } from "lucide-react";
import type { FieldValues, Path, UseFormSetError } from "react-hook-form";
import { toast } from "sonner";
import { useConfirm } from "@/components/common/confirm-dialog";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { RunResult } from "@/stores/db-store";

/** 入力フォームの区画（見出しと、入力欄の並び） */
export function FormSection({
  title,
  description,
  children,
  className,
  columns = 3,
  actions,
}: {
  title: string;
  description?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  /** 広い画面での列数 */
  columns?: 2 | 3 | 4;
  actions?: React.ReactNode;
}) {
  const grid = { 2: "sm:grid-cols-2", 3: "sm:grid-cols-2 lg:grid-cols-3", 4: "sm:grid-cols-2 lg:grid-cols-4" }[columns];
  return (
    <section className={cn("rounded-lg border bg-card", className)} aria-label={title}>
      <header className="flex flex-wrap items-start justify-between gap-x-3 gap-y-2 border-b px-4 py-2.5">
        {/* 幅が足りないときは、説明を細くせずに操作ボタンを下の行へ回す */}
        <div className="min-w-0 flex-[1_1_16rem]">
          <h2 className="text-sm font-semibold">{title}</h2>
          {description && <p className="mt-0.5 text-xs text-muted-foreground">{description}</p>}
        </div>
        {actions}
      </header>
      <div className={cn("grid grid-cols-1 gap-x-4 gap-y-4 p-4", grid)}>{children}</div>
    </section>
  );
}

/** 入力途中で画面を閉じようとしたら、ブラウザの確認を出す */
export function useUnsavedChangesWarning(dirty: boolean) {
  useEffect(() => {
    if (!dirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);
}

/**
 * フォームの下に固定する「キャンセル・保存」。
 * 入力途中でキャンセルしたときは、破棄してよいか確かめる。
 */
export function FormActions({
  dirty,
  submitting,
  cancelHref,
  onCancel,
  submitLabel = "保存する",
  submitVariant = "default",
  extra,
}: {
  dirty: boolean;
  submitting?: boolean;
  cancelHref?: string;
  onCancel?: () => void;
  submitLabel?: string;
  /** 別の操作ボタン（extra）を主ボタンにするときは "outline" */
  submitVariant?: "default" | "outline";
  extra?: React.ReactNode;
}) {
  const router = useRouter();
  const confirm = useConfirm();
  const cancel = async () => {
    if (dirty) {
      const ok = await confirm({
        title: "入力内容を破棄しますか？",
        description: "保存していない入力内容は失われます。",
        confirmLabel: "破棄する",
        cancelLabel: "入力を続ける",
        destructive: true,
      });
      if (!ok) return;
    }
    if (onCancel) onCancel();
    else if (cancelHref) router.push(cancelHref);
    else router.back();
  };
  return (
    // 画面の左右の余白（main の px-3／md:px-6）と同じだけ外へ広げ、帯を画面の端までにする
    <div className="no-print sticky bottom-0 z-10 -mx-3 mt-4 flex flex-wrap items-center justify-between gap-2 border-t bg-background/95 px-3 py-3 backdrop-blur md:-mx-6 md:px-6">
      <div className="text-xs text-muted-foreground">{dirty ? "未保存の変更があります" : ""}</div>
      {/* ボタンが入りきらない幅（スマートフォン）では折り返す */}
      <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
        {/* 入力欄で Enter を押したときは、DOM の先頭の送信ボタンが押される。
            別の操作ボタン（extra：「発注する」など）が押されないよう、通常の保存をする見えないボタンを先頭に置く */}
        <button type="submit" hidden aria-hidden tabIndex={-1} />
        {/* 主ボタンはいちばん右に置く（extra が主ボタンのときは extra を右端へ） */}
        {submitVariant === "default" && extra}
        <Button type="button" variant="outline" onClick={cancel} disabled={submitting}>
          キャンセル
        </Button>
        <Button type="submit" variant={submitVariant} disabled={submitting}>
          {submitting && <Loader2 className="size-4 animate-spin" aria-hidden />}
          {submitLabel}
        </Button>
        {submitVariant === "outline" && extra}
      </div>
    </div>
  );
}

/**
 * 業務処理の結果をフォームに反映する。
 * 失敗したときは、原因の項目が分かればその欄の下に、分からなければ通知でメッセージを出す。
 * 成功したら true を返す。
 */
export function applyRunResult<T extends FieldValues, R>(form: { setError: UseFormSetError<T> }, result: RunResult<R>): result is { ok: true; value: R } {
  if (result.ok) return true;
  if (result.field) {
    form.setError(result.field as Path<T>, { type: "server", message: result.error }, { shouldFocus: true });
  }
  toast.error(result.error);
  return false;
}

/** 入力チェックで止まったとき（どの欄に誤りがあるかを知らせる） */
export function notifyInvalid(errorCount: number) {
  toast.error(errorCount > 1 ? `入力内容に誤りが ${errorCount}件 あります。赤く表示された項目を確認してください` : "入力内容に誤りがあります。赤く表示された項目を確認してください");
}

/** RHF のエラーの数（入れ子・配列の中も数える） */
export function countErrors(errors: unknown): number {
  if (!errors || typeof errors !== "object") return 0;
  if ("message" in errors && typeof (errors as { message?: unknown }).message === "string" && "type" in errors) return 1;
  return Object.values(errors as Record<string, unknown>).reduce<number>((n, v) => n + countErrors(v), 0);
}
