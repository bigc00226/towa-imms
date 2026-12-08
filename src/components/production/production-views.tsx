"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Ban, CheckCheck, ChevronDown, ClipboardList, PackageCheck, PackageMinus, Pause, Pencil, Play, Printer, Send, Timer, Trash2, FileDown } from "lucide-react";
import { toast } from "sonner";
import { Callout } from "@/components/common/callout";
import { useConfirm } from "@/components/common/confirm-dialog";
import { DescriptionList, RecordMeta, RecordNotFound } from "@/components/common/detail-parts";
import { ProgressBar } from "@/components/common/progress-bar";
import { RecordTabs } from "@/components/common/record-tabs";
import { RelatedTable } from "@/components/common/related-table";
import { Stat, StatGrid } from "@/components/common/stat";
import { StatusBadge } from "@/components/common/status-badge";
import { Panel } from "@/components/dashboard/panel";
import { PageHeader } from "@/components/layout/page-header";
import { nameById } from "@/components/masters/options";
import { MaterialNeedsTable, purchaseHref } from "@/components/purchasing/material-needs";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { saveDocumentPdf } from "@/components/print/pdf-download-button";
import { useBreadcrumbLabel } from "@/hooks/use-breadcrumb-label";
import { roundQty } from "@/lib/calculations/money";
import { formatDuration } from "@/lib/calculations/time";
import { daysBetween } from "@/lib/dates";
import { formatDate, formatDateTime, formatNumber, formatPercent, formatQty } from "@/lib/formatting";
import { PRIORITY, PRODUCTION_STATUS, PURCHASE_ORDER_STATUS, STEP_STATUS } from "@/lib/status";
import { cn } from "@/lib/utils";
import { completedQtyOf, materialIssuedOf, progressOfOrder, progressOfStep, receivableQtyOf, stepActualsOf } from "@/selectors/production";
import { isProductionDelayed, isStepDelayed } from "@/selectors/production-views";
import { purchaseOrderAmount, purchaseOrderStatus } from "@/selectors/purchasing";
import { cancelProductionOrder, closeProductionOrder, deleteProductionOrder, materialRequirements, releaseProductionOrder, setProductionHold, setStepCompleted } from "@/services/production";
import { useDb, useDbStore, useRun, useToday } from "@/stores/db-store";
import type { ProcessStep, ProductionOrder } from "@/types/transactions";
import { FinishedGoodsDialog, MaterialIssueDialog, StepAssignmentDialog } from "./production-dialogs";
import { ProductionForm } from "./production-form";

function useProductionFromUrl(): ProductionOrder | undefined {
  const { id } = useParams<{ id: string }>();
  return useDb((db) => db.productionOrders.find((o) => o.id === id));
}

const NOT_FOUND = <RecordNotFound listHref="/production" listLabel="生産指示一覧" noun="生産指示" />;

/** 備考に追記した【中断】【取消】の理由のうち、最後のもの */
function lastNoteReason(note: string, tag: string): string {
  const lines = note.split("\n").filter((l) => l.startsWith(`【${tag}】`));
  return lines.length ? lines[lines.length - 1]!.slice(tag.length + 2) : "";
}

export function ProductionNewView() {
  const searchParams = useSearchParams();
  return (
    <>
      <PageHeader title="生産指示の新規登録" description="受注明細を選ぶと、製品・数量（未手配の数）・優先度が入ります。工程は製品マスタの標準工程から入り、変更できます。" />
      <ProductionForm preset={{ salesOrderLineId: searchParams.get("line"), productId: searchParams.get("product") }} />
    </>
  );
}

export function ProductionEditView() {
  const order = useProductionFromUrl();
  const productName = useDb((db) => nameById(db.products, order?.productId));
  useBreadcrumbLabel(order?.number);
  if (!order) {
    return (
      <>
        <PageHeader title="生産指示の変更" />
        {NOT_FOUND}
      </>
    );
  }
  if (order.status === "completed" || order.status === "cancelled") {
    return (
      <>
        <PageHeader title="生産指示の変更" description={order.number} />
        <Callout
          tone="muted"
          title={order.status === "completed" ? "完了した生産指示は変更できません" : "取り消した生産指示は変更できません"}
          action={
            <Button asChild variant="outline" size="sm">
              <Link href={`/production/${order.id}`}>生産指示の詳細へ戻る</Link>
            </Button>
          }
        />
      </>
    );
  }
  return (
    <>
      <PageHeader title="生産指示の変更" description={`${order.number}・${productName}。変更の内容は変更履歴に残ります。`} />
      <ProductionForm order={order} />
    </>
  );
}

export function ProductionDetailView() {
  const order = useProductionFromUrl();
  if (!order) {
    return (
      <>
        <PageHeader title="生産指示詳細" />
        {NOT_FOUND}
      </>
    );
  }
  return <ProductionDetail order={order} />;
}

type DialogState = { kind: "issue" } | { kind: "receive" } | { kind: "step"; step: ProcessStep } | null;

function ProductionDetail({ order }: { order: ProductionOrder }) {
  useBreadcrumbLabel(order.number);
  const today = useToday();
  const db = useDbStore((s) => s.db);
  const [dialog, setDialog] = useState<DialogState>(null);
  const product = db.products.find((p) => p.id === order.productId);
  const unit = nameById(db.units, product?.unitId);
  const salesOrder = order.salesOrderId ? db.salesOrders.find((o) => o.id === order.salesOrderId) : undefined;
  const salesLine = salesOrder?.lines.find((l) => l.id === order.salesOrderLineId);
  const customer = salesOrder ? db.customers.find((c) => c.id === salesOrder.customerId) : undefined;

  const actualsOf = useMemo(() => {
    const cache = new Map(order.steps.map((s) => [s.id, stepActualsOf(db, s.id)]));
    return (id: string) => cache.get(id) ?? { goodQty: 0, defectQty: 0, workMinutes: 0, records: 0 };
  }, [db, order.steps]);
  const completed = completedQtyOf(db, order.id);
  const receivable = order.status === "completed" || order.status === "cancelled" ? 0 : receivableQtyOf(order, actualsOf, completed);
  const issued = materialIssuedOf(db, order.id);
  const hasBom = (product?.bom.length ?? 0) > 0;
  const progress = progressOfOrder(order, actualsOf);
  const delayed = isProductionDelayed(order, today);
  const open = order.status !== "completed" && order.status !== "cancelled";
  const reqs = useMemo(() => materialRequirements(db, order.productId, order.quantity), [db, order.productId, order.quantity]);
  const shortage = reqs.filter((r) => r.shortage > 0);

  const totals = order.steps.reduce(
    (acc, s) => {
      const a = actualsOf(s.id);
      acc.minutes += a.workMinutes;
      acc.defect += a.defectQty;
      acc.processed += a.goodQty + a.defectQty;
      acc.standard += s.standardMinutes;
      return acc;
    },
    { minutes: 0, defect: 0, processed: 0, standard: 0 },
  );

  const records = useMemo(
    () => db.workRecords.filter((r) => r.productionOrderId === order.id).sort((a, b) => (b.date + b.startTime).localeCompare(a.date + a.startTime)),
    [db.workRecords, order.id],
  );
  const issues = useMemo(
    () => db.inventoryTransactions.filter((t) => t.refType === "production" && t.refId === order.id).sort((a, b) => b.datetime.localeCompare(a.datetime)),
    [db.inventoryTransactions, order.id],
  );
  const purchases = useMemo(() => db.purchaseOrders.filter((p) => p.productionOrderId === order.id), [db.purchaseOrders, order.id]);
  const holdReason = order.status === "on_hold" ? lastNoteReason(order.note, "中断") : "";
  const cancelReason = order.status === "cancelled" ? lastNoteReason(order.note, "取消") : "";
  const working = db.workSessions.filter((s) => s.productionOrderId === order.id);

  return (
    <div className="space-y-4">
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="num">{order.number}</span>
            <StatusBadge status={PRODUCTION_STATUS[order.status]} />
            {order.priority !== "normal" && <StatusBadge status={PRIORITY[order.priority]} />}
          </span>
        }
        description={
          <span className="flex flex-wrap gap-x-3">
            <span>{product?.name}</span>
            <span className="num">{product?.code}</span>
            <span>{salesOrder ? `受注 ${salesOrder.number}・${customer?.shortName || customer?.name || ""}` : "見込生産"}</span>
          </span>
        }
        actions={<ProductionActions order={order} issued={issued} hasBom={hasBom} receivable={receivable} completed={completed} onDialog={setDialog} />}
      />

      {order.status === "cancelled" && (
        <Callout tone="muted" title="取り消した生産指示です">
          {cancelReason ? `取消理由：${cancelReason}` : "取消の経緯は変更履歴を確かめてください。"}
        </Callout>
      )}
      {order.status === "on_hold" && (
        <Callout tone="warning" title="生産を中断しています">
          中断理由：{holdReason || "—"}。再開するまで作業実績・材料出庫は登録できません。
        </Callout>
      )}
      {delayed && order.status !== "on_hold" && (
        <Callout tone="danger" title={`完了予定日（${formatDate(order.plannedEnd)}）を ${daysBetween(order.plannedEnd, today)}日 過ぎています`}>
          {salesLine ? `受注の確定納期は ${formatDate(salesLine.confirmedDate)} です。` : ""}工程の担当・日程を見直すか、受注の納期を調整してください。
        </Callout>
      )}
      {order.status === "planned" && (
        <Callout tone="info" title="計画中の生産指示です">
          内容を確かめて「指示を発行」すると、現場で作業実績を登録できるようになります。製造指示書は発行前でも印刷できます。
        </Callout>
      )}
      {open && order.status !== "on_hold" && hasBom && !issued && (
        <Callout
          tone={shortage.length > 0 ? "warning" : "info"}
          title={shortage.length > 0 ? `材料の在庫が足りません（${shortage.length}品目）` : "材料をまだ出庫していません"}
          action={
            shortage.length > 0 ? (
              <Button asChild size="sm" variant="outline">
                <Link href={purchaseHref(shortage.map((r) => ({ materialId: r.materialId, quantity: r.shortage })), { productionOrderId: order.id, shortage: true })}>不足分を発注する</Link>
              </Button>
            ) : (
              <Button size="sm" variant="outline" onClick={() => setDialog({ kind: "issue" })}>
                材料を出庫する
              </Button>
            )
          }
        >
          {shortage.length > 0
            ? shortage.map((r) => `${nameById(db.materials, r.materialId)}（不足 ${formatQty(r.shortage, nameById(db.units, db.materials.find((m) => m.id === r.materialId)?.unitId))}）`).join("、")
            : "最初の工程の作業を始める前に、材料を出庫してください。"}
        </Callout>
      )}
      {receivable > 0 && (
        <Callout
          tone="success"
          title={`最終工程の良品 ${formatQty(receivable, unit)} が完成入庫を待っています`}
          action={
            <Button size="sm" onClick={() => setDialog({ kind: "receive" })}>
              完成入庫する
            </Button>
          }
        >
          入庫すると製品の在庫に加わり{salesOrder ? `、受注 ${salesOrder.number} に自動で引き当てます` : "ます"}。
        </Callout>
      )}

      <StatGrid>
        <Stat label="進捗" value={formatPercent(progress, 0)} note={order.status === "completed" ? `完了 ${formatDateTime(order.completedAt)}` : `計画工数で重み付けした全工程の進み具合`} tone={delayed ? "danger" : "default"} />
        <Stat label="完成入庫" value={`${formatNumber(completed)}／${formatNumber(order.quantity)}`} note={unit ? `単位：${unit}${receivable > 0 ? `・入庫待ち ${formatNumber(receivable)}` : ""}` : undefined} />
        <Stat
          label="工数（実績／計画）"
          value={`${formatDuration(totals.minutes)}／${formatDuration(totals.standard)}`}
          note={totals.standard > 0 ? `計画に対して ${formatPercent(totals.minutes / totals.standard, 0)}（時間:分）` : "時間:分"}
          tone={totals.standard > 0 && totals.minutes > totals.standard * 1.2 && order.status !== "completed" ? "warning" : "default"}
        />
        <Stat label="不良" value={`${formatNumber(totals.defect)}個`} note={totals.processed > 0 ? `不良率 ${formatPercent(totals.defect / totals.processed)}（全工程の加工数に対して）` : "まだ作業実績はありません"} tone={totals.processed > 0 && totals.defect / totals.processed > 0.03 ? "warning" : "default"} />
      </StatGrid>

      <RecordTabs
        history={{ entityType: "productionOrder", entityId: order.id }}
        tabs={[
          {
            value: "steps",
            label: `工程（${order.steps.length}）`,
            content: (
              <div className="space-y-4">
                <section className="rounded-lg border bg-card" aria-label="基本情報">
                  <div className="p-4">
                    <DescriptionList
                      columns={3}
                      items={[
                        {
                          label: "製品",
                          value: product ? (
                            <Link href={`/masters/products/${product.id}`} className="text-primary hover:underline">
                              {product.name}
                            </Link>
                          ) : (
                            ""
                          ),
                        },
                        { label: "生産数量", value: <span className="num">{formatQty(order.quantity, unit)}</span> },
                        {
                          label: "手配元",
                          value: salesOrder ? (
                            <span>
                              <Link href={`/orders/${salesOrder.id}`} className="num text-primary hover:underline">
                                {salesOrder.number}
                              </Link>
                              <span className="ml-2 text-muted-foreground">{customer?.name}</span>
                            </span>
                          ) : (
                            "見込生産（受注と紐付けない）"
                          ),
                        },
                        { label: "開始予定日", value: <span className="num">{formatDate(order.plannedStart)}</span> },
                        { label: "完了予定日", value: <span className={cn("num", delayed && "font-medium text-red-700")}>{formatDate(order.plannedEnd)}</span> },
                        { label: "受注の確定納期", value: salesLine ? <span className="num">{formatDate(salesLine.confirmedDate)}</span> : "—" },
                        { label: "担当部署", value: nameById(db.departments, order.departmentId) },
                        { label: "生産担当", value: nameById(db.employees, order.managerId) || "—" },
                        { label: "指示発行", value: order.releasedAt ? <span className="num">{formatDateTime(order.releasedAt)}</span> : "未発行" },
                        { label: "備考", value: order.note ? <span className="whitespace-pre-wrap">{order.note}</span> : "", wide: true },
                      ]}
                    />
                  </div>
                  <div className="border-t px-4 py-2.5">
                    <RecordMeta record={order} />
                  </div>
                </section>
                <StepsTable order={order} actualsOf={actualsOf} onEdit={(step) => setDialog({ kind: "step", step })} />
                {working.length > 0 && (
                  <p className="text-xs text-muted-foreground">
                    作業中：
                    {working
                      .map((w) => `${nameById(db.employees, w.employeeId)}（工程 ${order.steps.find((s) => s.id === w.stepId)?.seq ?? ""}・${formatDateTime(w.startedAt).slice(11)}〜）`)
                      .join("、")}
                  </p>
                )}
              </div>
            ),
          },
          {
            value: "materials",
            label: "材料",
            content: (
              <div className="space-y-4">
                <Panel
                  title={issued ? "出庫した材料" : "必要な材料"}
                  description={issued ? "材料出庫で払い出した数量" : "製品マスタの材料構成 × 生産数量"}
                  actions={
                    open && hasBom && !issued && order.status !== "on_hold" ? (
                      <Button size="sm" variant="outline" onClick={() => setDialog({ kind: "issue" })}>
                        <PackageMinus className="size-3.5" />
                        材料を出庫する
                      </Button>
                    ) : undefined
                  }
                >
                  {issued ? (
                    <RelatedTable
                      rows={issues.filter((t) => t.type === "consumption")}
                      getKey={(t) => t.id}
                      href={(t) => `/inventory/transactions?item=${t.itemId}&period=all`}
                      empty="出庫の記録はありません"
                      columns={[
                        { header: "出庫日", cell: (t) => <span className="num">{formatDate(t.datetime.slice(0, 10))}</span> },
                        { header: "材料", cell: (t) => nameById(db.materials, t.itemId) },
                        { header: "保管場所", cell: (t) => nameById(db.locations, t.locationId), hideBelow: "sm" },
                        { header: "数量", cell: (t) => formatQty(-t.quantity, nameById(db.units, db.materials.find((m) => m.id === t.itemId)?.unitId)), align: "right" },
                      ]}
                    />
                  ) : (
                    <MaterialNeedsTable
                      needs={(product?.bom ?? []).map((b) => ({ materialId: b.materialId, required: roundQty(b.quantityPerUnit * order.quantity) }))}
                      empty="この製品には材料が登録されていません"
                      productionOrderId={order.id}
                    />
                  )}
                </Panel>
                <Panel title="この生産指示のための発注" description="発注の「手配元の生産指示」にこの指示を選んだもの">
                  <RelatedTable
                    rows={purchases}
                    getKey={(p) => p.id}
                    href={(p) => `/purchasing/${p.id}`}
                    empty="この生産指示のための発注はありません"
                    columns={[
                      { header: "発注番号", cell: (p) => <span className="num font-medium">{p.number}</span> },
                      { header: "仕入先", cell: (p) => nameById(db.suppliers, p.supplierId), hideBelow: "sm" },
                      { header: "金額（税抜）", cell: (p) => `¥${formatNumber(purchaseOrderAmount(p))}`, align: "right" },
                      { header: "状態", cell: (p) => <StatusBadge status={PURCHASE_ORDER_STATUS[purchaseOrderStatus(db, p)]} /> },
                    ]}
                  />
                </Panel>
              </div>
            ),
          },
          {
            value: "records",
            label: `作業実績（${records.length}）`,
            content: (
              <Panel
                title="作業実績"
                description="新しい順"
                actions={
                  open && order.status !== "planned" && order.status !== "on_hold" ? (
                    <Button asChild size="sm" variant="outline">
                      <Link href={`/work-records/entry?production=${order.id}`}>
                        <Timer className="size-3.5" />
                        作業実績を登録
                      </Link>
                    </Button>
                  ) : undefined
                }
              >
                <RelatedTable
                  rows={records}
                  getKey={(r) => r.id}
                  href={() => `/work-records?production=${order.id}`}
                  limit={20}
                  moreHref={`/work-records?production=${order.id}`}
                  moreLabel="作業実績一覧で見る"
                  empty="作業実績はまだありません"
                  columns={[
                    { header: "作業日", cell: (r) => <span className="num">{formatDate(r.date)}</span> },
                    { header: "工程", cell: (r) => `${order.steps.find((s) => s.id === r.stepId)?.seq ?? ""} ${nameById(db.processes, r.processId)}` },
                    { header: "作業者", cell: (r) => nameById(db.employees, r.employeeId), hideBelow: "sm" },
                    { header: "時間", cell: (r) => <span className="num">{`${r.startTime}〜${r.endTime}`}</span>, hideBelow: "md" },
                    { header: "工数", cell: (r) => <span className="num">{formatDuration(r.workMinutes)}</span>, align: "right" },
                    { header: "良品", cell: (r) => <span className="num">{formatNumber(r.goodQty)}</span>, align: "right" },
                    { header: "不良", cell: (r) => <span className={cn("num", r.defectQty > 0 && "font-medium text-red-700")}>{formatNumber(r.defectQty)}</span>, align: "right" },
                  ]}
                />
              </Panel>
            ),
          },
          {
            value: "stock",
            label: `入出庫（${issues.length}）`,
            content: (
              <Panel title="入出庫の記録" description="材料出庫と完成入庫">
                <RelatedTable
                  rows={issues}
                  getKey={(t) => t.id}
                  href={(t) => `/inventory/transactions?item=${t.itemId}&period=all`}
                  empty="入出庫の記録はまだありません"
                  columns={[
                    { header: "日付", cell: (t) => <span className="num">{formatDate(t.datetime.slice(0, 10))}</span> },
                    { header: "種類", cell: (t) => (t.type === "completion" ? "完成入庫" : "材料出庫") },
                    { header: "品目", cell: (t) => (t.itemType === "product" ? nameById(db.products, t.itemId) : nameById(db.materials, t.itemId)) },
                    { header: "保管場所", cell: (t) => nameById(db.locations, t.locationId), hideBelow: "md" },
                    { header: "数量", cell: (t) => <span className="num">{`${t.quantity > 0 ? "+" : ""}${formatNumber(t.quantity, 3)}`}</span>, align: "right" },
                  ]}
                />
              </Panel>
            ),
          },
        ]}
      />

      {dialog?.kind === "issue" && <MaterialIssueDialog order={order} onClose={() => setDialog(null)} />}
      {dialog?.kind === "receive" && <FinishedGoodsDialog order={order} onClose={() => setDialog(null)} />}
      {dialog?.kind === "step" && <StepAssignmentDialog order={order} step={dialog.step} onClose={() => setDialog(null)} />}
    </div>
  );
}

/* ───────── 工程の表 ───────── */

function StepsTable({ order, actualsOf, onEdit }: { order: ProductionOrder; actualsOf: (id: string) => ReturnType<typeof stepActualsOf>; onEdit: (step: ProcessStep) => void }) {
  const today = useToday();
  const run = useRun();
  const confirm = useConfirm();
  const db = useDbStore((s) => s.db);
  const open = order.status !== "completed" && order.status !== "cancelled";
  const canRecord = open && order.status !== "planned" && order.status !== "on_hold";

  const toggle = async (step: ProcessStep, completed: boolean) => {
    const name = nameById(db.processes, step.processId);
    const a = actualsOf(step.id);
    const ok = await confirm({
      title: completed ? `工程 ${step.seq} ${name} を完了にしますか？` : `工程 ${step.seq} ${name} を再開しますか？`,
      description: completed
        ? `良品 ${formatNumber(a.goodQty)}／計画 ${formatNumber(step.plannedQty)} で完了にします。不良などで計画数に届かないときに使います。`
        : "完了を取り消して作業中に戻します。追加の作業実績を登録できるようになります。",
      confirmLabel: completed ? "完了にする" : "再開する",
    });
    if (!ok) return;
    const result = run(setStepCompleted, { productionOrderId: order.id, stepId: step.id, completed });
    if (result.ok) toast.success(`工程 ${step.seq} ${name} を${completed ? "完了" : "再開"}にしました`);
    else toast.error(result.error);
  };

  return (
    <section aria-label="工程" className="overflow-x-auto rounded-lg border bg-card">
      <table className="w-full min-w-[1100px] text-sm">
        <thead className="bg-muted/60 text-xs text-muted-foreground">
          <tr>
            <th className="w-14 px-3 py-2 text-left font-medium">工程</th>
            <th className="px-3 py-2 text-left font-medium">工程名・担当</th>
            <th className="px-3 py-2 text-left font-medium">予定</th>
            <th className="px-3 py-2 text-left font-medium">実績</th>
            <th className="px-3 py-2 text-right font-medium">良品／計画</th>
            <th className="px-3 py-2 text-right font-medium">不良</th>
            <th className="px-3 py-2 text-right font-medium">工数 実績／計画</th>
            <th className="w-36 px-3 py-2 text-left font-medium">進捗</th>
            <th className="px-3 py-2 text-left font-medium">状態</th>
            <th className="px-3 py-2 text-right font-medium">操作</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {order.steps.map((step, i) => {
            const a = actualsOf(step.id);
            const name = nameById(db.processes, step.processId);
            const late = open && order.status !== "on_hold" && isStepDelayed(step, today);
            const prev = order.steps[i - 1];
            const available = prev ? actualsOf(prev.id).goodQty : order.quantity;
            const nextHasRecords = order.steps[i + 1] ? actualsOf(order.steps[i + 1]!.id).records > 0 : false;
            return (
              <tr key={step.id} className="align-top">
                <td className="num px-3 py-2 text-muted-foreground">{step.seq}</td>
                <td className="px-3 py-2">
                  <p className="font-medium">{name}</p>
                  <p className="text-xs text-muted-foreground">{nameById(db.employees, step.assigneeId) || "担当未定"}</p>
                  {step.note && <p className="text-xs text-muted-foreground">指示：{step.note}</p>}
                </td>
                <td className={cn("num px-3 py-2 text-xs whitespace-nowrap", late ? "font-medium text-red-700" : "text-muted-foreground")}>
                  <p>{formatDateTime(step.plannedStart)}〜</p>
                  <p>
                    {formatDateTime(step.plannedEnd)}
                    {late && <span className="ml-1">遅れ</span>}
                  </p>
                </td>
                <td className="num px-3 py-2 text-xs whitespace-nowrap text-muted-foreground">
                  {step.actualStart ? (
                    <>
                      <p>{formatDateTime(step.actualStart)}〜</p>
                      <p>{step.actualEnd ? formatDateTime(step.actualEnd) : "作業中"}</p>
                    </>
                  ) : (
                    "—"
                  )}
                </td>
                <td className="num px-3 py-2 text-right whitespace-nowrap">
                  {formatNumber(a.goodQty)}
                  <span className="text-muted-foreground">／{formatNumber(step.plannedQty)}</span>
                  {i > 0 && step.status !== "completed" && <p className="text-[11px] text-muted-foreground">前工程の良品 {formatNumber(available)}</p>}
                </td>
                <td className={cn("num px-3 py-2 text-right", a.defectQty > 0 && "font-medium text-red-700")}>{a.defectQty ? formatNumber(a.defectQty) : "—"}</td>
                <td className="num px-3 py-2 text-right whitespace-nowrap">
                  {formatDuration(a.workMinutes)}
                  <span className="text-muted-foreground">／{formatDuration(step.standardMinutes)}</span>
                </td>
                <td className="px-3 py-2">
                  <ProgressBar value={progressOfStep(step, a)} label={`工程 ${step.seq} ${name} の進捗`} tone={late ? "danger" : step.status === "completed" ? "success" : "default"} />
                </td>
                <td className="px-3 py-2">
                  <StatusBadge status={STEP_STATUS[step.status]} />
                  {step.manuallyCompleted && <p className="mt-1 text-[11px] text-muted-foreground">計画数未満で完了</p>}
                </td>
                <td className="px-3 py-1.5 text-right whitespace-nowrap">
                  {open && (
                    <div className="flex justify-end gap-1">
                      {canRecord && step.status !== "completed" && (
                        <Button asChild size="xs" variant="outline">
                          <Link href={`/work-records/entry?production=${order.id}&step=${step.id}`} aria-label={`工程 ${step.seq} ${name} の作業実績を登録`}>
                            実績
                          </Link>
                        </Button>
                      )}
                      {step.status === "completed" ? (
                        <Button size="xs" variant="ghost" onClick={() => void toggle(step, false)} disabled={nextHasRecords} title={nextHasRecords ? "後の工程に実績があるため再開できません" : undefined} aria-label={`工程 ${step.seq} ${name} を再開`}>
                          再開
                        </Button>
                      ) : (
                        <Button size="xs" variant="ghost" onClick={() => void toggle(step, true)} disabled={a.records === 0} title={a.records === 0 ? "作業実績がない工程は完了にできません" : undefined} aria-label={`工程 ${step.seq} ${name} を完了にする`}>
                          完了
                        </Button>
                      )}
                      <Button size="xs" variant="ghost" onClick={() => onEdit(step)} aria-label={`工程 ${step.seq} ${name} の担当・日程を変更`}>
                        担当・日程
                      </Button>
                    </div>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

/* ───────── 操作 ───────── */

function ProductionActions({
  order,
  issued,
  hasBom,
  receivable,
  completed,
  onDialog,
}: {
  order: ProductionOrder;
  issued: boolean;
  hasBom: boolean;
  receivable: number;
  completed: number;
  onDialog: (d: DialogState) => void;
}) {
  const run = useRun();
  const router = useRouter();
  const confirm = useConfirm();
  const open = order.status !== "completed" && order.status !== "cancelled";
  const active = order.status === "released" || order.status === "in_progress";

  const release = async () => {
    const ok = await confirm({
      title: "製造指示を発行しますか？",
      description: `${order.number} を指示済みにします。現場で作業実績を登録できるようになります。製造指示書を印刷して現場に渡してください。`,
      confirmLabel: "指示を発行",
    });
    if (!ok) return;
    const result = run(releaseProductionOrder, { id: order.id });
    if (result.ok) toast.success(`${order.number} の製造指示を発行しました`);
    else toast.error(result.error);
  };

  const hold = async () => {
    const reason = await confirm({
      title: "生産を中断しますか？",
      description: `${order.number} を中断します。再開するまで作業実績・材料出庫は登録できません。`,
      reason: { label: "中断理由", placeholder: "例：客先からの図面変更待ち" },
      confirmLabel: "中断する",
      destructive: true,
    });
    if (reason === false) return;
    const result = run(setProductionHold, { id: order.id, hold: true, reason });
    if (result.ok) toast.success(`${order.number} を中断しました`);
    else toast.error(result.error);
  };

  const resume = async () => {
    const ok = await confirm({ title: "生産を再開しますか？", description: `${order.number} を中断前の状態に戻します。`, confirmLabel: "再開する" });
    if (!ok) return;
    const result = run(setProductionHold, { id: order.id, hold: false, reason: "" });
    if (result.ok) toast.success(`${order.number} を再開しました`);
    else toast.error(result.error);
  };

  const close = async () => {
    const reason = await confirm({
      title: "生産を締めて完了にしますか？",
      description: `完成 ${formatNumber(completed)}／計画 ${formatNumber(order.quantity)} のまま完了にします。不良などで計画数に届かないときに使います。受注の不足分は、必要なら新しい生産指示で手配してください。`,
      reason: { label: "締める理由", placeholder: "例：外径不良 3個のため、数量不足で完了" },
      confirmLabel: "完了にする",
    });
    if (reason === false) return;
    const result = run(closeProductionOrder, { id: order.id, reason });
    if (result.ok) toast.success(`${order.number} を完了にしました`);
    else toast.error(result.error);
  };

  const cancel = async () => {
    const reason = await confirm({
      title: "生産指示を取り消しますか？",
      description: `${order.number} を取り消します。受注の手配は「未手配」に戻ります。出庫済みの材料は自動では戻らないので、必要なら在庫処理の「入庫」で戻してください。`,
      reason: { label: "取消理由", placeholder: "例：受注取消のため" },
      confirmLabel: "取り消す",
      destructive: true,
    });
    if (reason === false) return;
    const result = run(cancelProductionOrder, { id: order.id, reason });
    if (result.ok) toast.success(`${order.number} を取り消しました`);
    else toast.error(result.error);
  };

  const remove = async () => {
    const ok = await confirm({
      title: "生産指示を削除しますか？",
      description: `計画中の ${order.number} を削除します。元に戻せません（指示番号は欠番になります）。`,
      confirmLabel: "削除する",
      destructive: true,
    });
    if (!ok) return;
    const result = run(deleteProductionOrder, { id: order.id });
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    toast.success(`${order.number} を削除しました`);
    router.push("/production");
  };

  return (
    <>
      {order.status === "planned" && (
        <Button size="sm" onClick={() => void release()}>
          <Send className="size-3.5" />
          指示を発行
        </Button>
      )}
      {open && order.status !== "on_hold" && hasBom && !issued && (
        <Button size="sm" variant={order.status === "planned" ? "outline" : "default"} onClick={() => onDialog({ kind: "issue" })}>
          <PackageMinus className="size-3.5" />
          材料出庫
        </Button>
      )}
      {receivable > 0 && (
        <Button size="sm" onClick={() => onDialog({ kind: "receive" })}>
          <PackageCheck className="size-3.5" />
          完成入庫
        </Button>
      )}
      {open && (
        <Button asChild variant="outline" size="sm">
          <Link href={`/production/${order.id}/edit`}>
            <Pencil className="size-3.5" />
            変更
          </Link>
        </Button>
      )}
      {order.status !== "cancelled" && (
        <Button asChild variant="outline" size="sm">
          <Link href={`/print/production-order/${order.id}`}>
            <Printer className="size-3.5" />
            製造指示書
          </Link>
        </Button>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="sm">
            その他
            <ChevronDown className="size-3.5" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          {order.status !== "cancelled" && (
            <>
              <DropdownMenuItem onSelect={() => void saveDocumentPdf("production-order", order.id)}>
                <FileDown className="size-4" />
                製造指示書をPDFで保存
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          )}
          {active && (
            <DropdownMenuItem asChild>
              <Link href={`/work-records/entry?production=${order.id}`}>
                <Timer className="size-4" />
                作業実績を登録
              </Link>
            </DropdownMenuItem>
          )}
          <DropdownMenuItem asChild>
            <Link href={`/work-records?production=${order.id}`}>
              <ClipboardList className="size-4" />
              作業実績の一覧
            </Link>
          </DropdownMenuItem>
          {open && (
            <>
              <DropdownMenuSeparator />
              {order.status === "on_hold" ? (
                <DropdownMenuItem onSelect={() => void resume()}>
                  <Play className="size-4" />
                  生産を再開
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem onSelect={() => void hold()}>
                  <Pause className="size-4" />
                  生産を中断
                </DropdownMenuItem>
              )}
              {active && (
                <DropdownMenuItem onSelect={() => void close()} disabled={receivable > 0} title={receivable > 0 ? "先に完成入庫してください" : undefined}>
                  <CheckCheck className="size-4" />
                  数量不足のまま完了にする
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              {order.status === "planned" && !issued ? (
                <DropdownMenuItem variant="destructive" onSelect={() => void remove()}>
                  <Trash2 className="size-4" />
                  削除
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem variant="destructive" onSelect={() => void cancel()} disabled={completed > 0} title={completed > 0 ? "完成入庫済みの指示は取り消せません" : undefined}>
                  <Ban className="size-4" />
                  生産指示を取り消す
                  {completed > 0 && <span className="ml-auto text-[10px]">入庫あり</span>}
                </DropdownMenuItem>
              )}
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}
