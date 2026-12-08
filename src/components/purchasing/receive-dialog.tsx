"use client";

import { useMemo, useState } from "react";
import { toast } from "sonner";
import { FormDialog } from "@/components/forms/form-dialog";
import { DateField, NumberField, SelectField, TextField } from "@/components/forms/form-fields";
import { applyRunResult } from "@/components/forms/form-layout";
import { useDocumentForm } from "@/components/forms/use-document-form";
import { locationOptions, nameById } from "@/components/masters/options";
import { roundQty } from "@/lib/calculations/money";
import { formatDate, formatQty } from "@/lib/formatting";
import { receiptSchema, type ReceiptFormValues } from "@/lib/validation/purchasing";
import { receivedQtyOfLine } from "@/selectors/purchasing";
import { receiveMaterial } from "@/services/purchasing";
import { useDb, useDbStore, useRun, useToday } from "@/stores/db-store";
import type { PurchaseOrder, PurchaseOrderLine } from "@/types/transactions";

/**
 * 発注明細1行分の入荷登録。数量を発注残より少なくすると分納になり、残りは発注残として残る。
 */
export function ReceiveDialog({ po, line, onClose, onDone }: { po: PurchaseOrder; line: PurchaseOrderLine; onClose: () => void; onDone?: (receiptId: string) => void }) {
  const run = useRun();
  const today = useToday();
  const material = useDb((db) => db.materials.find((m) => m.id === line.materialId));
  const supplier = useDb((db) => nameById(db.suppliers, po.supplierId));
  const unit = useDb((db) => nameById(db.units, material?.unitId));
  const allowDecimal = useDb((db) => db.units.find((u) => u.id === material?.unitId)?.allowDecimal ?? false);
  const received = useDb((db) => receivedQtyOfLine(db, line.id));
  const db = useDbStore((s) => s.db);
  const locations = useMemo(() => locationOptions(db, "material"), [db]);
  const remaining = roundQty(line.quantity - received);
  const [defaults] = useState<ReceiptFormValues>(() => ({
    purchaseOrderId: po.id,
    lineId: line.id,
    date: today < po.orderDate ? po.orderDate : today,
    quantity: remaining > 0 ? remaining : null,
    locationId: useDbStore.getState().db.locations.some((l) => l.id === po.deliveryLocationId && l.active) ? po.deliveryLocationId : (material?.locationId ?? ""),
    note: "",
  }));
  const { form, dirty, submitting, handle } = useDocumentForm({ schema: receiptSchema, defaultValues: defaults, warnUnsaved: false });

  const submit = handle((values) => {
    const result = run(receiveMaterial, values);
    if (!applyRunResult(form, result)) return false;
    const number = useDbStore.getState().db.receipts.find((r) => r.id === result.value)?.number ?? "";
    const left = roundQty(remaining - values.quantity);
    toast.success(left > 0 ? `${material?.name} を ${formatQty(values.quantity, unit)} 入荷しました（${number}・分納、残り ${formatQty(left, unit)}）` : `${material?.name} を ${formatQty(values.quantity, unit)} 入荷しました（${number}・完納）`);
    onDone?.(result.value);
    onClose();
    return true;
  });

  return (
    <FormDialog
      open
      onClose={onClose}
      title="入荷を登録する"
      description="入荷した数量を登録すると、材料の在庫に加わります。発注残より少なければ分納として記録し、残りは引き続き入荷待ちになります。"
      dirty={dirty}
      submitting={submitting}
      onSubmit={submit}
      submitLabel="入荷を登録する"
    >
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-md border bg-muted/30 p-3 text-sm sm:col-span-2 sm:grid-cols-4">
        <div className="col-span-2">
          <dt className="text-xs text-muted-foreground">材料</dt>
          <dd>
            {material?.name}
            <span className="num ml-2 text-xs text-muted-foreground">{material?.code}</span>
          </dd>
        </div>
        <div className="col-span-2">
          <dt className="text-xs text-muted-foreground">発注</dt>
          <dd>
            <span className="num">{po.number}</span>
            <span className="ml-2 text-xs text-muted-foreground">{supplier}</span>
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">発注数量</dt>
          <dd className="num">{formatQty(line.quantity, unit)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">入荷済</dt>
          <dd className="num">{formatQty(received, unit)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">発注残</dt>
          <dd className="num font-medium">{formatQty(remaining, unit)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">納入予定日</dt>
          <dd className={line.dueDate < today ? "num font-medium text-red-700" : "num"}>
            {formatDate(line.dueDate)}
            {line.dueDate < today && <span className="ml-1 text-[11px]">遅れ</span>}
          </dd>
        </div>
      </dl>
      <DateField control={form.control} name="date" label="入荷日" required min={po.orderDate} max={today} />
      <NumberField
        control={form.control}
        name="quantity"
        label="入荷数量"
        required
        suffix={unit}
        maxDecimals={allowDecimal ? 3 : 0}
        description={`${formatQty(remaining, unit)} まで。少なければ分納になります`}
      />
      <SelectField control={form.control} name="locationId" label="入荷場所" required options={locations} placeholder="選んでください" />
      <TextField control={form.control} name="note" label="備考" maxLength={200} placeholder="例：納品書番号 D-12345" />
    </FormDialog>
  );
}
