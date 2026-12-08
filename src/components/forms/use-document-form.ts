"use client";

import { useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm, type DefaultValues, type FieldValues, type Resolver } from "react-hook-form";
import type { z } from "zod";
import { countErrors, notifyInvalid, useUnsavedChangesWarning } from "./form-layout";

/**
 * 伝票（見積・受注・発注・入荷など）の入力フォームの共通処理。
 * 画面の入力チェック（業務処理と同じ Zod の定義）を通ったら onValid で業務処理を実行する。
 * 入力途中でタブを閉じようとしたら、ブラウザの確認を出す。
 */
export function useDocumentForm<S extends z.ZodType<FieldValues, FieldValues>>({
  schema,
  defaultValues,
  warnUnsaved = true,
}: {
  schema: S;
  defaultValues: z.input<S>;
  /** ダイアログなど、タブを閉じる確認が要らないときは false */
  warnUnsaved?: boolean;
}) {
  const [saved, setSaved] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const form = useForm<z.input<S>, unknown, z.output<S>>({
    resolver: zodResolver(schema as never) as unknown as Resolver<z.input<S>, unknown, z.output<S>>,
    defaultValues: defaultValues as DefaultValues<z.input<S>>,
    mode: "onTouched",
  });
  const dirty = form.formState.isDirty && !saved;
  useUnsavedChangesWarning(warnUnsaved && dirty);

  /**
   * 送信の処理を作る。onValid が true を返したら保存済み（未保存の確認を出さない）にする。
   * 送信ボタンが複数あるときは、押したボタンの data-intent を intent で受け取れる（Enter キーでの送信は intent なし）。
   */
  const handle = (onValid: (values: z.output<S>, intent: string | undefined) => boolean | Promise<boolean>) =>
    form.handleSubmit(
      async (values, event) => {
        const submitter = (event?.nativeEvent as SubmitEvent | undefined)?.submitter;
        const intent = submitter instanceof HTMLButtonElement ? submitter.dataset.intent : undefined;
        setSubmitting(true);
        try {
          if (await onValid(values, intent)) setSaved(true);
        } finally {
          setSubmitting(false);
        }
      },
      (errors) => notifyInvalid(countErrors(errors)),
    );

  return { form, dirty, submitting, handle };
}
