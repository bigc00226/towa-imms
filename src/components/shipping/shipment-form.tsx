"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Truck } from "lucide-react";
import { useFieldArray, useWatch } from "react-hook-form";
import { toast } from "sonner";
import { Callout } from "@/components/common/callout";
import type { ComboboxOption } from "@/components/forms/combobox";
import { ComboboxField, DateField, NumberField, SelectField, TextField, TextareaField } from "@/components/forms/form-fields";
import { applyRunResult, FormActions, FormSection } from "@/components/forms/form-layout";
import { useDocumentForm } from "@/components/forms/use-document-form";
import { locationOptions } from "@/components/masters/options";
import { num } from "@/components/sales/sales-parts";
import { Button } from "@/components/ui/button";
import { lineAmount, roundQty } from "@/lib/calculations/money";
import { formatDate, formatQty, formatYen } from "@/lib/formatting";
import { cn } from "@/lib/utils";
import { shipmentSchema, type ShipmentFormValues } from "@/lib/validation/shipping";
import { shippableLines, shippableOrders } from "@/selectors/shipping-views";
import { createShipment, updateShipment } from "@/services/shipping";
import { useDbStore, useRun, useToday } from "@/stores/db-store";
import type { ID } from "@/types/common";
import type { Database } from "@/types/database";
import type { SalesOrder, Shipment } from "@/types/transactions";

const CARRIERS = ["自社便", "路線便", "チャーター便", "宅配便", "客先引取"];

/** 受注を選んだときの明細（出荷できる残りを数量の初期値にする） */
function linesFor(db: Database, order: SalesOrder | undefined, excludeShipmentId?: ID): ShipmentFormValues["lines"] {
  if (!order) return [];
  return shippableLines(db, order, excludeShipmentId).map((l) => ({ salesOrderLineId: l.line.id, quantity: l.remaining }));
}

/** 出荷元の初期値：明細の製品の標準の保管場所（分かれていれば出荷場） */
function defaultLocation(db: Database, order: SalesOrder | undefined): ID {
  if (!order) return "";
  const homes = new Set(order.lines.map((l) => db.products.find((p) => p.id === l.productId)?.locationId).filter(Boolean));
  const active = (id: ID | undefined) => (id && db.locations.some((l) => l.id === id && l.active && l.kind === "product") ? id : "");
  if (homes.size === 1) return active([...homes][0]);
  const shipping = db.locations.find((l) => l.kind === "product" && l.active && l.name.includes("出荷"));
  return shipping?.id ?? active([...homes][0]);
}

export function ShipmentForm({ shipment, presetOrderId }: { shipment?: Shipment; presetOrderId?: string | null }) {
  const run = useRun();
  const router = useRouter();
  const today = useToday();
  const db = useDbStore((s) => s.db);
  const editing = Boolean(shipment);

  const [defaults] = useState<ShipmentFormValues>(() => {
    const current = useDbStore.getState().db;
    if (shipment) {
      const order = current.salesOrders.find((o) => o.id === shipment.salesOrderId);
      return {
        salesOrderId: shipment.salesOrderId,
        plannedDate: shipment.plannedDate,
        deliveryPlace: shipment.deliveryPlace,
        carrier: shipment.carrier,
        locationId: shipment.locationId,
        lines: (order?.lines ?? []).map((l) => ({ salesOrderLineId: l.id, quantity: shipment.lines.find((x) => x.salesOrderLineId === l.id)?.quantity ?? 0 })),
        note: shipment.note,
      };
    }
    const order = presetOrderId ? shippableOrders(current).find((o) => o.id === presetOrderId) : undefined;
    return {
      salesOrderId: order?.id ?? "",
      plannedDate: today,
      deliveryPlace: order?.deliveryPlace ?? "",
      carrier: "",
      locationId: defaultLocation(current, order),
      lines: linesFor(current, order),
      note: "",
    };
  });
  const { form, dirty, submitting, handle } = useDocumentForm({ schema: shipmentSchema, defaultValues: defaults });
  const { fields, replace } = useFieldArray({ control: form.control, name: "lines" });
  const orderId = useWatch({ control: form.control, name: "salesOrderId" });
  const locationId = useWatch({ control: form.control, name: "locationId" });
  const quantities = useWatch({ control: form.control, name: "lines" });
  const order = db.salesOrders.find((o) => o.id === orderId);
  const customer = order ? db.customers.find((c) => c.id === order.customerId) : undefined;
  const lines = useMemo(() => (order ? shippableLines(db, order, shipment?.id) : []), [db, order, shipment?.id]);
  const lineById = new Map(lines.map((l) => [l.line.id, l]));

  const orderOptions = useMemo((): ComboboxOption[] => {
    const customers = new Map(db.customers.map((c) => [c.id, c.shortName || c.name]));
    return shippableOrders(db, shipment?.salesOrderId)
      .slice()
      .sort((a, b) => b.orderDate.localeCompare(a.orderDate))
      .map((o) => ({ value: o.id, label: `${o.number} ${customers.get(o.customerId) ?? ""}`, description: o.lines.map((l) => l.itemName).join("・"), group: customers.get(o.customerId) }));
  }, [db, shipment?.salesOrderId]);
  const locations = useMemo(() => locationOptions(db, "product", shipment?.locationId), [db, shipment?.locationId]);

  const amount = (quantities ?? []).reduce((s, q) => s + lineAmount(num(q?.quantity), lineById.get(q?.salesOrderLineId ?? "")?.line.unitPrice ?? 0), 0);
  const total = roundQty((quantities ?? []).reduce((s, q) => s + num(q?.quantity), 0));
  const shortAtLocation = locationId ? (quantities ?? []).filter((q) => num(q?.quantity) > 0 && (lineById.get(q?.salesOrderLineId ?? "")?.stockAt(locationId) ?? 0) < num(q?.quantity)) : [];

  const submit = handle((values, intent) => {
    if (shipment) {
      const result = run(updateShipment, { ...values, id: shipment.id });
      if (!applyRunResult(form, result)) return false;
      toast.success(`出荷 ${shipment.number} を変更しました`);
      router.push(`/shipments/${shipment.id}`);
      return true;
    }
    const result = run(createShipment, values);
    if (!applyRunResult(form, result)) return false;
    const number = useDbStore.getState().db.shipments.find((s) => s.id === result.value)?.number ?? "";
    toast.success(`出荷予定 ${number} を登録しました`);
    router.push(intent === "ship" ? `/shipments/${result.value}?ship=1` : `/shipments/${result.value}`);
    return true;
  });

  return (
    <form onSubmit={submit} noValidate className="space-y-4">
      <FormSection title="出荷の内容">
        <ComboboxField
          control={form.control}
          name="salesOrderId"
          label="受注"
          required
          options={orderOptions}
          placeholder="受注番号・顧客名で探す"
          disabled={editing}
          className="lg:col-span-2"
          description={editing ? "出荷の受注は変更できません" : "出荷予定にしていない残りがある受注だけ選べます"}
          onValueChange={(value) => {
            const current = useDbStore.getState().db;
            const next = current.salesOrders.find((o) => o.id === value);
            replace(linesFor(current, next));
            form.setValue("deliveryPlace", next?.deliveryPlace ?? "", { shouldDirty: true });
            form.setValue("locationId", defaultLocation(current, next), { shouldDirty: true });
          }}
        />
        <DateField control={form.control} name="plannedDate" label="出荷予定日" required min={order?.orderDate} />
        <SelectField control={form.control} name="locationId" label="出荷元" required options={locations} description="この保管場所の在庫から出庫します" />
        <TextField control={form.control} name="deliveryPlace" label="納品先" maxLength={100} placeholder={customer ? `空欄なら受注の受渡場所（${order?.deliveryPlace || "なし"}）` : "例：本社工場 受入口"} />
        <div>
          <TextField control={form.control} name="carrier" label="運送会社" maxLength={50} placeholder="例：路線便" />
          <div className="mt-1.5 flex flex-wrap gap-1" aria-label="運送会社の候補">
            {CARRIERS.map((c) => (
              <button key={c} type="button" onClick={() => form.setValue("carrier", c, { shouldDirty: true })} className="rounded-full border bg-card px-2 py-0.5 text-[11px] text-muted-foreground hover:border-primary/40 hover:text-foreground">
                {c}
              </button>
            ))}
          </div>
        </div>
        <TextareaField control={form.control} name="note" label="備考" rows={2} className="lg:col-span-3" description="納品書の備考欄に載ります" />
      </FormSection>

      <section className="rounded-lg border bg-card" aria-label="出荷する明細">
        <header className="flex flex-wrap items-center justify-between gap-2 border-b px-4 py-2.5">
          <div>
            <h2 className="text-sm font-semibold">出荷する明細</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">出荷しない明細は 0 にします。受注残（受注数 − 出荷済 − ほかの出荷予定）まで出荷できます。</p>
          </div>
          {order && (
            <div className="flex gap-2">
              <Button type="button" size="xs" variant="outline" onClick={() => replace(lines.map((l) => ({ salesOrderLineId: l.line.id, quantity: l.remaining })))}>
                残りをすべて入れる
              </Button>
              <Button type="button" size="xs" variant="outline" onClick={() => replace(lines.map((l) => ({ salesOrderLineId: l.line.id, quantity: Math.min(l.remaining, l.allocated) })))}>
                引当済みの数にする
              </Button>
            </div>
          )}
        </header>
        {!order ? (
          <p className="px-4 py-8 text-center text-sm text-muted-foreground">受注を選ぶと、明細と出荷できる数が出ます。</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[920px] text-sm">
              <thead className="bg-muted/60 text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">品名</th>
                  <th className="px-3 py-2 text-left font-medium">納期</th>
                  <th className="px-3 py-2 text-right font-medium">受注数</th>
                  <th className="px-3 py-2 text-right font-medium">出荷済</th>
                  <th className="px-3 py-2 text-right font-medium">ほかの出荷予定</th>
                  <th className="px-3 py-2 text-right font-medium">引当済</th>
                  <th className="px-3 py-2 text-right font-medium">出荷元の在庫</th>
                  <th className="w-40 px-3 py-2 text-right font-medium">出荷数量</th>
                  <th className="px-3 py-2 text-right font-medium">金額</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {fields.map((field, i) => {
                  const l = lineById.get(field.salesOrderLineId);
                  if (!l) return null;
                  const qty = num(quantities?.[i]?.quantity);
                  const atLocation = locationId ? l.stockAt(locationId) : 0;
                  return (
                    <tr key={field.id} className={cn(l.remaining <= 0 && qty === 0 && "text-muted-foreground")}>
                      <td className="px-3 py-1.5">
                        <p className="line-clamp-1">{l.line.itemName}</p>
                        <p className="num text-xs text-muted-foreground">単価 {formatYen(l.line.unitPrice)}</p>
                      </td>
                      <td className={cn("num px-3 py-1.5", l.line.confirmedDate < today && l.remaining > 0 && "font-medium text-red-700")}>{formatDate(l.line.confirmedDate)}</td>
                      <td className="num px-3 py-1.5 text-right">{formatQty(l.line.quantity, l.unit)}</td>
                      <td className="num px-3 py-1.5 text-right">{formatQty(l.shipped, l.unit)}</td>
                      <td className="num px-3 py-1.5 text-right">{formatQty(l.planned, l.unit)}</td>
                      <td className="num px-3 py-1.5 text-right">{formatQty(l.allocated, l.unit)}</td>
                      <td className={cn("num px-3 py-1.5 text-right", qty > atLocation && "font-medium text-red-700")}>{locationId ? formatQty(atLocation, l.unit) : "—"}</td>
                      <td className="px-3 py-1.5">
                        <NumberField
                          control={form.control}
                          name={`lines.${i}.quantity`}
                          label={`${l.line.itemName}の出荷数量`}
                          hideLabel
                          suffix={l.unit}
                          maxDecimals={l.allowDecimal ? 3 : 0}
                          description={<span className="block text-right">残り {formatQty(l.remaining, l.unit)}</span>}
                        />
                      </td>
                      <td className="num px-3 py-1.5 text-right">{formatYen(lineAmount(qty, l.line.unitPrice))}</td>
                    </tr>
                  );
                })}
              </tbody>
              <tfoot className="border-t bg-muted/30 text-sm">
                <tr>
                  <td colSpan={7} className="px-3 py-2 text-right text-xs text-muted-foreground">
                    合計
                  </td>
                  <td className="num px-3 py-2 text-right font-medium">{total.toLocaleString("ja-JP")}</td>
                  <td className="num px-3 py-2 text-right font-semibold">{formatYen(amount)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </section>

      {shortAtLocation.length > 0 && (
        <Callout tone="warning" title="出荷元の在庫が出荷数量より少ない明細があります">
          出荷予定は登録できますが、出荷するまでに在庫移動で出荷元へ製品をそろえるか、出荷元を変更してください。
        </Callout>
      )}

      <FormActions
        dirty={dirty}
        submitting={submitting}
        cancelHref={shipment ? `/shipments/${shipment.id}` : "/shipments"}
        submitLabel={editing ? "変更を保存する" : "出荷予定を登録"}
        submitVariant={editing ? "default" : "outline"}
        extra={
          editing ? undefined : (
            <Button type="submit" data-intent="ship" disabled={submitting}>
              <Truck className="size-4" />
              登録して出荷へ進む
            </Button>
          )
        }
      />
    </form>
  );
}
