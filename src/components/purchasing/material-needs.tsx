"use client";

import Link from "next/link";
import { ShoppingCart } from "lucide-react";
import { EmptyState } from "@/components/common/empty-state";
import { nameById } from "@/components/masters/options";
import { Button } from "@/components/ui/button";
import { roundQty } from "@/lib/calculations/money";
import { formatQty } from "@/lib/formatting";
import { cn } from "@/lib/utils";
import { materialStockRows } from "@/selectors/masters";
import { useDb } from "@/stores/db-store";
import type { ID } from "@/types/common";

export interface MaterialNeed {
  materialId: ID;
  required: number;
}

/** 発注の新規登録画面を、材料と数量を入れた状態で開くリンク */
export function purchaseHref(items: readonly { materialId: ID; quantity: number }[], options: { productionOrderId?: ID; shortage?: boolean } = {}): string {
  const params = new URLSearchParams();
  if (items.length) params.set("items", items.map((i) => `${i.materialId}:${roundQty(i.quantity)}`).join(","));
  if (options.productionOrderId) params.set("production", options.productionOrderId);
  // 数量が不足分の計算から来ていることを、発注画面の案内に出す
  if (options.shortage) params.set("shortage", "1");
  const qs = params.toString();
  return qs ? `/purchasing/new?${qs}` : "/purchasing/new";
}

/**
 * 材料の所要量と、在庫・発注残で足りない分。
 * 足りない材料は主仕入先ごとにまとめ、その仕入先への発注をすぐ作れるようにする。
 */
export function MaterialNeedsTable({ needs, empty, productionOrderId }: { needs: readonly MaterialNeed[]; empty: string; productionOrderId?: ID }) {
  const stock = useDb((db) => materialStockRows(db));
  const materials = useDb((db) => db.materials);
  const units = useDb((db) => db.units);
  const suppliers = useDb((db) => db.suppliers);

  // 同じ材料はまとめる
  const merged = new Map<ID, number>();
  for (const n of needs) merged.set(n.materialId, roundQty((merged.get(n.materialId) ?? 0) + n.required));
  const rows = [...merged.entries()].map(([materialId, required]) => {
    const material = materials.find((m) => m.id === materialId);
    const s = stock.get(materialId);
    const onHand = s?.stock ?? 0;
    const onOrder = s?.onOrder ?? 0;
    const unit = units.find((u) => u.id === material?.unitId);
    let shortage = Math.max(0, roundQty(required - onHand - onOrder));
    // 小数を使わない単位は切り上げる
    if (unit && !unit.allowDecimal) shortage = Math.ceil(shortage - 1e-9);
    return { materialId, material, required, onHand, onOrder, shortage, unitName: unit?.name ?? "" };
  });

  if (rows.length === 0) return <EmptyState compact title={empty} />;

  const bySupplier = new Map<ID, typeof rows>();
  for (const r of rows) {
    if (r.shortage <= 0 || !r.material) continue;
    bySupplier.set(r.material.supplierId, [...(bySupplier.get(r.material.supplierId) ?? []), r]);
  }

  return (
    <div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[640px] text-[13px]">
          <thead className="bg-muted/60 text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-1.5 text-left font-medium">材料</th>
              <th className="px-3 py-1.5 text-left font-medium">主仕入先</th>
              <th className="px-3 py-1.5 text-right font-medium">所要量</th>
              <th className="px-3 py-1.5 text-right font-medium">在庫</th>
              <th className="px-3 py-1.5 text-right font-medium">発注残</th>
              <th className="px-3 py-1.5 text-right font-medium">不足</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {rows.map((r) => (
              <tr key={r.materialId}>
                <td className="px-3 py-2">
                  {r.material ? (
                    <Link href={`/masters/materials/${r.material.id}`} className="hover:text-primary hover:underline">
                      {r.material.name}
                    </Link>
                  ) : (
                    "—"
                  )}
                  <span className="num ml-2 text-xs text-muted-foreground">{r.material?.code}</span>
                </td>
                <td className="px-3 py-2 text-xs text-muted-foreground">{nameById(suppliers, r.material?.supplierId)}</td>
                <td className="num px-3 py-2 text-right">{formatQty(r.required, r.unitName)}</td>
                <td className="num px-3 py-2 text-right">{formatQty(r.onHand, r.unitName)}</td>
                <td className="num px-3 py-2 text-right">{r.onOrder ? formatQty(r.onOrder, r.unitName) : "—"}</td>
                <td className={cn("num px-3 py-2 text-right", r.shortage > 0 ? "font-medium text-red-700" : "text-muted-foreground")}>
                  {r.shortage > 0 ? formatQty(r.shortage, r.unitName) : "足りています"}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-col gap-2 border-t px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-xs text-muted-foreground">在庫は保管場所の合計です。他の生産指示で使う予定の分は差し引いていません。</p>
        {bySupplier.size > 0 && (
          <div className="flex flex-wrap gap-2">
            {[...bySupplier.entries()].map(([supplierId, list]) => (
              <Button key={supplierId} asChild size="sm" variant="outline">
                <Link href={purchaseHref(list.map((r) => ({ materialId: r.materialId, quantity: r.shortage })), { productionOrderId, shortage: true })}>
                  <ShoppingCart className="size-3.5" />
                  {nameById(suppliers, supplierId)}に不足分を発注
                </Link>
              </Button>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
