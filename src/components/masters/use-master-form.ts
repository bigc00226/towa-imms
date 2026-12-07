"use client";

import { useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm, type DefaultValues, type FieldValues, type Resolver } from "react-hook-form";
import { toast } from "sonner";
import type { z } from "zod";
import { applyRunResult, countErrors, notifyInvalid, useUnsavedChangesWarning } from "@/components/forms/form-layout";
import type { Service } from "@/services/core";
import { MASTER_SERVICES } from "@/services/masters";
import { useRun } from "@/stores/db-store";
import type { ID } from "@/types/common";
import type { MasterCollection } from "@/types/database";
import { MASTER_META } from "./master-config";

/**
 * マスタの入力フォーム（新規登録・編集）の共通処理。
 * 画面の入力チェック → 業務処理（同じ定義で再チェック、重複・参照先の確認）→ 結果の通知 の順に行う。
 * 業務処理で止まったときは、原因の項目の下にメッセージを出す。
 */
export function useMasterForm<S extends z.ZodType<FieldValues, FieldValues>>({
  collection,
  schema,
  defaultValues,
  id,
  nameOf,
  onSaved,
}: {
  collection: MasterCollection;
  schema: S;
  defaultValues: z.input<S>;
  /** 編集するマスタの ID（新規登録では省略） */
  id?: ID;
  nameOf: (values: z.output<S>) => string;
  onSaved: (id: ID) => void;
}) {
  const run = useRun();
  const meta = MASTER_META[collection];
  const [saved, setSaved] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const form = useForm<z.input<S>, unknown, z.output<S>>({
    resolver: zodResolver(schema as never) as unknown as Resolver<z.input<S>, unknown, z.output<S>>,
    defaultValues: defaultValues as DefaultValues<z.input<S>>,
    mode: "onTouched",
  });
  useUnsavedChangesWarning(form.formState.isDirty && !saved);

  const service = MASTER_SERVICES[collection] as unknown as {
    create: Service<unknown, ID>;
    update: Service<{ id: ID; data: unknown }, number>;
  };

  const submit = form.handleSubmit(
    (values) => {
      setSubmitting(true);
      try {
        const name = nameOf(values);
        if (id) {
          const result = run(service.update, { id, data: values });
          if (!applyRunResult(form, result)) return;
          setSaved(true);
          if (result.value === 0) toast.info("変更された項目はありません");
          else toast.success(`${meta.noun}「${name}」を更新しました`);
          onSaved(id);
        } else {
          const result = run(service.create, values);
          if (!applyRunResult(form, result)) return;
          setSaved(true);
          toast.success(`${meta.noun}「${name}」を登録しました`);
          onSaved(result.value);
        }
      } finally {
        setSubmitting(false);
      }
    },
    (errors) => notifyInvalid(countErrors(errors)),
  );

  return { form, submit, submitting, dirty: form.formState.isDirty && !saved };
}
