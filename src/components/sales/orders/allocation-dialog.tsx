"use client";

import { useState } from "react";
import { toast } from "sonner";
import { FormDialog } from "@/components/forms/form-dialog";
import { NumberField } from "@/components/forms/form-fields";
import { applyRunResult } from "@/components/forms/form-layout";
import { useDocumentForm } from "@/components/forms/use-document-form";
import { nameById } from "@/components/masters/options";
import { formatQty } from "@/lib/formatting";
import { allocationSchema, type AllocationFormValues } from "@/lib/validation/sales";
import { freeStockOf } from "@/selectors/inventory";
import { allocatableNeed, allocateStock, releaseAllocation } from "@/services/sales";
import { useDb, useRun } from "@/stores/db-store";
import type { SalesOrder, SalesOrderLine } from "@/types/transactions";

/**
 * 受注明細への在庫の引当・引当解除。
 * 引当は「出荷残のうち未引当の数」と「出荷可能な在庫（在庫 − 他の受注の引当）」の小さいほうまで。
 */
export function AllocationDialog({ order, line, mode, onClose }: { order: SalesOrder; line: SalesOrderLine; mode: "allocate" | "release"; onClose: () => void }) {
  const run = useRun();
  const product = useDb((db) => db.products.find((p) => p.id === line.productId));
  const unit = useDb((db) => nameById(db.units, product?.unitId));
  const allowDecimal = useDb((db) => db.units.find((u) => u.id === product?.unitId)?.allowDecimal ?? false);
  const need = useDb((db) => allocatableNeed(db, line));
  const free = useDb((db) => Math.max(0, freeStockOf(db, line.productId)));
  const [defaults] = useState<AllocationFormValues>(() => ({ quantity: mode === "allocate" ? Math.min(need, free) || null : line.allocatedQty }));
  const { form, dirty, submitting, handle } = useDocumentForm({ schema: allocationSchema, defaultValues: defaults, warnUnsaved: false });

  const submit = handle((values) => {
    const service = mode === "allocate" ? allocateStock : releaseAllocation;
    const result = run(service, { orderId: order.id, lineId: line.id, quantity: values.quantity });
    if (!applyRunResult(form, result)) return false;
    toast.success(mode === "allocate" ? `${line.itemName} に在庫を ${formatQty(values.quantity, unit)} 引き当てました` : `${line.itemName} の引当を ${formatQty(values.quantity, unit)} 解除しました`);
    onClose();
    return true;
  });

  const max = mode === "allocate" ? Math.min(need, free) : line.allocatedQty;

  return (
    <FormDialog
      open
      onClose={onClose}
      title={mode === "allocate" ? "在庫を引き当てる" : "引当を解除する"}
      description={
        mode === "allocate"
          ? "引き当てた在庫は、この受注の出荷のために確保され、他の受注では使えなくなります。"
          : "解除した数は出荷可能な在庫に戻り、他の受注に引き当てられるようになります。"
      }
      dirty={dirty}
      submitting={submitting}
      onSubmit={submit}
      submitLabel={mode === "allocate" ? "引き当てる" : "解除する"}
    >
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 rounded-md border bg-muted/30 p-3 text-sm sm:col-span-2">
        <div className="col-span-2">
          <dt className="text-xs text-muted-foreground">製品</dt>
          <dd>
            {line.itemName}
            <span className="num ml-2 text-xs text-muted-foreground">{product?.code}</span>
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">受注数量</dt>
          <dd className="num">{formatQty(line.quantity, unit)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">引当済み</dt>
          <dd className="num">{formatQty(line.allocatedQty, unit)}</dd>
        </div>
        {mode === "allocate" && (
          <>
            <div>
              <dt className="text-xs text-muted-foreground">出荷残のうち未引当</dt>
              <dd className="num">{formatQty(need, unit)}</dd>
            </div>
            <div>
              <dt className="text-xs text-muted-foreground">出荷可能な在庫</dt>
              <dd className="num">{formatQty(free, unit)}</dd>
            </div>
          </>
        )}
      </dl>
      <NumberField
        control={form.control}
        name="quantity"
        label={mode === "allocate" ? "引当数" : "解除数"}
        required
        suffix={unit}
        maxDecimals={allowDecimal ? 3 : 0}
        description={`${formatQty(max, unit)} まで`}
      />
    </FormDialog>
  );
}
