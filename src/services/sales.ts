import { calcDocumentTotals } from "@/lib/calculations/documents";
import { roundQty } from "@/lib/calculations/money";
import { addDaysISO } from "@/lib/dates";
import { formatDate, formatNumber, formatQty, formatYen } from "@/lib/formatting";
import { nextNumber } from "@/lib/numbering";
import { labelsOf, QUOTATION_STATUS } from "@/lib/status";
import {
  convertQuotationSchema,
  quotationSchema,
  salesOrderSchema,
  type ConvertQuotationInput,
  type QuotationInput,
  type QuotationLineInput,
  type SalesOrderInput,
  type SalesOrderLineInput,
} from "@/lib/validation/sales";
import { freeStockOf } from "@/selectors/inventory";
import { lineFulfillment, shippedQtyOfLine, soldQtyOfLine } from "@/selectors/sales";
import type { ID, ISODate } from "@/types/common";
import type { Database } from "@/types/database";
import type { FieldChange, Quotation, QuotationLine, QuotationStatus, SalesOrder, SalesOrderLine } from "@/types/transactions";
import {
  DomainError,
  diffFields,
  ensure,
  ensurePositive,
  ensureRef,
  ensureUnitQuantity,
  getOrThrow,
  newAudited,
  parseInput,
  todayOf,
  touch,
  writeAudit,
  type Service,
  type ServiceContext,
} from "./core";

export type { ConvertQuotationInput, QuotationInput, QuotationLineInput, SalesOrderInput, SalesOrderLineInput };

export const QUOTATION_STATUS_LABEL = labelsOf(QUOTATION_STATUS);

function dateOf(iso: ISODate): Date {
  return new Date(`${iso}T00:00:00`);
}

function productName(db: Database, productId: ID): string {
  const p = db.products.find((x) => x.id === productId);
  return p ? `${p.name} ${p.code}` : "";
}

function nameOf(items: readonly { id: ID; name: string }[], id: ID | null | undefined): string {
  return id ? (items.find((i) => i.id === id)?.name ?? "") : "";
}

/** 顧客・担当者・製品が選べるものか（更新では、前から選ばれていたものは無効になっていてもよい） */
function checkCustomer(db: Database, customerId: ID, keep: ID | undefined, doing: string): void {
  ensureRef(db.customers, customerId, "顧客", "customerId", keep, (name) => `${name} は取引停止中のため${doing}できません`);
}

function checkLineProducts(db: Database, lines: readonly { productId: ID; quantity: number }[], keep: ReadonlySet<ID>, qtyLabel: string): void {
  lines.forEach((line, i) => {
    const n = i + 1;
    ensureRef(db.products, line.productId, `${n}行目の製品`, `lines.${i}.productId`, keep, (name) => `${n}行目の製品「${name}」は無効（廃番）のため選べません`);
    const product = db.products.find((p) => p.id === line.productId)!;
    ensureUnitQuantity(db, product.unitId, line.quantity, `${n}行目の${qtyLabel}`, `lines.${i}.quantity`);
  });
}

/** 明細の数量・単価の変更を、操作ログ用に書き出す */
function lineChanges(
  db: Database,
  before: readonly { id: ID; productId: ID; itemName: string; quantity: number; unitPrice: number }[],
  after: readonly { id: ID; productId: ID; itemName: string; quantity: number; unitPrice: number }[],
): FieldChange[] {
  const changes: FieldChange[] = [];
  for (const a of after) {
    const b = before.find((x) => x.id === a.id);
    if (!b) {
      changes.push({ label: "明細追加", before: "", after: `${a.itemName || productName(db, a.productId)} × ${formatNumber(a.quantity, 3)}` });
      continue;
    }
    const name = b.itemName;
    if (b.productId !== a.productId) changes.push({ label: `${name} 製品`, before: productName(db, b.productId), after: productName(db, a.productId) });
    if (b.quantity !== a.quantity) changes.push({ label: `${name} 数量`, before: formatNumber(b.quantity, 3), after: formatNumber(a.quantity, 3) });
    if (b.unitPrice !== a.unitPrice) changes.push({ label: `${name} 単価`, before: formatYen(b.unitPrice), after: formatYen(a.unitPrice) });
  }
  for (const b of before) {
    if (!after.some((a) => a.id === b.id)) changes.push({ label: "明細削除", before: `${b.itemName} × ${formatNumber(b.quantity, 3)}`, after: "" });
  }
  return changes;
}

/* ───────── 見積 ───────── */

function validateQuotation(db: Database, v: QuotationInput, current?: Quotation): void {
  checkCustomer(db, v.customerId, current?.customerId, current ? "見積を変更" : "見積を作成");
  ensureRef(db.employees, v.salesRepId, "担当営業", "salesRepId", current?.salesRepId);
  checkLineProducts(db, v.lines, new Set(current?.lines.map((l) => l.productId)), "数量");
}

function toQuotationLines(db: Database, lines: readonly QuotationLineInput[], ctx: ServiceContext, existing: readonly QuotationLine[] = []): QuotationLine[] {
  return lines.map((l) => ({
    // 既存の明細の ID だけを引き継ぐ（他の伝票の ID が紛れ込んでも新しい行として扱う）
    id: l.id && existing.some((e) => e.id === l.id) ? l.id : ctx.newId(),
    productId: l.productId,
    itemName: l.itemName || productName(db, l.productId),
    quantity: roundQty(l.quantity),
    unitPrice: l.unitPrice,
    unitCost: l.unitCost,
    note: l.note,
  }));
}

export interface CreateQuotationOptions {
  /** 登録と同時に提出済みにする */
  status?: "draft" | "submitted";
  /** 既存の見積を元に作るとき、その見積 */
  copiedFromId?: ID | null;
}

export const createQuotation: Service<QuotationInput & CreateQuotationOptions, ID> = (db, input, ctx) => {
  const v = parseInput(quotationSchema, input);
  validateQuotation(db, v);
  const source = input.copiedFromId ? getOrThrow(db.quotations, input.copiedFromId, "複製元の見積") : null;
  const id = ctx.newId();
  const number = nextNumber(db.counters, "quotation", dateOf(v.issueDate));
  const status = input.status ?? "draft";
  const quotation: Quotation = {
    ...newAudited(ctx, id),
    number,
    customerId: v.customerId,
    subject: v.subject,
    salesRepId: v.salesRepId,
    issueDate: v.issueDate,
    validUntil: v.validUntil,
    deliveryTerms: v.deliveryTerms,
    deliveryPlace: v.deliveryPlace,
    paymentTerms: v.paymentTerms,
    taxRate: db.settings.taxRate,
    lines: toQuotationLines(db, v.lines, ctx),
    status,
    lostReason: "",
    orderId: null,
    copiedFromId: source?.id ?? null,
    note: v.note,
  };
  db.quotations.push(quotation);
  writeAudit(db, ctx, {
    entityType: "quotation",
    entityId: id,
    entityLabel: number,
    action: "登録",
    summary: `${source ? `${source.number} を元に` : ""}見積を登録${status === "submitted" ? "し、提出済みにしました" : ""}（${quotation.subject}）`,
  });
  return id;
};

export const updateQuotation: Service<QuotationInput & { id: ID }, void> = (db, input, ctx) => {
  const q = getOrThrow(db.quotations, input.id, "見積");
  ensure(q.status !== "won", "受注に変換した見積は編集できません");
  ensure(q.status !== "lost", "失注した見積は編集できません。必要な場合は商談を再開するか、複製して新しい見積を作成してください");
  const v = parseInput(quotationSchema, input);
  validateQuotation(db, v, q);
  const before = { ...q, customer: nameOf(db.customers, q.customerId), salesRep: nameOf(db.employees, q.salesRepId) };
  const beforeTotal = calcDocumentTotals(q.lines, q.taxRate, db.settings.taxRounding).subtotal;
  const nextLines = toQuotationLines(db, v.lines, ctx, q.lines);
  const changes = lineChanges(db, q.lines, nextLines);
  Object.assign(q, {
    customerId: v.customerId,
    subject: v.subject,
    salesRepId: v.salesRepId,
    issueDate: v.issueDate,
    validUntil: v.validUntil,
    deliveryTerms: v.deliveryTerms,
    deliveryPlace: v.deliveryPlace,
    paymentTerms: v.paymentTerms,
    lines: nextLines,
    note: v.note,
  });
  // 期限切れの見積の期限を延ばしたら、商談中に戻す
  const reopened = q.status === "expired" && q.validUntil >= todayOf(ctx);
  if (reopened) q.status = "negotiating";
  touch(q, ctx);
  const after = { ...q, customer: nameOf(db.customers, q.customerId), salesRep: nameOf(db.employees, q.salesRepId) };
  changes.unshift(
    ...diffFields(before, after, {
      customer: "顧客",
      subject: "件名",
      salesRep: "担当営業",
      issueDate: "見積日",
      validUntil: "有効期限",
      deliveryTerms: "納期条件",
      deliveryPlace: "受渡場所",
      paymentTerms: "支払条件",
      note: "備考",
    }),
  );
  const afterTotal = calcDocumentTotals(q.lines, q.taxRate, db.settings.taxRounding).subtotal;
  if (beforeTotal !== afterTotal) changes.push({ label: "合計金額（税抜）", before: formatYen(beforeTotal), after: formatYen(afterTotal) });
  if (reopened) changes.push({ label: "ステータス", before: QUOTATION_STATUS_LABEL.expired, after: QUOTATION_STATUS_LABEL.negotiating });
  writeAudit(db, ctx, {
    entityType: "quotation",
    entityId: q.id,
    entityLabel: q.number,
    action: "更新",
    summary: changes.length ? `見積を更新（${changes.length}項目）${reopened ? "・有効期限を延ばして商談中に戻しました" : ""}` : "見積を保存（変更なし）",
    changes,
  });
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
  // 有効期限を過ぎた見積は、提出済み・商談中に戻しても次に開いたときに期限切れになるため止める
  if ((input.status === "submitted" || input.status === "negotiating") && q.validUntil < todayOf(ctx)) {
    throw new DomainError(
      q.status === "lost"
        ? `有効期限（${formatDate(q.validUntil)}）を過ぎているため、商談を再開できません。「複製」で新しい見積を作成してください`
        : `有効期限（${formatDate(q.validUntil)}）を過ぎています。「編集」で有効期限を延ばしてください`,
    );
  }
  if (input.status === "lost") ensure((input.lostReason ?? "").trim().length > 0, "失注理由を入力してください", "lostReason");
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

/** 見積をそのまま複製して作成中の見積にする（見積日は今日、有効期限は30日後） */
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

/** 前から選ばれていて、無効になっていても残してよいもの */
interface KeepRefs {
  customerId?: ID;
  salesRepId?: ID | null;
  productionManagerId?: ID | null;
  productIds?: ReadonlySet<ID>;
}

function validateOrder(db: Database, v: SalesOrderInput, keep: KeepRefs, doing: string): void {
  checkCustomer(db, v.customerId, keep.customerId, doing);
  ensureRef(db.employees, v.salesRepId, "営業担当", "salesRepId", keep.salesRepId);
  ensureRef(db.employees, v.productionManagerId, "生産担当", "productionManagerId", keep.productionManagerId);
  checkLineProducts(db, v.lines, keep.productIds ?? new Set(), "受注数量");
}

/** 与信限度額を超えて登録したときの、操作ログへの添え書き */
function creditNote(creditOver: number | undefined): string {
  return creditOver && creditOver > 0 ? `・与信限度額を ${formatYen(creditOver)} 超えて登録` : "";
}

function insertOrder(db: Database, ctx: ServiceContext, v: SalesOrderInput, quotationId: ID | null, quotationLineIds: (ID | null)[]): SalesOrder {
  const id = ctx.newId();
  const order: SalesOrder = {
    ...newAudited(ctx, id),
    number: nextNumber(db.counters, "salesOrder", dateOf(v.orderDate)),
    customerId: v.customerId,
    quotationId,
    customerPoNumber: v.customerPoNumber,
    orderDate: v.orderDate,
    salesRepId: v.salesRepId,
    productionManagerId: v.productionManagerId,
    deliveryPlace: v.deliveryPlace,
    taxRate: db.settings.taxRate,
    lines: v.lines.map((l, i) => ({
      id: ctx.newId(),
      productId: l.productId,
      itemName: l.itemName || productName(db, l.productId),
      quantity: roundQty(l.quantity),
      unitPrice: l.unitPrice,
      unitCost: l.unitCost,
      requestedDate: l.requestedDate,
      confirmedDate: l.confirmedDate,
      allocatedQty: 0,
      quotationLineId: quotationLineIds[i] ?? null,
      note: l.note,
    })),
    cancelled: false,
    cancelReason: "",
    note: v.note,
  };
  db.salesOrders.push(order);
  return order;
}

export interface CreditAcknowledgement {
  /** 与信限度額を超えた額（利用者が承知のうえで登録したとき。操作ログに残す） */
  creditOver?: number;
}

export const createSalesOrder: Service<SalesOrderInput & CreditAcknowledgement, ID> = (db, input, ctx) => {
  const v = parseInput(salesOrderSchema, input);
  validateOrder(db, v, {}, "受注");
  const order = insertOrder(db, ctx, v, null, []);
  writeAudit(db, ctx, { entityType: "salesOrder", entityId: order.id, entityLabel: order.number, action: "登録", summary: `受注を登録${creditNote(input.creditOver)}` });
  return order.id;
};

export const convertQuotationToOrder: Service<ConvertQuotationInput & CreditAcknowledgement, ID> = (db, input, ctx) => {
  const c = parseInput(convertQuotationSchema, input);
  const q = getOrThrow(db.quotations, c.quotationId, "見積");
  ensure(!q.orderId, `この見積はすでに受注に変換されています`);
  ensure(
    q.status === "submitted" || q.status === "negotiating",
    `「${QUOTATION_STATUS_LABEL[q.status]}」の見積は受注に変換できません（提出済み・商談中のみ）`,
  );
  const dates = new Map(c.lines.map((l) => [l.quotationLineId, l]));
  const v = parseInput(salesOrderSchema, {
    customerId: q.customerId,
    customerPoNumber: c.customerPoNumber,
    orderDate: c.orderDate,
    salesRepId: q.salesRepId,
    productionManagerId: c.productionManagerId,
    deliveryPlace: c.deliveryPlace || q.deliveryPlace,
    note: c.note,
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
  } satisfies SalesOrderInput);
  // 見積の担当営業が退職などで無効になっていても、変換はそのまま引き継ぐ
  validateOrder(db, v, { salesRepId: q.salesRepId }, "受注");
  const order = insertOrder(
    db,
    ctx,
    v,
    q.id,
    q.lines.map((l) => l.id),
  );
  q.status = "won";
  q.orderId = order.id;
  touch(q, ctx);
  writeAudit(db, ctx, { entityType: "quotation", entityId: q.id, entityLabel: q.number, action: "受注変換", summary: `受注 ${order.number} に変換` });
  writeAudit(db, ctx, {
    entityType: "salesOrder",
    entityId: order.id,
    entityLabel: order.number,
    action: "登録",
    summary: `見積 ${q.number} から受注を登録${creditNote(input.creditOver)}`,
  });
  return order.id;
};

export const updateSalesOrder: Service<SalesOrderInput & { id: ID } & CreditAcknowledgement, void> = (db, input, ctx) => {
  const order = getOrThrow(db.salesOrders, input.id, "受注");
  ensure(!order.cancelled, "取り消した受注は編集できません");
  const v = parseInput(salesOrderSchema, input);
  validateOrder(
    db,
    v,
    { customerId: order.customerId, salesRepId: order.salesRepId, productionManagerId: order.productionManagerId, productIds: new Set(order.lines.map((l) => l.productId)) },
    "受注を変更",
  );
  ensure(v.customerId === order.customerId || order.lines.every((l) => shippedQtyOfLine(db, l.id) === 0), "出荷済みの受注は顧客を変更できません", "customerId");

  const named = (o: SalesOrder | SalesOrderInput) => ({
    ...o,
    customer: nameOf(db.customers, o.customerId),
    salesRep: nameOf(db.employees, o.salesRepId),
    productionManager: nameOf(db.employees, o.productionManagerId),
  });
  const changes: FieldChange[] = diffFields(named(order), named({ ...order, ...v }), {
    customer: "顧客",
    customerPoNumber: "客先注文番号",
    orderDate: "受注日",
    salesRep: "営業担当",
    productionManager: "生産担当",
    deliveryPlace: "納入先",
    note: "備考",
  });

  const nextLines: SalesOrderLine[] = [];
  v.lines.forEach((li, i) => {
    const existing = li.id ? order.lines.find((l) => l.id === li.id) : undefined;
    if (!existing) {
      nextLines.push({
        id: ctx.newId(),
        productId: li.productId,
        itemName: li.itemName || productName(db, li.productId),
        quantity: roundQty(li.quantity),
        unitPrice: li.unitPrice,
        unitCost: li.unitCost,
        requestedDate: li.requestedDate,
        confirmedDate: li.confirmedDate,
        allocatedQty: 0,
        quotationLineId: null,
        note: li.note,
      });
      changes.push({ label: "明細追加", before: "", after: `${productName(db, li.productId)} × ${formatNumber(li.quantity, 3)}` });
      return;
    }
    const f = lineFulfillment(db, existing);
    const name = existing.itemName;
    const hasActivity = f.shippedQty > 0 || existing.allocatedQty > 0 || db.productionOrders.some((p) => p.salesOrderLineId === existing.id && p.status !== "cancelled");
    if (li.productId !== existing.productId) ensure(!hasActivity, `「${name}」は引当・生産・出荷が始まっているため製品を変更できません`, `lines.${i}.productId`);
    const minQty = roundQty(f.shippedQty + existing.allocatedQty);
    ensure(li.quantity >= minQty - 1e-9, `「${name}」の受注数量は、出荷済数と引当数の合計（${formatNumber(minQty, 3)}）以上にしてください`, `lines.${i}.quantity`);
    ensure(!(soldQtyOfLine(db, existing.id) > 0 && existing.unitPrice !== li.unitPrice), `「${name}」は売上計上済みのため単価を変更できません`, `lines.${i}.unitPrice`);
    if (existing.productId !== li.productId) changes.push({ label: `${name} 製品`, before: productName(db, existing.productId), after: productName(db, li.productId) });
    if (existing.quantity !== li.quantity) changes.push({ label: `${name} 数量`, before: formatNumber(existing.quantity, 3), after: formatNumber(li.quantity, 3) });
    if (existing.unitPrice !== li.unitPrice) changes.push({ label: `${name} 単価`, before: formatYen(existing.unitPrice), after: formatYen(li.unitPrice) });
    if (existing.confirmedDate !== li.confirmedDate) changes.push({ label: `${name} 確定納期`, before: formatDate(existing.confirmedDate), after: formatDate(li.confirmedDate) });
    if (existing.requestedDate !== li.requestedDate) changes.push({ label: `${name} 希望納期`, before: formatDate(existing.requestedDate), after: formatDate(li.requestedDate) });
    nextLines.push({
      ...existing,
      productId: li.productId,
      itemName: li.itemName || productName(db, li.productId),
      quantity: roundQty(li.quantity),
      unitPrice: li.unitPrice,
      unitCost: li.unitCost,
      requestedDate: li.requestedDate,
      confirmedDate: li.confirmedDate,
      note: li.note,
    });
  });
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
    customerId: v.customerId,
    customerPoNumber: v.customerPoNumber,
    orderDate: v.orderDate,
    salesRepId: v.salesRepId,
    productionManagerId: v.productionManagerId,
    deliveryPlace: v.deliveryPlace,
    note: v.note,
    lines: nextLines,
  });
  touch(order, ctx);
  writeAudit(db, ctx, {
    entityType: "salesOrder",
    entityId: order.id,
    entityLabel: order.number,
    action: "変更",
    summary: (changes.length ? `受注を変更（${changes.length}項目）` : "受注を保存（変更なし）") + creditNote(input.creditOver),
    changes,
  });
};

export const cancelSalesOrder: Service<{ id: ID; reason: string }, void> = (db, input, ctx) => {
  const order = getOrThrow(db.salesOrders, input.id, "受注");
  ensure(!order.cancelled, "この受注はすでに取り消されています");
  ensure(input.reason.trim().length > 0, "取消理由を入力してください", "reason");
  ensure(order.lines.every((l) => shippedQtyOfLine(db, l.id) === 0), "出荷済みの明細がある受注は取り消せません");
  const productions = db.productionOrders.filter((p) => p.salesOrderId === order.id && p.status !== "cancelled" && p.status !== "completed");
  const active = productions.filter((p) => p.status !== "planned");
  ensure(active.length === 0, `生産中の指示（${active.map((p) => p.number).join("、")}）があります。先に生産指示を中断・取消してください`);
  for (const p of productions) {
    p.status = "cancelled";
    touch(p, ctx);
    writeAudit(db, ctx, { entityType: "productionOrder", entityId: p.id, entityLabel: p.number, action: "取消", summary: `受注 ${order.number} の取消により、計画中の指示を取消` });
  }
  const shipments = db.shipments.filter((s) => s.salesOrderId === order.id && s.state === "planned");
  for (const s of shipments) {
    s.state = "cancelled";
    touch(s, ctx);
    writeAudit(db, ctx, { entityType: "shipment", entityId: s.id, entityLabel: s.number, action: "取消", summary: `受注 ${order.number} の取消により、出荷予定を取消` });
  }
  const released = order.lines.filter((l) => l.allocatedQty > 0).length;
  for (const l of order.lines) l.allocatedQty = 0;
  order.cancelled = true;
  order.cancelReason = input.reason.trim();
  touch(order, ctx);
  const extra = [
    released ? `引当を解除（${released}明細）` : "",
    productions.length ? `計画中の生産指示 ${productions.length}件を取消` : "",
    shipments.length ? `出荷予定 ${shipments.length}件を取消` : "",
  ].filter(Boolean);
  writeAudit(db, ctx, {
    entityType: "salesOrder",
    entityId: order.id,
    entityLabel: order.number,
    action: "取消",
    summary: `受注を取消（${order.cancelReason}）${extra.length ? `・${extra.join("・")}` : ""}`,
  });
};

/**
 * 受注を削除する（入力の誤りなど、まだ何も手配していない受注だけ）。
 * 見積から変換した受注なら、見積を商談中に戻す。取り消した受注は記録として残すため削除できない。
 */
export const deleteSalesOrder: Service<{ id: ID }, void> = (db, input, ctx) => {
  const order = getOrThrow(db.salesOrders, input.id, "受注");
  ensure(!order.cancelled, "取り消した受注は記録として残すため削除できません");
  ensure(order.lines.every((l) => l.allocatedQty === 0), "在庫を引き当てている受注は削除できません。引当を解除するか、受注を取り消してください");
  ensure(!db.productionOrders.some((p) => p.salesOrderId === order.id), "生産指示を作成した受注は削除できません。受注を取り消してください");
  ensure(!db.shipments.some((s) => s.salesOrderId === order.id), "出荷の記録がある受注は削除できません");
  ensure(!db.sales.some((s) => s.salesOrderId === order.id), "売上の記録がある受注は削除できません");
  const q = order.quotationId ? db.quotations.find((x) => x.id === order.quotationId && x.orderId === order.id) : undefined;
  if (q) {
    q.status = "negotiating";
    q.orderId = null;
    touch(q, ctx);
    writeAudit(db, ctx, {
      entityType: "quotation",
      entityId: q.id,
      entityLabel: q.number,
      action: "ステータス変更",
      summary: `受注 ${order.number} を削除したため、商談中に戻しました`,
      changes: [{ label: "ステータス", before: QUOTATION_STATUS_LABEL.won, after: QUOTATION_STATUS_LABEL.negotiating }],
    });
  }
  db.salesOrders.splice(db.salesOrders.indexOf(order), 1);
  writeAudit(db, ctx, {
    entityType: "salesOrder",
    entityId: order.id,
    entityLabel: order.number,
    action: "削除",
    summary: `受注を削除（${nameOf(db.customers, order.customerId)}）${q ? `・見積 ${q.number} を商談中に戻しました` : ""}`,
  });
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

function productUnit(db: Database, productId: ID): { id: ID; name: string } {
  const unitId = db.products.find((p) => p.id === productId)?.unitId ?? "";
  return { id: unitId, name: db.units.find((u) => u.id === unitId)?.name ?? "" };
}

export const allocateStock: Service<{ orderId: ID; lineId: ID; quantity: number }, void> = (db, input, ctx) => {
  const order = getOrThrow(db.salesOrders, input.orderId, "受注");
  ensure(!order.cancelled, "取り消した受注には引き当てできません");
  const line = getOrThrow(order.lines, input.lineId, "受注明細");
  ensurePositive(input.quantity, "引当数");
  const unit = productUnit(db, line.productId);
  ensureUnitQuantity(db, unit.id, input.quantity, "引当数", "quantity");
  const need = allocatableNeed(db, line);
  ensure(need > 0, "この明細は出荷残がすべて引当済みです");
  ensure(input.quantity <= need + 1e-9, `引当数は出荷残（未引当）の ${formatQty(need, unit.name)} 以下にしてください`, "quantity");
  const free = freeStockOf(db, line.productId);
  ensure(input.quantity <= free + 1e-9, `出荷可能な在庫が足りません（出荷可能数 ${formatQty(Math.max(0, free), unit.name)}）`, "quantity");
  line.allocatedQty = roundQty(line.allocatedQty + input.quantity);
  touch(order, ctx);
  writeAudit(db, ctx, { entityType: "salesOrder", entityId: order.id, entityLabel: order.number, action: "在庫引当", summary: `${line.itemName} を ${formatQty(input.quantity, unit.name)} 引当` });
};

export const releaseAllocation: Service<{ orderId: ID; lineId: ID; quantity: number }, void> = (db, input, ctx) => {
  const order = getOrThrow(db.salesOrders, input.orderId, "受注");
  const line = getOrThrow(order.lines, input.lineId, "受注明細");
  ensurePositive(input.quantity, "解除数");
  const unit = productUnit(db, line.productId);
  ensure(line.allocatedQty > 0, "この明細には引当がありません");
  ensure(input.quantity <= line.allocatedQty + 1e-9, `解除数は引当数 ${formatQty(line.allocatedQty, unit.name)} 以下にしてください`, "quantity");
  line.allocatedQty = roundQty(line.allocatedQty - input.quantity);
  touch(order, ctx);
  writeAudit(db, ctx, { entityType: "salesOrder", entityId: order.id, entityLabel: order.number, action: "引当解除", summary: `${line.itemName} の引当を ${formatQty(input.quantity, unit.name)} 解除` });
};
