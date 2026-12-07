import { roundQty } from "@/lib/calculations/money";
import { addDaysISO } from "@/lib/dates";
import { formatDate, formatNumber, formatQty, formatYen } from "@/lib/formatting";
import { nextNumber } from "@/lib/numbering";
import { freeStockOf } from "@/selectors/inventory";
import { lineFulfillment, shippedQtyOfLine, soldQtyOfLine } from "@/selectors/sales";
import type { ID, ISODate } from "@/types/common";
import type { Database } from "@/types/database";
import type { FieldChange, Quotation, QuotationLine, QuotationStatus, SalesOrder, SalesOrderLine } from "@/types/transactions";
import {
  DomainError,
  diffFields,
  ensure,
  ensureNonNegative,
  ensurePositive,
  getOrThrow,
  newAudited,
  todayOf,
  touch,
  writeAudit,
  type Service,
  type ServiceContext,
} from "./core";

export const QUOTATION_STATUS_LABEL: Record<QuotationStatus, string> = {
  draft: "作成中",
  submitted: "提出済み",
  negotiating: "商談中",
  won: "受注",
  lost: "失注",
  expired: "期限切れ",
};

function dateOf(iso: ISODate): Date {
  return new Date(`${iso}T00:00:00`);
}

function productName(db: Database, productId: ID): string {
  const p = db.products.find((x) => x.id === productId);
  return p ? `${p.name} ${p.code}` : "";
}

/* ───────── 見積 ───────── */

export interface QuotationLineInput {
  id?: ID;
  productId: ID;
  itemName: string;
  quantity: number;
  unitPrice: number;
  unitCost: number;
  note: string;
}

export interface QuotationInput {
  customerId: ID;
  subject: string;
  salesRepId: ID | null;
  issueDate: ISODate;
  validUntil: ISODate;
  deliveryTerms: string;
  deliveryPlace: string;
  paymentTerms: string;
  lines: QuotationLineInput[];
  note: string;
}

function validateQuotation(db: Database, input: QuotationInput): void {
  const customer = getOrThrow(db.customers, input.customerId, "顧客");
  ensure(customer.active, `${customer.name} は取引停止中のため見積を作成できません`);
  ensure(input.subject.trim().length > 0, "件名を入力してください");
  ensure(input.validUntil >= input.issueDate, "有効期限は見積日以降の日付にしてください");
  ensure(input.lines.length > 0, "明細を1行以上入力してください");
  input.lines.forEach((line, i) => {
    const n = i + 1;
    getOrThrow(db.products, line.productId, `${n}行目の製品`);
    ensurePositive(line.quantity, `${n}行目の数量`);
    ensureNonNegative(line.unitPrice, `${n}行目の単価`);
    ensureNonNegative(line.unitCost, `${n}行目の原価`);
  });
}

function toQuotationLines(db: Database, lines: QuotationLineInput[], ctx: ServiceContext): QuotationLine[] {
  return lines.map((l) => ({
    id: l.id ?? ctx.newId(),
    productId: l.productId,
    itemName: l.itemName.trim() || productName(db, l.productId),
    quantity: roundQty(l.quantity),
    unitPrice: l.unitPrice,
    unitCost: l.unitCost,
    note: l.note.trim(),
  }));
}

export const createQuotation: Service<QuotationInput & { status?: "draft" | "submitted" }, ID> = (db, input, ctx) => {
  validateQuotation(db, input);
  const id = ctx.newId();
  const number = nextNumber(db.counters, "quotation", dateOf(input.issueDate));
  const quotation: Quotation = {
    ...newAudited(ctx, id),
    number,
    customerId: input.customerId,
    subject: input.subject.trim(),
    salesRepId: input.salesRepId,
    issueDate: input.issueDate,
    validUntil: input.validUntil,
    deliveryTerms: input.deliveryTerms.trim(),
    deliveryPlace: input.deliveryPlace.trim(),
    paymentTerms: input.paymentTerms.trim(),
    taxRate: db.settings.taxRate,
    lines: toQuotationLines(db, input.lines, ctx),
    status: input.status ?? "draft",
    lostReason: "",
    orderId: null,
    copiedFromId: null,
    note: input.note.trim(),
  };
  db.quotations.push(quotation);
  writeAudit(db, ctx, { entityType: "quotation", entityId: id, entityLabel: number, action: "登録", summary: `見積を登録（${quotation.subject}）` });
  return id;
};

export const updateQuotation: Service<QuotationInput & { id: ID }, void> = (db, input, ctx) => {
  const q = getOrThrow(db.quotations, input.id, "見積");
  ensure(q.status !== "won", "受注に変換した見積は編集できません");
  ensure(q.status !== "lost", "失注した見積は編集できません。必要な場合はステータスを商談中に戻してください");
  validateQuotation(db, input);
  const before = { ...q };
  const lineCountBefore = q.lines.length;
  Object.assign(q, {
    customerId: input.customerId,
    subject: input.subject.trim(),
    salesRepId: input.salesRepId,
    issueDate: input.issueDate,
    validUntil: input.validUntil,
    deliveryTerms: input.deliveryTerms.trim(),
    deliveryPlace: input.deliveryPlace.trim(),
    paymentTerms: input.paymentTerms.trim(),
    lines: toQuotationLines(db, input.lines, ctx),
    note: input.note.trim(),
  });
  // 期限切れの見積の期限を延ばしたら、商談中に戻す
  if (q.status === "expired" && q.validUntil >= todayOf(ctx)) q.status = "negotiating";
  touch(q, ctx);
  const changes = diffFields(before, q, { subject: "件名", issueDate: "見積日", validUntil: "有効期限", deliveryTerms: "納期条件" });
  if (lineCountBefore !== q.lines.length) changes.push({ label: "明細行数", before: String(lineCountBefore), after: String(q.lines.length) });
  writeAudit(db, ctx, { entityType: "quotation", entityId: q.id, entityLabel: q.number, action: "更新", summary: "見積を更新", changes });
};

const ALLOWED_TRANSITIONS: Record<QuotationStatus, QuotationStatus[]> = {
  draft: ["submitted"],
  submitted: ["draft", "negotiating", "lost", "expired"],
  negotiating: ["submitted", "lost", "expired"],
  expired: ["negotiating", "lost"],
  lost: ["negotiating"],
  won: [],
};

export function allowedQuotationTransitions(status: QuotationStatus): QuotationStatus[] {
  return ALLOWED_TRANSITIONS[status];
}

export const changeQuotationStatus: Service<{ id: ID; status: QuotationStatus; lostReason?: string }, void> = (db, input, ctx) => {
  const q = getOrThrow(db.quotations, input.id, "見積");
  ensure(input.status !== "won", "受注にするには「受注に変換」を使ってください");
  ensure(
    ALLOWED_TRANSITIONS[q.status].includes(input.status),
    `「${QUOTATION_STATUS_LABEL[q.status]}」から「${QUOTATION_STATUS_LABEL[input.status]}」には変更できません`,
  );
  if (input.status === "lost") ensure((input.lostReason ?? "").trim().length > 0, "失注理由を入力してください");
  const before = q.status;
  q.status = input.status;
  q.lostReason = input.status === "lost" ? (input.lostReason ?? "").trim() : "";
  touch(q, ctx);
  writeAudit(db, ctx, {
    entityType: "quotation",
    entityId: q.id,
    entityLabel: q.number,
    action: "ステータス変更",
    summary: `${QUOTATION_STATUS_LABEL[before]} → ${QUOTATION_STATUS_LABEL[q.status]}${q.lostReason ? `（${q.lostReason}）` : ""}`,
    changes: [{ label: "ステータス", before: QUOTATION_STATUS_LABEL[before], after: QUOTATION_STATUS_LABEL[q.status] }],
  });
};

export const duplicateQuotation: Service<{ id: ID }, ID> = (db, input, ctx) => {
  const src = getOrThrow(db.quotations, input.id, "見積");
  const today = todayOf(ctx);
  const id = ctx.newId();
  const number = nextNumber(db.counters, "quotation", dateOf(today));
  db.quotations.push({
    ...src,
    ...newAudited(ctx, id),
    number,
    issueDate: today,
    validUntil: addDaysISO(today, 30),
    lines: src.lines.map((l) => ({ ...l, id: ctx.newId() })),
    status: "draft",
    lostReason: "",
    orderId: null,
    copiedFromId: src.id,
    taxRate: db.settings.taxRate,
  });
  writeAudit(db, ctx, { entityType: "quotation", entityId: id, entityLabel: number, action: "複製", summary: `${src.number} を複製` });
  return id;
};

export const deleteQuotation: Service<{ id: ID }, void> = (db, input, ctx) => {
  const q = getOrThrow(db.quotations, input.id, "見積");
  ensure(!q.orderId, "受注に変換した見積は削除できません");
  db.quotations.splice(db.quotations.indexOf(q), 1);
  writeAudit(db, ctx, { entityType: "quotation", entityId: q.id, entityLabel: q.number, action: "削除", summary: `見積を削除（${q.subject}）` });
};

/** 有効期限を過ぎた提出済み・商談中の見積を期限切れにする（起動時に実行） */
export const expireQuotations: Service<{ today: ISODate }, number> = (db, input, ctx) => {
  let count = 0;
  for (const q of db.quotations) {
    if ((q.status === "submitted" || q.status === "negotiating") && q.validUntil < input.today) {
      q.status = "expired";
      touch(q, ctx);
      count += 1;
    }
  }
  return count;
};

/* ───────── 受注 ───────── */

export interface SalesOrderLineInput {
  id?: ID;
  productId: ID;
  itemName: string;
  quantity: number;
  unitPrice: number;
  unitCost: number;
  requestedDate: ISODate;
  confirmedDate: ISODate;
  note: string;
}

export interface SalesOrderInput {
  customerId: ID;
  customerPoNumber: string;
  orderDate: ISODate;
  salesRepId: ID | null;
  productionManagerId: ID | null;
  deliveryPlace: string;
  lines: SalesOrderLineInput[];
  note: string;
}

function validateOrder(db: Database, input: SalesOrderInput): void {
  const customer = getOrThrow(db.customers, input.customerId, "顧客");
  ensure(customer.active, `${customer.name} は取引停止中のため受注できません`);
  ensure(input.lines.length > 0, "明細を1行以上入力してください");
  input.lines.forEach((line, i) => {
    const n = i + 1;
    getOrThrow(db.products, line.productId, `${n}行目の製品`);
    ensurePositive(line.quantity, `${n}行目の受注数量`);
    ensureNonNegative(line.unitPrice, `${n}行目の受注単価`);
    ensure(line.requestedDate >= input.orderDate, `${n}行目の希望納期は受注日以降にしてください`);
    ensure(line.confirmedDate >= input.orderDate, `${n}行目の確定納期は受注日以降にしてください`);
  });
}

function insertOrder(
  db: Database,
  ctx: ServiceContext,
  input: SalesOrderInput,
  quotationId: ID | null,
  quotationLineIds: (ID | null)[],
): SalesOrder {
  const id = ctx.newId();
  const order: SalesOrder = {
    ...newAudited(ctx, id),
    number: nextNumber(db.counters, "salesOrder", dateOf(input.orderDate)),
    customerId: input.customerId,
    quotationId,
    customerPoNumber: input.customerPoNumber.trim(),
    orderDate: input.orderDate,
    salesRepId: input.salesRepId,
    productionManagerId: input.productionManagerId,
    deliveryPlace: input.deliveryPlace.trim(),
    taxRate: db.settings.taxRate,
    lines: input.lines.map((l, i) => ({
      id: ctx.newId(),
      productId: l.productId,
      itemName: l.itemName.trim() || productName(db, l.productId),
      quantity: roundQty(l.quantity),
      unitPrice: l.unitPrice,
      unitCost: l.unitCost,
      requestedDate: l.requestedDate,
      confirmedDate: l.confirmedDate,
      allocatedQty: 0,
      quotationLineId: quotationLineIds[i] ?? null,
      note: l.note.trim(),
    })),
    cancelled: false,
    cancelReason: "",
    note: input.note.trim(),
  };
  db.salesOrders.push(order);
  return order;
}

export const createSalesOrder: Service<SalesOrderInput, ID> = (db, input, ctx) => {
  validateOrder(db, input);
  const order = insertOrder(db, ctx, input, null, []);
  writeAudit(db, ctx, { entityType: "salesOrder", entityId: order.id, entityLabel: order.number, action: "登録", summary: "受注を登録" });
  return order.id;
};

export interface ConvertQuotationInput {
  quotationId: ID;
  orderDate: ISODate;
  customerPoNumber: string;
  productionManagerId: ID | null;
  deliveryPlace: string;
  lines: { quotationLineId: ID; requestedDate: ISODate; confirmedDate: ISODate }[];
  note: string;
}

export const convertQuotationToOrder: Service<ConvertQuotationInput, ID> = (db, input, ctx) => {
  const q = getOrThrow(db.quotations, input.quotationId, "見積");
  ensure(!q.orderId, `この見積はすでに受注に変換されています`);
  ensure(
    q.status === "submitted" || q.status === "negotiating",
    `「${QUOTATION_STATUS_LABEL[q.status]}」の見積は受注に変換できません（提出済み・商談中のみ）`,
  );
  const dates = new Map(input.lines.map((l) => [l.quotationLineId, l]));
  const orderInput: SalesOrderInput = {
    customerId: q.customerId,
    customerPoNumber: input.customerPoNumber,
    orderDate: input.orderDate,
    salesRepId: q.salesRepId,
    productionManagerId: input.productionManagerId,
    deliveryPlace: input.deliveryPlace || q.deliveryPlace,
    note: input.note,
    lines: q.lines.map((l) => {
      const d = dates.get(l.id);
      if (!d) throw new DomainError(`明細「${l.itemName}」の納期を入力してください`);
      return {
        productId: l.productId,
        itemName: l.itemName,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        unitCost: l.unitCost,
        requestedDate: d.requestedDate,
        confirmedDate: d.confirmedDate,
        note: l.note,
      };
    }),
  };
  validateOrder(db, orderInput);
  const order = insertOrder(db, ctx, orderInput, q.id, q.lines.map((l) => l.id));
  q.status = "won";
  q.orderId = order.id;
  touch(q, ctx);
  writeAudit(db, ctx, { entityType: "quotation", entityId: q.id, entityLabel: q.number, action: "受注変換", summary: `受注 ${order.number} に変換` });
  writeAudit(db, ctx, { entityType: "salesOrder", entityId: order.id, entityLabel: order.number, action: "登録", summary: `見積 ${q.number} から受注を登録` });
  return order.id;
};

export const updateSalesOrder: Service<SalesOrderInput & { id: ID }, void> = (db, input, ctx) => {
  const order = getOrThrow(db.salesOrders, input.id, "受注");
  ensure(!order.cancelled, "取り消した受注は編集できません");
  validateOrder(db, input);

  const changes: FieldChange[] = diffFields(
    order,
    { ...order, ...input },
    { customerPoNumber: "客先注文番号", orderDate: "受注日", deliveryPlace: "納入先", note: "備考" },
  );
  ensure(input.customerId === order.customerId || order.lines.every((l) => shippedQtyOfLine(db, l.id) === 0), "出荷済みの受注は顧客を変更できません");

  const nextLines: SalesOrderLine[] = [];
  for (const li of input.lines) {
    const existing = li.id ? order.lines.find((l) => l.id === li.id) : undefined;
    if (!existing) {
      nextLines.push({
        id: ctx.newId(),
        productId: li.productId,
        itemName: li.itemName.trim() || productName(db, li.productId),
        quantity: roundQty(li.quantity),
        unitPrice: li.unitPrice,
        unitCost: li.unitCost,
        requestedDate: li.requestedDate,
        confirmedDate: li.confirmedDate,
        allocatedQty: 0,
        quotationLineId: null,
        note: li.note.trim(),
      });
      changes.push({ label: "明細追加", before: "", after: `${productName(db, li.productId)} × ${formatNumber(li.quantity, 3)}` });
      continue;
    }
    const f = lineFulfillment(db, existing);
    const hasActivity = f.shippedQty > 0 || existing.allocatedQty > 0 || db.productionOrders.some((p) => p.salesOrderLineId === existing.id && p.status !== "cancelled");
    if (li.productId !== existing.productId) ensure(!hasActivity, `「${existing.itemName}」は引当・生産・出荷が始まっているため製品を変更できません`);
    ensure(
      li.quantity >= f.shippedQty + existing.allocatedQty,
      `「${existing.itemName}」の受注数量は、出荷済数と引当数の合計（${formatNumber(f.shippedQty + existing.allocatedQty, 3)}）以上にしてください`,
    );
    const name = existing.itemName;
    if (existing.quantity !== li.quantity) changes.push({ label: `${name} 数量`, before: formatNumber(existing.quantity, 3), after: formatNumber(li.quantity, 3) });
    if (existing.unitPrice !== li.unitPrice) changes.push({ label: `${name} 単価`, before: formatYen(existing.unitPrice), after: formatYen(li.unitPrice) });
    if (existing.confirmedDate !== li.confirmedDate) changes.push({ label: `${name} 確定納期`, before: formatDate(existing.confirmedDate), after: formatDate(li.confirmedDate) });
    if (existing.requestedDate !== li.requestedDate) changes.push({ label: `${name} 希望納期`, before: formatDate(existing.requestedDate), after: formatDate(li.requestedDate) });
    ensure(!(soldQtyOfLine(db, existing.id) > 0 && existing.unitPrice !== li.unitPrice), `「${name}」は売上計上済みのため単価を変更できません`);
    nextLines.push({
      ...existing,
      productId: li.productId,
      itemName: li.itemName.trim() || productName(db, li.productId),
      quantity: roundQty(li.quantity),
      unitPrice: li.unitPrice,
      unitCost: li.unitCost,
      requestedDate: li.requestedDate,
      confirmedDate: li.confirmedDate,
      note: li.note.trim(),
    });
  }
  for (const removed of order.lines.filter((l) => !nextLines.some((n) => n.id === l.id))) {
    const f = lineFulfillment(db, removed);
    const hasProduction = db.productionOrders.some((p) => p.salesOrderLineId === removed.id && p.status !== "cancelled");
    ensure(
      f.shippedQty === 0 && removed.allocatedQty === 0 && !hasProduction && f.soldQty === 0,
      `「${removed.itemName}」は引当・生産・出荷が始まっているため削除できません`,
    );
    ensure(!db.shipments.some((s) => s.state === "planned" && s.lines.some((l) => l.salesOrderLineId === removed.id)), `「${removed.itemName}」には出荷予定があるため削除できません`);
    changes.push({ label: "明細削除", before: `${removed.itemName} × ${formatNumber(removed.quantity, 3)}`, after: "" });
  }

  Object.assign(order, {
    customerId: input.customerId,
    customerPoNumber: input.customerPoNumber.trim(),
    orderDate: input.orderDate,
    salesRepId: input.salesRepId,
    productionManagerId: input.productionManagerId,
    deliveryPlace: input.deliveryPlace.trim(),
    note: input.note.trim(),
    lines: nextLines,
  });
  touch(order, ctx);
  writeAudit(db, ctx, { entityType: "salesOrder", entityId: order.id, entityLabel: order.number, action: "変更", summary: changes.length ? `受注を変更（${changes.length}項目）` : "受注を保存（変更なし）", changes });
};

export const cancelSalesOrder: Service<{ id: ID; reason: string }, void> = (db, input, ctx) => {
  const order = getOrThrow(db.salesOrders, input.id, "受注");
  ensure(!order.cancelled, "この受注はすでに取り消されています");
  ensure(input.reason.trim().length > 0, "取消理由を入力してください");
  ensure(order.lines.every((l) => shippedQtyOfLine(db, l.id) === 0), "出荷済みの明細がある受注は取り消せません");
  const productions = db.productionOrders.filter((p) => p.salesOrderId === order.id && p.status !== "cancelled" && p.status !== "completed");
  const active = productions.filter((p) => p.status !== "planned");
  ensure(active.length === 0, `生産中の指示（${active.map((p) => p.number).join("、")}）があります。先に生産指示を中断・取消してください`);
  for (const p of productions) {
    p.status = "cancelled";
    touch(p, ctx);
  }
  for (const s of db.shipments) {
    if (s.salesOrderId === order.id && s.state === "planned") {
      s.state = "cancelled";
      touch(s, ctx);
    }
  }
  for (const l of order.lines) l.allocatedQty = 0;
  order.cancelled = true;
  order.cancelReason = input.reason.trim();
  touch(order, ctx);
  writeAudit(db, ctx, { entityType: "salesOrder", entityId: order.id, entityLabel: order.number, action: "取消", summary: `受注を取消（${order.cancelReason}）` });
};

/** 受注明細に在庫を引き当てられる数（出荷残 − 引当済み） */
export function allocatableNeed(db: Database, line: SalesOrderLine): number {
  return Math.max(0, roundQty(line.quantity - shippedQtyOfLine(db, line.id) - line.allocatedQty));
}

/** 受注明細に在庫を引き当てる（内部用：数量はチェック済みであること） */
export function allocateToLine(db: Database, line: SalesOrderLine, maxQty: number): number {
  const qty = Math.min(maxQty, allocatableNeed(db, line), Math.max(0, freeStockOf(db, line.productId)));
  if (qty <= 0) return 0;
  line.allocatedQty = roundQty(line.allocatedQty + qty);
  return qty;
}

export const allocateStock: Service<{ orderId: ID; lineId: ID; quantity: number }, void> = (db, input, ctx) => {
  const order = getOrThrow(db.salesOrders, input.orderId, "受注");
  ensure(!order.cancelled, "取り消した受注には引き当てできません");
  const line = getOrThrow(order.lines, input.lineId, "受注明細");
  ensurePositive(input.quantity, "引当数");
  const need = allocatableNeed(db, line);
  ensure(input.quantity <= need + 1e-9, `引当数は出荷残 ${formatNumber(need, 3)} 以下にしてください`);
  const free = freeStockOf(db, line.productId);
  const unit = db.units.find((u) => u.id === db.products.find((p) => p.id === line.productId)?.unitId)?.name ?? "";
  ensure(input.quantity <= free + 1e-9, `出荷可能な在庫が足りません（出荷可能数 ${formatQty(free, unit)}）`);
  line.allocatedQty = roundQty(line.allocatedQty + input.quantity);
  touch(order, ctx);
  writeAudit(db, ctx, { entityType: "salesOrder", entityId: order.id, entityLabel: order.number, action: "在庫引当", summary: `${line.itemName} を ${formatQty(input.quantity, unit)} 引当` });
};

export const releaseAllocation: Service<{ orderId: ID; lineId: ID; quantity: number }, void> = (db, input, ctx) => {
  const order = getOrThrow(db.salesOrders, input.orderId, "受注");
  const line = getOrThrow(order.lines, input.lineId, "受注明細");
  ensurePositive(input.quantity, "解除数");
  ensure(input.quantity <= line.allocatedQty + 1e-9, `解除数は引当数 ${formatNumber(line.allocatedQty, 3)} 以下にしてください`);
  line.allocatedQty = roundQty(line.allocatedQty - input.quantity);
  touch(order, ctx);
  writeAudit(db, ctx, { entityType: "salesOrder", entityId: order.id, entityLabel: order.number, action: "引当解除", summary: `${line.itemName} の引当を ${formatNumber(input.quantity, 3)} 解除` });
};
