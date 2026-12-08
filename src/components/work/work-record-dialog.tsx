"use client";

import { useMemo, useState } from "react";
import { useWatch } from "react-hook-form";
import { toast } from "sonner";
import { FormDialog } from "@/components/forms/form-dialog";
import { ComboboxField, DateField, NumberField, SelectField, TextField, TimeField } from "@/components/forms/form-fields";
import { applyRunResult } from "@/components/forms/form-layout";
import { useDocumentForm } from "@/components/forms/use-document-form";
import { employeeOptions } from "@/components/masters/options";
import { num } from "@/components/sales/sales-parts";
import { formatDuration, isValidTime, workMinutes } from "@/lib/calculations/time";
import { workRecordSchema, type WorkRecordFormValues } from "@/lib/validation/production";
import { updateWorkRecord } from "@/services/work";
import { useDbStore, useRun, useToday } from "@/stores/db-store";
import type { WorkRecord } from "@/types/transactions";
import { StepContext, workOrderOptions, workStepOptions } from "./work-parts";

/** 作業実績の変更。生産指示・工程は変えられない（変えるときは削除して登録し直す） */
export function WorkRecordDialog({ record, onClose }: { record: WorkRecord; onClose: () => void }) {
  const run = useRun();
  const today = useToday();
  const db = useDbStore((s) => s.db);
  const order = db.productionOrders.find((o) => o.id === record.productionOrderId);
  const [defaults] = useState<WorkRecordFormValues>(() => ({
    date: record.date,
    employeeId: record.employeeId,
    productionOrderId: record.productionOrderId,
    stepId: record.stepId,
    startTime: record.startTime,
    endTime: record.endTime,
    breakMinutes: record.breakMinutes,
    goodQty: record.goodQty,
    defectQty: record.defectQty,
    memo: record.memo,
  }));
  const { form, dirty, submitting, handle } = useDocumentForm({ schema: workRecordSchema, defaultValues: defaults, warnUnsaved: false });
  const [start, end, rest] = useWatch({ control: form.control, name: ["startTime", "endTime", "breakMinutes"] });
  const minutes = isValidTime(start ?? "") && isValidTime(end ?? "") ? workMinutes(start, end, num(rest)) : 0;
  const orderOptions = useMemo(() => workOrderOptions(db, record.productionOrderId), [db, record.productionOrderId]);
  const stepOptions = useMemo(() => workStepOptions(db, order, record.stepId), [db, order, record.stepId]);

  const submit = handle((values) => {
    const result = run(updateWorkRecord, { ...values, id: record.id });
    if (!applyRunResult(form, result)) return false;
    toast.success(`作業実績 ${record.number} を変更しました`);
    onClose();
    return true;
  });

  return (
    <FormDialog open onClose={onClose} title={`作業実績 ${record.number} の変更`} description="生産指示・工程は変更できません。変えるときは削除して登録し直してください。" dirty={dirty} submitting={submitting} onSubmit={submit} submitLabel="変更する" size="wide">
      <ComboboxField control={form.control} name="productionOrderId" label="生産指示" options={orderOptions} disabled />
      <SelectField control={form.control} name="stepId" label="工程" options={stepOptions} disabled />
      <StepContext db={db} order={order} stepId={record.stepId} exclude={record} className="sm:col-span-2" />
      <DateField control={form.control} name="date" label="作業日" required max={today} />
      <ComboboxField control={form.control} name="employeeId" label="作業者" required options={employeeOptions(db, record.employeeId)} />
      <TimeField control={form.control} name="startTime" label="開始時刻" required />
      <TimeField control={form.control} name="endTime" label="終了時刻" required />
      <NumberField control={form.control} name="breakMinutes" label="休憩時間" required suffix="分" maxDecimals={0} description={`実作業 ${formatDuration(minutes)}（時間:分）`} />
      <div className="grid grid-cols-2 gap-3">
        <NumberField control={form.control} name="goodQty" label="良品数" required maxDecimals={0} />
        <NumberField control={form.control} name="defectQty" label="不良数" required maxDecimals={0} />
      </div>
      <TextField control={form.control} name="memo" label="作業メモ" maxLength={200} className="sm:col-span-2" placeholder="例：外径寸法 NG 2個（工具摩耗）" />
    </FormDialog>
  );
}
