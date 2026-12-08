"use client";

import Link from "next/link";
import type { ComboboxOption } from "@/components/forms/combobox";
import type { SelectOption } from "@/components/forms/form-fields";
import { nameById } from "@/components/masters/options";
import { formatNumber } from "@/lib/formatting";
import { STEP_STATUS } from "@/lib/status";
import { cn } from "@/lib/utils";
import { currentStepOf, materialIssuedOf, stepActualsOf } from "@/selectors/production";
import { stepRemaining } from "@/selectors/production-views";
import type { ID } from "@/types/common";
import type { Database } from "@/types/database";
import type { ProductionOrder } from "@/types/transactions";

/** 作業実績を登録できる生産指示（指示済み・生産中）の選択肢。keep は今選ばれているもの */
export function workOrderOptions(db: Database, keep?: ID | null): ComboboxOption[] {
  const productName = new Map(db.products.map((p) => [p.id, p.name]));
  const processName = new Map(db.processes.map((p) => [p.id, p.name]));
  return db.productionOrders
    .filter((o) => o.status === "released" || o.status === "in_progress" || o.id === keep)
    .sort((a, b) => a.number.localeCompare(b.number))
    .map((o) => {
      const current = currentStepOf(o);
      return {
        value: o.id,
        label: `${o.number}　${productName.get(o.productId) ?? ""}`,
        description: current ? `今の工程：${current.seq} ${processName.get(current.processId) ?? ""}` : "全工程完了",
        group: o.status === "in_progress" ? "生産中" : o.status === "released" ? "指示済み（未着手）" : "その他",
      };
    });
}

/** 生産指示の工程の選択肢。完了した工程は選べない（keep を除く） */
export function workStepOptions(db: Database, order: ProductionOrder | undefined, keep?: ID | null): SelectOption[] {
  if (!order) return [];
  return order.steps.map((s) => ({
    value: s.id,
    label: `${s.seq} ${nameById(db.processes, s.processId)}（${STEP_STATUS[s.status].label}）`,
    disabled: (s.status === "completed" || s.status === "on_hold") && s.id !== keep,
  }));
}

/** 工程を選んだときの初期値（最初の未完了工程） */
export function defaultStepId(order: ProductionOrder | undefined): ID {
  return order ? (currentStepOf(order)?.id ?? "") : "";
}

/**
 * 選んだ工程の数量の状況。良品＋不良は、前の工程の良品数（最初の工程は生産数量）までしか登録できない。
 * excludeRecord は編集中の実績（その分を差し引いて数える）。
 */
export function StepContext({ db, order, stepId, exclude, className }: { db: Database; order: ProductionOrder | undefined; stepId: ID | null | undefined; exclude?: { goodQty: number; defectQty: number }; className?: string }) {
  const step = order?.steps.find((s) => s.id === stepId);
  if (!order || !step) return null;
  const actualsOf = (id: ID) => {
    const a = stepActualsOf(db, id);
    if (id !== step.id || !exclude) return a;
    return { ...a, goodQty: a.goodQty - exclude.goodQty, defectQty: a.defectQty - exclude.defectQty };
  };
  const r = stepRemaining(order, step.id, actualsOf);
  const a = actualsOf(step.id);
  const first = order.steps[0]?.id === step.id;
  const product = db.products.find((p) => p.id === order.productId);
  const needsIssue = first && (product?.bom.length ?? 0) > 0 && !materialIssuedOf(db, order.id);
  return (
    <div className={cn("rounded-md border bg-muted/30 p-3 text-sm", className)}>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-2 sm:grid-cols-4">
        <div>
          <dt className="text-xs text-muted-foreground">計画数</dt>
          <dd className="num">{formatNumber(step.plannedQty)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">{first ? "生産数量" : "前工程の良品"}</dt>
          <dd className="num">{formatNumber(r.available)}</dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">登録済み（良品／不良）</dt>
          <dd className="num">
            {formatNumber(a.goodQty)}／{formatNumber(a.defectQty)}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-muted-foreground">登録できる数</dt>
          <dd className={cn("num font-medium", r.remaining === 0 && "text-amber-700")}>{formatNumber(r.remaining)}</dd>
        </div>
      </dl>
      {step.note && <p className="mt-2 text-xs text-muted-foreground">指示事項：{step.note}</p>}
      {needsIssue && (
        <p className="mt-2 text-xs font-medium text-red-700">
          材料がまだ出庫されていません。
          <Link href={`/production/${order.id}`} className="underline">
            生産指示の画面
          </Link>
          で材料出庫をしてから登録してください。
        </p>
      )}
      {!needsIssue && r.remaining === 0 && !first && <p className="mt-2 text-xs text-amber-700">前の工程の良品をすべて登録済みです。前の工程の実績を先に登録してください。</p>}
    </div>
  );
}

/** 昼休み（12:00〜13:00）と重なる分の休憩（分） */
export function lunchBreakMinutes(start: string, end: string): number {
  const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5));
  if (!/^\d{2}:\d{2}$/.test(start) || !/^\d{2}:\d{2}$/.test(end)) return 0;
  const s = Math.max(toMin(start), 12 * 60);
  const e = Math.min(toMin(end), 13 * 60);
  return Math.max(0, e - s);
}
