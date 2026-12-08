"use client";

import Link from "next/link";
import { ArrowLeftRight, ExternalLink, Factory, History, PackageMinus, PackagePlus, ShoppingCart, SlidersHorizontal } from "lucide-react";
import { EmptyState } from "@/components/common/empty-state";
import { purchaseHref } from "@/components/purchasing/material-needs";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import type { ComboboxOption } from "@/components/forms/combobox";
import type { SelectOption } from "@/components/forms/form-fields";
import { materialOptions, productOptions } from "@/components/masters/options";
import { formatDateTime, formatNumber, formatQty } from "@/lib/formatting";
import { INVENTORY_TX_TYPE } from "@/lib/status";
import { cn } from "@/lib/utils";
import { allocatedOf, stockByLocation, stockOf } from "@/selectors/inventory";
import { useDbStore } from "@/stores/db-store";
import type { ID } from "@/types/common";
import type { Database } from "@/types/database";
import type { ItemType } from "@/types/transactions";

export const ITEM_TYPE_LABEL: Record<ItemType, string> = { material: "材料", product: "製品" };

/** 増減の数量（色と符号の両方で増減を示す） */
export function SignedQty({ value, unit, className, strike }: { value: number; unit?: string; className?: string; strike?: boolean }) {
  return (
    <span className={cn("num whitespace-nowrap", value > 0 ? "text-emerald-700" : value < 0 ? "text-red-700" : "", strike && "line-through", className)}>
      {value > 0 ? "+" : value < 0 ? "−" : ""}
      {formatQty(Math.abs(value), unit)}
    </span>
  );
}

export function itemOptions(db: Database, itemType: ItemType | "" | null | undefined, keep: readonly (ID | null | undefined)[] = []): ComboboxOption[] {
  if (itemType === "material") return materialOptions(db, keep);
  if (itemType === "product") return productOptions(db, keep);
  return [];
}

export function itemOf(db: Database, itemType: ItemType | "" | null | undefined, itemId: ID | null | undefined) {
  if (!itemId) return undefined;
  if (itemType === "material") return db.materials.find((m) => m.id === itemId);
  if (itemType === "product") return db.products.find((p) => p.id === itemId);
  return undefined;
}

export function itemUnit(db: Database, itemType: ItemType | "" | null | undefined, itemId: ID | null | undefined): { name: string; allowDecimal: boolean } {
  const item = itemOf(db, itemType, itemId);
  const unit = db.units.find((u) => u.id === item?.unitId);
  return { name: unit?.name ?? "", allowDecimal: unit?.allowDecimal ?? false };
}

/**
 * 保管場所の選択肢（品目の種類に合う場所だけ）。品目を選んでいれば、場所ごとの在庫を添える。
 * onlyWithStock なら在庫のある場所だけ（出庫・移動元）。
 */
export function stockLocationOptions(
  db: Database,
  itemType: ItemType | "" | null | undefined,
  itemId: ID | null | undefined,
  options: { onlyWithStock?: boolean; keep?: ID | null } = {},
): SelectOption[] {
  if (!itemType) return [];
  const unit = itemUnit(db, itemType, itemId).name;
  return db.locations
    .filter((l) => l.kind === itemType && (l.active || l.id === options.keep))
    .map((l) => ({ location: l, qty: itemId ? stockOf(db, itemType, itemId, l.id) : 0 }))
    .filter((x) => !options.onlyWithStock || !itemId || x.qty > 0 || x.location.id === options.keep)
    .map(({ location, qty }) => ({
      value: location.id,
      label: itemId ? `${location.name}（在庫 ${formatQty(qty, unit)}）` : location.name,
    }));
}

/** 選んだ品目の在庫（保管場所ごと・引当・直近の入出庫） */
export function ItemStockPanel({ itemType, itemId }: { itemType: ItemType | "" | null | undefined; itemId: ID | null | undefined }) {
  const db = useDbStore((s) => s.db);
  const item = itemOf(db, itemType, itemId);
  if (!itemType || !itemId || !item) {
    return <EmptyState compact title="品目を選ぶと、ここに在庫が出ます" description="保管場所ごとの在庫と、直近の入出庫を確かめてから登録できます。" />;
  }
  const unit = itemUnit(db, itemType, itemId).name;
  const total = stockOf(db, itemType, itemId);
  const byLocation = stockByLocation(db, itemType, itemId);
  const allocated = itemType === "product" ? allocatedOf(db, itemId) : 0;
  const recent = db.inventoryTransactions
    .filter((t) => t.itemType === itemType && t.itemId === itemId)
    .slice()
    .sort((a, b) => b.datetime.localeCompare(a.datetime))
    .slice(0, 5);
  const locationName = (id: ID) => db.locations.find((l) => l.id === id)?.name ?? "";
  return (
    <div className="space-y-3 p-4 text-sm">
      <div>
        <p className="font-medium">{item.name}</p>
        <p className="num text-xs text-muted-foreground">
          {ITEM_TYPE_LABEL[itemType]}・{item.code}
        </p>
      </div>
      <dl className="grid grid-cols-3 gap-2 rounded-md border bg-muted/30 p-2.5 text-center">
        <div>
          <dt className="text-[11px] text-muted-foreground">在庫</dt>
          <dd className="num font-semibold">{formatQty(total, unit)}</dd>
        </div>
        <div>
          <dt className="text-[11px] text-muted-foreground">{itemType === "product" ? "引当" : "安全在庫"}</dt>
          <dd className="num">{itemType === "product" ? formatQty(allocated, unit) : formatQty("safetyStock" in item ? item.safetyStock : 0, unit)}</dd>
        </div>
        <div>
          <dt className="text-[11px] text-muted-foreground">{itemType === "product" ? "出荷可能" : "発注点"}</dt>
          <dd className={cn("num", itemType === "product" && total - allocated <= 0 && "text-red-700")}>
            {itemType === "product" ? formatQty(total - allocated, unit) : formatQty("reorderPoint" in item ? item.reorderPoint : 0, unit)}
          </dd>
        </div>
      </dl>
      <div>
        <p className="mb-1 text-xs font-medium text-muted-foreground">保管場所ごとの在庫</p>
        {byLocation.length === 0 ? (
          <p className="text-xs text-muted-foreground">在庫はありません</p>
        ) : (
          <ul className="divide-y rounded-md border">
            {byLocation.map((l) => (
              <li key={l.locationId} className="flex justify-between gap-2 px-2.5 py-1.5">
                <span className="truncate">{locationName(l.locationId)}</span>
                <span className="num">{formatQty(l.quantity, unit)}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div>
        <div className="mb-1 flex items-center justify-between">
          <p className="text-xs font-medium text-muted-foreground">直近の入出庫</p>
          <Link href={`/inventory/transactions?item=${itemId}&period=all`} className="inline-flex items-center gap-1 text-xs text-primary hover:underline">
            <History className="size-3" aria-hidden />
            入出庫履歴
          </Link>
        </div>
        {recent.length === 0 ? (
          <p className="text-xs text-muted-foreground">入出庫の記録はありません</p>
        ) : (
          <ul className="space-y-1 text-xs">
            {recent.map((t) => (
              <li key={t.id} className="flex items-baseline justify-between gap-2">
                <span className="min-w-0 truncate">
                  <span className="num text-muted-foreground">{formatDateTime(t.datetime)}</span> {INVENTORY_TX_TYPE[t.type].label}
                </span>
                <SignedQty value={t.quantity} unit={unit} />
              </li>
            ))}
          </ul>
        )}
      </div>
      <p className="text-[11px] text-muted-foreground">在庫数は入出庫の記録を合計した数です（{formatNumber(db.inventoryTransactions.filter((t) => t.itemType === itemType && t.itemId === itemId).length)}件）。</p>
    </div>
  );
}

/** 在庫処理の画面を、品目と保管場所を入れた状態で開くリンク */
export function operationHref(kind: "inbound" | "issue" | "adjustment" | "transfer", itemType: ItemType, itemId: ID, locationId?: ID): string {
  const params = new URLSearchParams({ kind, type: itemType, item: itemId });
  if (locationId) params.set("location", locationId);
  return `/inventory/operations?${params.toString()}`;
}

/** 一覧で品目を選んだときに開く、在庫の内訳と操作 */
export function ItemStockSheet({ itemType, itemId, onClose, suggestedQty }: { itemType: ItemType; itemId: ID | null; onClose: () => void; suggestedQty?: number }) {
  const db = useDbStore((s) => s.db);
  const item = itemOf(db, itemType, itemId);
  return (
    <Sheet open={Boolean(item)} onOpenChange={(open) => !open && onClose()}>
      <SheetContent className="gap-0 overflow-y-auto data-[side=right]:w-full data-[side=right]:sm:max-w-md">
        <SheetHeader className="border-b">
          <SheetTitle>{item?.name ?? ""}</SheetTitle>
          <SheetDescription>{item ? `${ITEM_TYPE_LABEL[itemType]}の在庫の内訳と操作` : ""}</SheetDescription>
        </SheetHeader>
        {item && itemId && (
          <>
            <div className="grid grid-cols-2 gap-2 border-b p-4">
              <Button asChild variant="outline" size="sm">
                <Link href={operationHref("inbound", itemType, itemId)}>
                  <PackagePlus className="size-3.5" />
                  入庫
                </Link>
              </Button>
              <Button asChild variant="outline" size="sm">
                <Link href={operationHref("issue", itemType, itemId)}>
                  <PackageMinus className="size-3.5" />
                  出庫
                </Link>
              </Button>
              <Button asChild variant="outline" size="sm">
                <Link href={operationHref("adjustment", itemType, itemId)}>
                  <SlidersHorizontal className="size-3.5" />
                  在庫調整
                </Link>
              </Button>
              <Button asChild variant="outline" size="sm">
                <Link href={operationHref("transfer", itemType, itemId)}>
                  <ArrowLeftRight className="size-3.5" />
                  在庫移動
                </Link>
              </Button>
              {itemType === "material" ? (
                <Button asChild size="sm">
                  <Link href={purchaseHref([{ materialId: itemId, quantity: suggestedQty || ("reorderQty" in item ? item.reorderQty : 0) }])}>
                    <ShoppingCart className="size-3.5" />
                    発注する
                  </Link>
                </Button>
              ) : (
                <Button asChild size="sm">
                  <Link href={`/production/new?product=${itemId}`}>
                    <Factory className="size-3.5" />
                    生産指示を作成
                  </Link>
                </Button>
              )}
              <Button asChild variant="ghost" size="sm">
                <Link href={`/masters/${itemType === "material" ? "materials" : "products"}/${itemId}`}>
                  <ExternalLink className="size-3.5" />
                  {itemType === "material" ? "材料マスタ" : "製品マスタ"}
                </Link>
              </Button>
            </div>
            <ItemStockPanel itemType={itemType} itemId={itemId} />
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
