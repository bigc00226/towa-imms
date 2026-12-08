"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Callout } from "@/components/common/callout";
import { FormDialog } from "@/components/forms/form-dialog";
import { ComboboxField, DateField, DateTimeField, NumberField, SelectField, TextField } from "@/components/forms/form-fields";
import { applyRunResult } from "@/components/forms/form-layout";
import { useDocumentForm } from "@/components/forms/use-document-form";
import { employeeOptions, locationOptions, nameById } from "@/components/masters/options";
import { purchaseHref } from "@/components/purchasing/material-needs";
import { Button } from "@/components/ui/button";
import { formatDateTime, formatNumber, formatQty } from "@/lib/formatting";
import {
  finishedGoodsSchema,
  materialIssueSchema,
  stepAssignmentSchema,
  type FinishedGoodsFormValues,
  type MaterialIssueFormValues,
  type StepAssignmentFormValues,
} from "@/lib/validation/production";
import { completedQtyOf, receivableQtyOf, stepActualsOf } from "@/selectors/production";
import { issueMaterials, materialRequirements, receiveFinishedGoods, updateStepAssignment } from "@/services/production";
import { useDb, useDbStore, useRun, useToday } from "@/stores/db-store";
import type { ProcessStep, ProductionOrder } from "@/types/transactions";

/** 材料出庫：製品1個あたりの使用量 × 生産数量を、材料の保管場所から払い出す */
export function MaterialIssueDialog({ order, onClose }: { order: ProductionOrder; onClose: () => void }) {
  const run = useRun();
  const today = useToday();
  const db = useDbStore((s) => s.db);
  const reqs = useMemo(() => materialRequirements(db, order.productId, order.quantity), [db, order.productId, order.quantity]);
  const short = reqs.filter((r) => r.shortage > 0);
  const [defaults] = useState<MaterialIssueFormValues>(() => ({ productionOrderId: order.id, date: today }));
  const { form, dirty, submitting, handle } = useDocumentForm({ schema: materialIssueSchema, defaultValues: defaults, warnUnsaved: false });

  const submit = handle((values) => {
    const result = run(issueMaterials, values);
    if (!applyRunResult(form, result)) return false;
    toast.success(`${order.number} の材料 ${reqs.length}品目を出庫しました`);
    onClose();
    return true;
  });

  return (
    <FormDialog
      open
      onClose={onClose}
      title="材料を出庫する"
      description={`${order.number} の生産数量 ${formatNumber(order.quantity)} 個分の材料を、各材料の保管場所から出庫します。出庫すると最初の工程の作業実績を登録できるようになります。`}
      dirty={dirty}
      submitting={submitting}
      onSubmit={submit}
      submitLabel="出庫する"
      size="wide"
    >
      <div className="overflow-x-auto sm:col-span-2">
        <table className="w-full text-sm">
          <thead className="text-xs text-muted-foreground">
            <tr className="border-b">
              <th className="py-1.5 text-left font-medium">材料</th>
              <th className="py-1.5 text-left font-medium">保管場所</th>
              <th className="py-1.5 text-right font-medium">出庫数</th>
              <th className="py-1.5 text-right font-medium">在庫</th>
              <th className="py-1.5 text-right font-medium">出庫後</th>
            </tr>
          </thead>
          <tbody>
            {reqs.map((r) => {
              const material = db.materials.find((m) => m.id === r.materialId);
              const unit = nameById(db.units, material?.unitId);
              return (
                <tr key={r.materialId} className="border-b last:border-b-0">
                  <td className="py-1.5">
                    {material?.name}
                    <span className="num ml-2 text-xs text-muted-foreground">{material?.code}</span>
                  </td>
                  <td className="py-1.5 text-muted-foreground">{nameById(db.locations, material?.locationId)}</td>
                  <td className="num py-1.5 text-right">{formatQty(r.required, unit)}</td>
                  <td className="num py-1.5 text-right">{formatQty(r.stock, unit)}</td>
                  <td className={r.shortage > 0 ? "num py-1.5 text-right font-medium text-red-700" : "num py-1.5 text-right"}>
                    {r.shortage > 0 ? `不足 ${formatQty(r.shortage, unit)}` : formatQty(r.stock - r.required, unit)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {short.length > 0 && (
        <Callout
          tone="danger"
          title={`在庫が足りない材料が ${short.length}品目 あります`}
          className="sm:col-span-2"
          action={
            <Button asChild size="sm" variant="outline">
              <Link href={purchaseHref(short.map((r) => ({ materialId: r.materialId, quantity: r.shortage })), { productionOrderId: order.id, shortage: true })}>不足分を発注する</Link>
            </Button>
          }
        >
          入荷してから出庫してください。発注残がある材料は「入荷登録」で入荷を登録すると在庫に加わります。
        </Callout>
      )}
      <DateField control={form.control} name="date" label="出庫日" required max={today} />
    </FormDialog>
  );
}

/** 完成品入庫：最終工程の良品のうち、まだ入庫していない数まで */
export function FinishedGoodsDialog({ order, onClose }: { order: ProductionOrder; onClose: () => void }) {
  const run = useRun();
  const today = useToday();
  const db = useDbStore((s) => s.db);
  const product = db.products.find((p) => p.id === order.productId);
  const unit = nameById(db.units, product?.unitId);
  const completed = useDb((d) => completedQtyOf(d, order.id));
  const receivable = receivableQtyOf(order, (id) => stepActualsOf(db, id), completed);
  const salesOrder = order.salesOrderId ? db.salesOrders.find((o) => o.id === order.salesOrderId) : undefined;
  const locations = useMemo(() => locationOptions(db, "product"), [db]);
  const [defaults] = useState<FinishedGoodsFormValues>(() => ({
    productionOrderId: order.id,
    quantity: receivable > 0 ? receivable : null,
    date: today,
    locationId: locations.some((l) => l.value === product?.locationId) ? (product?.locationId ?? "") : (locations[0]?.value ?? ""),
  }));
  const { form, dirty, submitting, handle } = useDocumentForm({ schema: finishedGoodsSchema, defaultValues: defaults, warnUnsaved: false });

  const submit = handle((values) => {
    const result = run(receiveFinishedGoods, values);
    if (!applyRunResult(form, result)) return false;
    const done = useDbStore.getState().db.productionOrders.find((p) => p.id === order.id)?.status === "completed";
    toast.success(
      `${product?.name} を ${formatQty(values.quantity, unit)} 入庫しました${result.value.allocated > 0 ? `（受注 ${salesOrder?.number} へ ${formatNumber(result.value.allocated)} 引当）` : ""}${done ? "。生産完了になりました" : ""}`,
    );
    onClose();
    return true;
  });

  return (
    <FormDialog
      open
      onClose={onClose}
      title="完成品を入庫する"
      description={
        salesOrder
          ? `入庫した製品は受注 ${salesOrder.number} の明細へ自動で引き当て、出荷できるようにします。入庫済みの数が生産数量に届くと生産完了になります。`
          : "見込生産のため、入庫した製品は在庫になります。入庫済みの数が生産数量に届くと生産完了になります。"
      }
      dirty={dirty}
      submitting={submitting}
      onSubmit={submit}
      submitLabel="入庫する"
    >
      <dl className="grid grid-cols-3 gap-x-4 gap-y-2 rounded-md border bg-muted/30 p-3 text-sm sm:col-span-2">
        <div>
          <dt className="text-xs text-muted-foreground">生産数量</dt>
          <dd className="num">{formatQty(order.quantity, unit)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">入庫済</dt>
          <dd className="num">{formatQty(completed, unit)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">入庫できる数</dt>
          <dd className="num font-medium">{formatQty(receivable, unit)}</dd>
        </div>
      </dl>
      <NumberField control={form.control} name="quantity" label="入庫数" required suffix={unit} maxDecimals={0} description={`最終工程の良品のうち未入庫の ${formatQty(receivable, unit)} まで`} />
      <DateField control={form.control} name="date" label="入庫日" required max={today} />
      <SelectField control={form.control} name="locationId" label="入庫場所" required options={locations} placeholder="選んでください" className="sm:col-span-2" />
    </FormDialog>
  );
}

/** 工程の担当者・予定日時・指示事項の変更 */
export function StepAssignmentDialog({ order, step, onClose }: { order: ProductionOrder; step: ProcessStep; onClose: () => void }) {
  const run = useRun();
  const db = useDbStore((s) => s.db);
  const processName = nameById(db.processes, step.processId);
  const assignees = useMemo(() => employeeOptions(db, step.assigneeId), [db, step.assigneeId]);
  const [defaults] = useState<StepAssignmentFormValues>(() => ({
    productionOrderId: order.id,
    stepId: step.id,
    assigneeId: step.assigneeId,
    plannedStart: step.plannedStart,
    plannedEnd: step.plannedEnd,
    note: step.note,
  }));
  const { form, dirty, submitting, handle } = useDocumentForm({ schema: stepAssignmentSchema, defaultValues: defaults, warnUnsaved: false });

  const submit = handle((values) => {
    const result = run(updateStepAssignment, values);
    if (!applyRunResult(form, result)) return false;
    toast.success(`工程 ${step.seq} ${processName} の担当・日程を変更しました`);
    onClose();
    return true;
  });

  return (
    <FormDialog
      open
      onClose={onClose}
      title={`工程 ${step.seq} ${processName} の担当・日程`}
      description={`${order.number}。予定を変えても、前後の工程の予定は自動では動きません。実績は ${step.actualStart ? formatDateTime(step.actualStart) : "未着手"}。`}
      dirty={dirty}
      submitting={submitting}
      onSubmit={submit}
      submitLabel="変更する"
    >
      <ComboboxField control={form.control} name="assigneeId" label="担当者" options={assignees} clearable placeholder="未定" className="sm:col-span-2" />
      <DateTimeField control={form.control} name="plannedStart" label="開始予定日時" required />
      <DateTimeField control={form.control} name="plannedEnd" label="完了予定日時" required />
      <TextField control={form.control} name="note" label="指示事項" maxLength={100} className="sm:col-span-2" placeholder="例：治具 J-12 を使用" />
    </FormDialog>
  );
}
