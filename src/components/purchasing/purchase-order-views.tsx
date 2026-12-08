"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Ban, ChevronDown, Copy, PackageCheck, Pencil, Printer, Send, Trash2, Undo2, FileDown } from "lucide-react";
import { toast } from "sonner";
import { Callout } from "@/components/common/callout";
import { useConfirm } from "@/components/common/confirm-dialog";
import { DescriptionList, RecordMeta, RecordNotFound } from "@/components/common/detail-parts";
import { EmptyState } from "@/components/common/empty-state";
import { RecordTabs } from "@/components/common/record-tabs";
import { Stat, StatGrid } from "@/components/common/stat";
import { StatusBadge } from "@/components/common/status-badge";
import { PageHeader } from "@/components/layout/page-header";
import { nameById } from "@/components/masters/options";
import { TotalsSummary } from "@/components/sales/sales-parts";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { saveDocumentPdf } from "@/components/print/pdf-download-button";
import { useBreadcrumbLabel } from "@/hooks/use-breadcrumb-label";
import { calcDocumentTotals } from "@/lib/calculations/documents";
import { lineAmount, roundQty } from "@/lib/calculations/money";
import { daysBetween } from "@/lib/dates";
import { formatDate, formatDateTime, formatPercent, formatQty, formatYen } from "@/lib/formatting";
import { PURCHASE_ORDER_STATUS } from "@/lib/status";
import { cn } from "@/lib/utils";
import { buildReceivedIndex, purchaseOrderStatus } from "@/selectors/purchasing";
import { cancelPurchaseOrder, cancelReceipt, deletePurchaseOrder, issuePurchaseOrder } from "@/services/purchasing";
import { useDb, useDbStore, useRun, useToday } from "@/stores/db-store";
import type { ID } from "@/types/common";
import type { PurchaseOrder, PurchaseOrderLine, Receipt } from "@/types/transactions";
import { PurchaseOrderForm, type PurchaseOrderPreset } from "./purchase-order-form";
import { ReceiveDialog } from "./receive-dialog";

function usePoFromUrl(): PurchaseOrder | undefined {
  const { id } = useParams<{ id: string }>();
  return useDb((db) => db.purchaseOrders.find((p) => p.id === id));
}

const NOT_FOUND = <RecordNotFound listHref="/purchasing" listLabel="発注一覧" noun="発注" />;

/** ?items=材料ID:数量,材料ID:数量 を読む */
function parseItems(raw: string | null): { materialId: ID; quantity: number }[] {
  if (!raw) return [];
  return raw
    .split(",")
    .map((part) => {
      const [materialId, qty] = part.split(":");
      const quantity = Number(qty);
      return { materialId: materialId ?? "", quantity: Number.isFinite(quantity) && quantity > 0 ? quantity : 0 };
    })
    .filter((i) => i.materialId);
}

export function PurchaseOrderNewView() {
  const searchParams = useSearchParams();
  const copyId = searchParams.get("copy");
  const copyFrom = useDb((db) => (copyId ? db.purchaseOrders.find((p) => p.id === copyId) : undefined));
  const [preset] = useState<PurchaseOrderPreset>(() => ({
    supplierId: searchParams.get("supplier"),
    items: parseItems(searchParams.get("items")),
    productionOrderId: searchParams.get("production"),
    fromShortage: searchParams.get("shortage") === "1",
  }));
  return (
    <>
      <PageHeader
        title="発注の新規登録"
        description={copyFrom ? `${copyFrom.number} の内容を写しています。発注日と納入予定日は今日から入れ直しています。` : "材料の発注を登録します。「作成中として保存」なら、あとで内容を見直してから発注できます。"}
      />
      <PurchaseOrderForm copyFrom={copyFrom} preset={preset} />
    </>
  );
}

export function PurchaseOrderEditView() {
  const po = usePoFromUrl();
  const fullyReceived = useDb((db) => (po ? purchaseOrderStatus(db, po) === "received" : false));
  useBreadcrumbLabel(po?.number);
  if (!po) {
    return (
      <>
        <PageHeader title="発注の変更" />
        {NOT_FOUND}
      </>
    );
  }
  if (po.state === "cancelled" || fullyReceived) {
    return (
      <>
        <PageHeader title="発注の変更" description={po.number} />
        <Callout
          tone="muted"
          title={po.state === "cancelled" ? "取り消した発注は変更できません" : "全数入荷済みの発注は変更できません"}
          action={
            <Button asChild variant="outline" size="sm">
              <Link href={`/purchasing/${po.id}`}>発注の詳細へ戻る</Link>
            </Button>
          }
        >
          {po.state === "cancelled" ? (po.cancelReason ? `取消理由：${po.cancelReason}` : "同じ内容で発注し直すときは、詳細画面の「複製して新規作成」を使ってください。") : "数量や単価の誤りは、入荷を取り消してから変更してください。"}
        </Callout>
      </>
    );
  }
  return (
    <>
      <PageHeader title="発注の変更" description={`${po.number}。変更した項目は、変更前と変更後の値を変更履歴に残します。`} />
      <PurchaseOrderForm po={po} />
    </>
  );
}

export function PurchaseOrderDetailView() {
  const po = usePoFromUrl();
  if (!po) {
    return (
      <>
        <PageHeader title="発注詳細" />
        {NOT_FOUND}
      </>
    );
  }
  return <PurchaseOrderDetail po={po} />;
}

function PurchaseOrderDetail({ po }: { po: PurchaseOrder }) {
  useBreadcrumbLabel(po.number);
  const today = useToday();
  const db = useDbStore((s) => s.db);
  const status = purchaseOrderStatus(db, po);
  const supplier = db.suppliers.find((s) => s.id === po.supplierId);
  const production = po.productionOrderId ? db.productionOrders.find((p) => p.id === po.productionOrderId) : undefined;
  const received = useMemo(() => buildReceivedIndex(db), [db]);
  const receipts = useMemo(() => db.receipts.filter((r) => r.purchaseOrderId === po.id).sort((a, b) => b.date.localeCompare(a.date) || b.number.localeCompare(a.number)), [db.receipts, po.id]);
  const totals = calcDocumentTotals(
    po.lines.map((l) => ({ quantity: l.quantity, unitPrice: l.unitPrice, unitCost: 0 })),
    po.taxRate,
    db.settings.taxRounding,
  );

  const ordered = po.state === "ordered";
  const lineState = po.lines.map((l) => {
    const got = received.get(l.id) ?? 0;
    const remaining = Math.max(0, roundQty(l.quantity - got));
    return { line: l, got, remaining, overdue: ordered && remaining > 0 && l.dueDate < today };
  });
  const open = ordered ? lineState.filter((s) => s.remaining > 0) : [];
  const overdue = lineState.filter((s) => s.overdue);
  const nextDue = open.map((s) => s.line.dueDate).sort()[0] ?? null;
  const receivedAmount = lineState.reduce((s, x) => s + lineAmount(Math.min(x.got, x.line.quantity), x.line.unitPrice), 0);
  const openAmount = open.reduce((s, x) => s + lineAmount(x.remaining, x.line.unitPrice), 0);
  const doneLines = lineState.filter((s) => s.remaining <= 0).length;

  return (
    <div className="space-y-4">
      <PageHeader
        title={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="num">{po.number}</span>
            <StatusBadge status={PURCHASE_ORDER_STATUS[status]} />
          </span>
        }
        description={supplier?.name}
        actions={<PurchaseOrderActions po={po} receivedAny={receipts.some((r) => !r.cancelled)} fullyReceived={status === "received"} />}
      />

      {po.state === "cancelled" && (
        <Callout tone="muted" title="取り消した発注です">
          {po.cancelReason ? `取消理由：${po.cancelReason}` : "取り消した経緯は変更履歴を見てください。"}
        </Callout>
      )}
      {po.state === "draft" && (
        <Callout tone="warning" title="作成中の発注です（まだ仕入先に発注していません）">
          内容を確かめてから「発注する」を押してください。発注済みにすると、発注残として材料の所要量の計算に入り、入荷を登録できるようになります。
        </Callout>
      )}
      {overdue.length > 0 && (
        <Callout tone="danger" title={`納入予定日を過ぎて入荷していない明細が ${overdue.length}件 あります`}>
          {overdue.map((s) => `${nameById(db.materials, s.line.materialId)}（予定 ${formatDate(s.line.dueDate)}・残 ${formatQty(s.remaining, unitOf(db, s.line.materialId))}）`).join("、")}
          {supplier?.phone && <span className="ml-1">仕入先の連絡先：{supplier.phone}</span>}
        </Callout>
      )}

      <StatGrid>
        <Stat label="発注金額（税込）" value={formatYen(totals.total)} note={`税抜 ${formatYen(totals.subtotal)}・消費税 ${formatYen(totals.tax)}`} />
        <Stat
          label="入荷の進み具合"
          value={po.state === "cancelled" || po.state === "draft" ? "—" : formatPercent(totals.subtotal ? receivedAmount / totals.subtotal : 0, 0)}
          note={`入荷済 ${doneLines}／${po.lines.length}行・金額 ${formatYen(receivedAmount)}`}
        />
        <Stat
          label="次の納入予定"
          value={nextDue ? formatDate(nextDue) : "—"}
          tone={overdue.length > 0 ? "danger" : nextDue && daysBetween(today, nextDue) <= 3 ? "warning" : "default"}
          note={
            nextDue
              ? overdue.length > 0
                ? `${daysBetween(nextDue, today)}日遅れています`
                : `あと${daysBetween(today, nextDue)}日`
              : po.state === "draft"
                ? "発注前"
                : po.state === "cancelled"
                  ? "取消"
                  : "すべて入荷済み"
          }
        />
        <Stat label="発注残（税抜）" value={formatYen(openAmount)} note={ordered ? `入荷待ち ${open.length}行` : "—"} />
      </StatGrid>

      <RecordTabs
        history={{ entityType: "purchaseOrder", entityId: po.id }}
        tabs={[
          {
            value: "lines",
            label: `明細・入荷（${po.lines.length}行）`,
            content: (
              <div className="space-y-4">
                <section className="rounded-lg border bg-card" aria-label="基本情報">
                  <div className="p-4">
                    <DescriptionList
                      columns={3}
                      items={[
                        {
                          label: "仕入先",
                          value: supplier ? (
                            <Link href={`/masters/suppliers/${supplier.id}`} className="text-primary hover:underline">
                              {supplier.name}
                            </Link>
                          ) : (
                            ""
                          ),
                        },
                        { label: "発注日", value: <span className="num">{formatDate(po.orderDate)}</span> },
                        { label: "納入場所", value: nameById(db.locations, po.deliveryLocationId) },
                        { label: "購買担当", value: nameById(db.employees, po.buyerId) },
                        {
                          label: "手配元の生産指示",
                          value: production ? (
                            <Link href={`/production/${production.id}`} className="text-primary hover:underline">
                              <span className="num">{production.number}</span>
                              <span className="ml-1.5 text-xs text-muted-foreground">{nameById(db.products, production.productId)}</span>
                            </Link>
                          ) : (
                            "指定なし"
                          ),
                        },
                        { label: "税率", value: `${po.taxRate}%` },
                        { label: "備考", value: po.note ? <span className="whitespace-pre-wrap">{po.note}</span> : "", wide: true },
                      ]}
                    />
                  </div>
                  <div className="border-t px-4 py-2.5">
                    <RecordMeta record={po} />
                  </div>
                </section>
                <PoLinesTable po={po} rows={lineState} />
                <div className="grid gap-4 lg:grid-cols-3">
                  <p className="text-xs leading-relaxed text-muted-foreground lg:col-span-2">
                    入荷を登録すると材料の在庫に加わり、材料の単価はその発注の単価（最終仕入単価）に更新されます。発注残より少ない数を登録すると分納として記録し、残りは入荷待ちのままになります。
                  </p>
                  <TotalsSummary totals={totals} taxRate={po.taxRate} showCost={false} />
                </div>
              </div>
            ),
          },
          {
            value: "receipts",
            label: `入荷の記録（${receipts.length}）`,
            content: <ReceiptsTable receipts={receipts} />,
          },
        ]}
      />
    </div>
  );
}

function unitOf(db: { materials: { id: ID; unitId: ID }[]; units: { id: ID; name: string }[] }, materialId: ID): string {
  return nameById(db.units, db.materials.find((m) => m.id === materialId)?.unitId);
}

function PoLinesTable({ po, rows }: { po: PurchaseOrder; rows: { line: PurchaseOrderLine; got: number; remaining: number; overdue: boolean }[] }) {
  const db = useDbStore((s) => s.db);
  const [receiving, setReceiving] = useState<PurchaseOrderLine | null>(null);
  const ordered = po.state === "ordered";
  return (
    <section aria-label="明細" className="overflow-x-auto rounded-lg border bg-card">
      <table className="w-full min-w-[960px] text-sm">
        <thead className="bg-muted/60 text-xs text-muted-foreground">
          <tr>
            <th className="w-10 px-3 py-2 text-left font-medium">No.</th>
            <th className="px-3 py-2 text-left font-medium">材料</th>
            <th className="px-3 py-2 text-right font-medium">発注数量</th>
            <th className="px-3 py-2 text-right font-medium">単価</th>
            <th className="px-3 py-2 text-right font-medium">金額</th>
            <th className="px-3 py-2 text-left font-medium">納入予定日</th>
            <th className="px-3 py-2 text-right font-medium">入荷済</th>
            <th className="px-3 py-2 text-right font-medium">発注残</th>
            <th className="w-28 px-3 py-2 text-right font-medium">入荷</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map(({ line: l, got, remaining, overdue }, i) => {
            const material = db.materials.find((m) => m.id === l.materialId);
            const unit = nameById(db.units, material?.unitId);
            return (
              <tr key={l.id} className="align-top">
                <td className="num px-3 py-2 text-muted-foreground">{i + 1}</td>
                <td className="px-3 py-2">
                  {material ? (
                    <Link href={`/masters/materials/${material.id}`} className="hover:text-primary hover:underline">
                      {material.name}
                    </Link>
                  ) : (
                    "—"
                  )}
                  <p className="num text-xs text-muted-foreground">
                    {material?.code}
                    {material?.spec && `・${material.spec}`}
                  </p>
                  {l.note && <p className="text-xs text-muted-foreground">{l.note}</p>}
                </td>
                <td className="num px-3 py-2 text-right whitespace-nowrap">{formatQty(l.quantity, unit)}</td>
                <td className="num px-3 py-2 text-right whitespace-nowrap">{formatYen(l.unitPrice)}</td>
                <td className="num px-3 py-2 text-right whitespace-nowrap">{formatYen(lineAmount(l.quantity, l.unitPrice))}</td>
                <td className={cn("num px-3 py-2 whitespace-nowrap", overdue && "font-medium text-red-700")}>
                  {formatDate(l.dueDate)}
                  {overdue && <span className="ml-1 text-[11px]">遅れ</span>}
                </td>
                <td className="num px-3 py-2 text-right whitespace-nowrap">{got ? formatQty(got, unit) : "—"}</td>
                <td className={cn("num px-3 py-2 text-right whitespace-nowrap", ordered && remaining > 0 && "font-medium")}>
                  {po.state === "cancelled" || po.state === "draft" ? "—" : remaining > 0 ? formatQty(remaining, unit) : <span className="text-emerald-700">完納</span>}
                </td>
                <td className="px-3 py-1.5 text-right">
                  {ordered && remaining > 0 && (
                    <Button type="button" size="xs" variant="outline" onClick={() => setReceiving(l)} aria-label={`${material?.name ?? ""}の入荷を登録`}>
                      <PackageCheck className="size-3.5" />
                      入荷
                    </Button>
                  )}
                  {po.state === "draft" && <span className="text-[11px] text-muted-foreground">発注後に登録</span>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {receiving && <ReceiveDialog po={po} line={receiving} onClose={() => setReceiving(null)} />}
    </section>
  );
}

function ReceiptsTable({ receipts }: { receipts: Receipt[] }) {
  const db = useDbStore((s) => s.db);
  const run = useRun();
  const confirm = useConfirm();
  if (receipts.length === 0) {
    return (
      <section className="rounded-lg border bg-card">
        <EmptyState compact title="入荷の記録はまだありません" description="明細・入荷タブの「入荷」から登録します。" />
      </section>
    );
  }
  const cancel = async (r: Receipt) => {
    const unit = unitOf(db, r.materialId);
    const reason = await confirm({
      title: "入荷を取り消しますか？",
      description: `${r.number}（${nameById(db.materials, r.materialId)} ${formatQty(r.quantity, unit)}）を取り消します。材料の在庫からこの数量を差し引き、発注残に戻します。`,
      reason: { label: "取消理由", placeholder: "例：数量の入力誤り" },
      confirmLabel: "取り消す",
      destructive: true,
    });
    if (reason === false) return;
    const result = run(cancelReceipt, { id: r.id, reason });
    if (result.ok) toast.success(`入荷 ${r.number} を取り消しました`);
    else toast.error(result.error);
  };
  return (
    <section aria-label="入荷の記録" className="overflow-x-auto rounded-lg border bg-card">
      <table className="w-full min-w-[880px] text-sm">
        <thead className="bg-muted/60 text-xs text-muted-foreground">
          <tr>
            <th className="px-3 py-2 text-left font-medium">入荷番号</th>
            <th className="px-3 py-2 text-left font-medium">入荷日</th>
            <th className="px-3 py-2 text-left font-medium">材料</th>
            <th className="px-3 py-2 text-right font-medium">数量</th>
            <th className="px-3 py-2 text-right font-medium">金額</th>
            <th className="px-3 py-2 text-left font-medium">入荷場所</th>
            <th className="px-3 py-2 text-left font-medium">登録</th>
            <th className="w-24 px-3 py-2" aria-label="操作" />
          </tr>
        </thead>
        <tbody className="divide-y">
          {receipts.map((r) => (
            <tr key={r.id} className={cn("align-top", r.cancelled && "text-muted-foreground")}>
              <td className="num px-3 py-2 font-medium">
                {r.number}
                {r.cancelled && <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-[11px] font-normal">取消</span>}
              </td>
              <td className="num px-3 py-2">{formatDate(r.date)}</td>
              <td className="px-3 py-2">
                {nameById(db.materials, r.materialId)}
                {r.note && <p className="text-xs text-muted-foreground">{r.note}</p>}
              </td>
              <td className={cn("num px-3 py-2 text-right whitespace-nowrap", r.cancelled && "line-through")}>{formatQty(r.quantity, unitOf(db, r.materialId))}</td>
              <td className={cn("num px-3 py-2 text-right whitespace-nowrap", r.cancelled && "line-through")}>{formatYen(lineAmount(r.quantity, r.unitPrice))}</td>
              <td className="px-3 py-2">{nameById(db.locations, r.locationId)}</td>
              <td className="px-3 py-2 text-xs text-muted-foreground">
                <span className="num">{formatDateTime(r.createdAt)}</span>
                <br />
                {nameById(db.employees, r.receivedBy)}
              </td>
              <td className="px-3 py-1.5 text-right">
                {!r.cancelled && (
                  <Button type="button" size="xs" variant="ghost" onClick={() => void cancel(r)} aria-label={`入荷 ${r.number} を取り消す`}>
                    <Undo2 className="size-3.5" />
                    取消
                  </Button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

/* ───────── 操作 ───────── */

function PurchaseOrderActions({ po, receivedAny, fullyReceived }: { po: PurchaseOrder; receivedAny: boolean; fullyReceived: boolean }) {
  const run = useRun();
  const router = useRouter();
  const confirm = useConfirm();
  const supplierName = useDb((db) => nameById(db.suppliers, po.supplierId));

  const issue = async () => {
    const ok = await confirm({
      title: "発注済みにしますか？",
      description: `${po.number} を ${supplierName} への発注済みにします。注文書を印刷して仕入先に送ってください。`,
      confirmLabel: "発注する",
    });
    if (!ok) return;
    const result = run(issuePurchaseOrder, { id: po.id });
    if (result.ok) toast.success(`発注 ${po.number} を発注済みにしました`);
    else toast.error(result.error);
  };

  const cancel = async () => {
    const reason = await confirm({
      title: "発注を取り消しますか？",
      description: `${po.number} を取り消します。発注残から外れ、入荷を登録できなくなります。取り消した記録は残ります。`,
      reason: { label: "取消理由", placeholder: "例：仕入先の欠品により別の仕入先に手配" },
      confirmLabel: "取り消す",
      destructive: true,
    });
    if (reason === false) return;
    const result = run(cancelPurchaseOrder, { id: po.id, reason });
    if (result.ok) toast.success(`発注 ${po.number} を取り消しました`);
    else toast.error(result.error);
  };

  const remove = async () => {
    const ok = await confirm({
      title: "発注を削除しますか？",
      description: `作成中の ${po.number} を削除します。元に戻せません（発注番号は欠番になります）。`,
      confirmLabel: "削除する",
      destructive: true,
    });
    if (!ok) return;
    const result = run(deletePurchaseOrder, { id: po.id });
    if (!result.ok) {
      toast.error(result.error);
      return;
    }
    toast.success(`発注 ${po.number} を削除しました`);
    router.push("/purchasing");
  };

  const editable = po.state !== "cancelled" && !fullyReceived;
  return (
    <>
      {po.state === "draft" && (
        <Button size="sm" onClick={() => void issue()}>
          <Send className="size-3.5" />
          発注する
        </Button>
      )}
      {editable && (
        <Button asChild variant="outline" size="sm">
          <Link href={`/purchasing/${po.id}/edit`}>
            <Pencil className="size-3.5" />
            変更
          </Link>
        </Button>
      )}
      {po.state !== "cancelled" && (
        <Button asChild variant="outline" size="sm">
          <Link href={`/print/purchase-order/${po.id}`}>
            <Printer className="size-3.5" />
            注文書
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
          {po.state !== "cancelled" && (
            <>
              <DropdownMenuItem onSelect={() => void saveDocumentPdf("purchase-order", po.id)}>
                <FileDown className="size-4" />
                注文書をPDFで保存
              </DropdownMenuItem>
              <DropdownMenuSeparator />
            </>
          )}
          <DropdownMenuItem asChild>
            <Link href={`/purchasing/new?copy=${po.id}`}>
              <Copy className="size-4" />
              複製して新規作成
            </Link>
          </DropdownMenuItem>
          {po.state !== "cancelled" && (
            <>
              <DropdownMenuSeparator />
              {po.state === "draft" ? (
                <DropdownMenuItem variant="destructive" onSelect={() => void remove()}>
                  <Trash2 className="size-4" />
                  削除
                </DropdownMenuItem>
              ) : (
                <DropdownMenuItem
                  variant="destructive"
                  disabled={receivedAny}
                  onSelect={() => void cancel()}
                  title={receivedAny ? "入荷済みの明細がある発注は取り消せません" : undefined}
                >
                  <Ban className="size-4" />
                  発注を取り消す
                  {receivedAny && <span className="ml-auto text-[10px]">入荷あり</span>}
                </DropdownMenuItem>
              )}
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </>
  );
}
