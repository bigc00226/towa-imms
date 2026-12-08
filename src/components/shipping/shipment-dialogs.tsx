"use client";

import { useState } from "react";
import { useWatch } from "react-hook-form";
import { toast } from "sonner";
import { Callout } from "@/components/common/callout";
import { FormDialog } from "@/components/forms/form-dialog";
import { DateField } from "@/components/forms/form-fields";
import { applyRunResult } from "@/components/forms/form-layout";
import { useDocumentForm } from "@/components/forms/use-document-form";
import { Button } from "@/components/ui/button";
import { lineAmount } from "@/lib/calculations/money";
import { formatDate, formatQty, formatYen } from "@/lib/formatting";
import { confirmSaleSchema, shipSchema, type ConfirmSaleFormValues, type ShipFormValues } from "@/lib/validation/shipping";
import { stockOf } from "@/selectors/inventory";
import { confirmSale, shipmentBlockers, shipShipment } from "@/services/shipping";
import { useDbStore, useRun, useToday } from "@/stores/db-store";
import type { Shipment } from "@/types/transactions";

/** 出荷の登録（在庫から出庫し、受注の引当を消し込む） */
export function ShipDialog({ shipment, onClose, onDone }: { shipment: Shipment; onClose: () => void; onDone?: () => void }) {
  const run = useRun();
  const today = useToday();
  const db = useDbStore((s) => s.db);
  const order = db.salesOrders.find((o) => o.id === shipment.salesOrderId);
  const location = db.locations.find((l) => l.id === shipment.locationId);
  const blockers = shipmentBlockers(db, shipment);
  const minDate = order?.orderDate;
  const [defaults] = useState<ShipFormValues>(() => ({ id: shipment.id, shipDate: today, deliveryDate: shipment.plannedDate > today ? shipment.plannedDate : today }));
  const { form, dirty, submitting, handle } = useDocumentForm({ schema: shipSchema, defaultValues: defaults, warnUnsaved: false });
  const shipDate = useWatch({ control: form.control, name: "shipDate" });

  const submit = handle((values) => {
    const result = run(shipShipment, values);
    if (!applyRunResult(form, result)) return false;
    toast.success(`出荷 ${shipment.number} を出荷しました（${location?.name ?? ""}から ${shipment.lines.length}品目を出庫）`);
    onDone?.();
    onClose();
    return true;
  });

  return (
    <FormDialog
      open
      onClose={onClose}
      title="出荷する"
      description={`${shipment.number} の製品を${location?.name ?? "出荷元"}から出庫し、受注の引当を消し込みます。出荷した後に売上を確定します。`}
      dirty={dirty}
      submitting={submitting}
      onSubmit={submit}
      submitLabel="出荷する"
      size="wide"
    >
      <div className="overflow-x-auto rounded-md border sm:col-span-2">
        <table className="w-full text-sm">
          <thead className="bg-muted/60 text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-1.5 text-left font-medium">品名</th>
              <th className="px-3 py-1.5 text-right font-medium">出荷数</th>
              <th className="px-3 py-1.5 text-right font-medium">引当済</th>
              <th className="px-3 py-1.5 text-right font-medium">出荷元の在庫</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {shipment.lines.map((sl) => {
              const line = order?.lines.find((l) => l.id === sl.salesOrderLineId);
              const product = db.products.find((p) => p.id === sl.productId);
              const unit = db.units.find((u) => u.id === product?.unitId)?.name ?? "";
              const atLocation = stockOf(db, "product", sl.productId, shipment.locationId);
              return (
                <tr key={sl.id}>
                  <td className="px-3 py-1.5">
                    <p className="line-clamp-1">{line?.itemName ?? product?.name}</p>
                    <p className="num text-xs text-muted-foreground">{product?.code}</p>
                  </td>
                  <td className="num px-3 py-1.5 text-right font-medium">{formatQty(sl.quantity, unit)}</td>
                  <td className="num px-3 py-1.5 text-right">{formatQty(Math.min(line?.allocatedQty ?? 0, sl.quantity), unit)}</td>
                  <td className={atLocation < sl.quantity ? "num px-3 py-1.5 text-right font-medium text-red-700" : "num px-3 py-1.5 text-right"}>{formatQty(atLocation, unit)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {blockers.length > 0 && (
        <Callout tone="danger" title="このままでは出荷できません" className="sm:col-span-2">
          <ul className="list-disc pl-4">
            {blockers.map((b) => (
              <li key={b}>{b}</li>
            ))}
          </ul>
        </Callout>
      )}
      <DateField control={form.control} name="shipDate" label="出荷日" required min={minDate} max={today} />
      <DateField control={form.control} name="deliveryDate" label="納品日" required min={shipDate || undefined} description="客先に届く日（納品書に載せます）" />
    </FormDialog>
  );
}

/** 売上の確定（出荷1件につき1回） */
export function ConfirmSaleDialog({ shipment, onClose, onDone }: { shipment: Shipment; onClose: () => void; onDone?: (saleId: string) => void }) {
  const run = useRun();
  const today = useToday();
  const db = useDbStore((s) => s.db);
  const order = db.salesOrders.find((o) => o.id === shipment.salesOrderId);
  const customer = db.customers.find((c) => c.id === shipment.customerId);
  const amount = shipment.lines.reduce((s, sl) => {
    const line = order?.lines.find((l) => l.id === sl.salesOrderLineId);
    return s + lineAmount(sl.quantity, line?.unitPrice ?? 0);
  }, 0);
  const shipDate = shipment.shipDate ?? today;
  const deliveryDate = shipment.deliveryDate ?? shipDate;
  const [defaults] = useState<ConfirmSaleFormValues>(() => ({ shipmentId: shipment.id, salesDate: shipDate }));
  const { form, dirty, submitting, handle } = useDocumentForm({ schema: confirmSaleSchema, defaultValues: defaults, warnUnsaved: false });

  const submit = handle((values) => {
    const result = run(confirmSale, values);
    if (!applyRunResult(form, result)) return false;
    const sale = useDbStore.getState().db.sales.find((s) => s.id === result.value);
    toast.success(`売上 ${sale?.number ?? ""} を確定しました（税抜 ${formatYen(sale?.subtotal ?? 0)}）`);
    onDone?.(result.value);
    onClose();
    return true;
  });

  return (
    <FormDialog
      open
      onClose={onClose}
      title="売上を確定する"
      description={`${shipment.number}（${customer?.shortName || customer?.name || ""}・税抜 ${formatYen(amount)}）の売上を確定します。確定した売上は、締日に請求書へまとめます。`}
      dirty={dirty}
      submitting={submitting}
      onSubmit={submit}
      submitLabel="売上を確定する"
    >
      <DateField control={form.control} name="salesDate" label="売上日" required min={shipDate} max={today} description={`出荷日 ${formatDate(shipDate)}・納品日 ${formatDate(deliveryDate)}`} />
      <div className="flex flex-col justify-end gap-1.5">
        <p className="text-xs text-muted-foreground">売上日の基準</p>
        <div className="flex gap-2">
          <Button type="button" size="sm" variant="outline" onClick={() => form.setValue("salesDate", shipDate, { shouldDirty: true, shouldValidate: true })}>
            出荷日にする
          </Button>
          <Button type="button" size="sm" variant="outline" disabled={deliveryDate > today} onClick={() => form.setValue("salesDate", deliveryDate, { shouldDirty: true, shouldValidate: true })}>
            納品日にする
          </Button>
        </div>
      </div>
    </FormDialog>
  );
}
