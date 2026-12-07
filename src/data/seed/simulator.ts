import { differenceInCalendarDays, format, parseISO } from "date-fns";
import { roundQty } from "@/lib/calculations/money";
import { countBusinessDays, toISODate } from "@/lib/dates";
import { freeStockOf, stockOf } from "@/selectors/inventory";
import { receivedQtyOfLine } from "@/selectors/purchasing";
import { lineFulfillment, shippedQtyOfLine } from "@/selectors/sales";
import { cancelInvoice, closeBilling, closingDayMatches, createInvoice, registerPayment } from "@/services/billing";
import { writeAudit } from "@/services/core";
import {
  confirmStocktake,
  createStocktake,
  postInventory,
  registerManualMovement,
  saveStocktakeCounts,
  transferInventory,
} from "@/services/inventory";
import { createProductionOrder, issueMaterials, materialRequirements, releaseProductionOrder, setProductionHold, updateProductionOrder } from "@/services/production";
import { createPurchaseOrder, receiveMaterial } from "@/services/purchasing";
import {
  allocateStock,
  cancelSalesOrder,
  changeQuotationStatus,
  convertQuotationToOrder,
  createQuotation,
  createSalesOrder,
  duplicateQuotation,
  expireQuotations,
  updateQuotation,
  updateSalesOrder,
  type QuotationInput,
} from "@/services/sales";
import { confirmSale, createShipment, shipShipment } from "@/services/shipping";
import type { ID, ISODate, TimeHM } from "@/types/common";
import type { Database } from "@/types/database";
import type { Material, Product, Supplier } from "@/types/masters";
import type { Invoice, Priority, ProductionOrder, Quotation, SalesOrder, SalesOrderLine, Shipment } from "@/types/transactions";
import { COMPANY_PROFILE } from "../masters/company";
import { CONSUMABLE_MATERIALS, PRODUCT_LOTS } from "../masters/items";
import { DEPT, STAFF } from "../masters/organization";
import { LOC, UNIT } from "../masters/settings-masters";
import { roundUpTo, SimContext } from "./context";
import { CUSTOMER_PROFILES, LOST_REASONS, PRODUCT_RETIREMENTS, REQUOTE_REASON, type CustomerProfile } from "./profiles";
import { createRandom } from "./random";
import { receiveCompletedGoods, runShopFloor } from "./shop-floor";
import { isProductionWorker, planHolidayWork, planWorkday, writeAttendance, writeTodayClockIns, type DayPlan } from "./workforce";

/* ───────── 調整用の定数 ───────── */

/** シミュレーションする月数（基準月の何か月前の1日から始めるか。最初の1か月は立ち上がり） */
const MONTHS = 13;
/** 勤怠を登録する月数（基準月を含む） */
const ATTENDANCE_MONTHS = 3;
/** 1営業日あたりの見積の件数（平均） */
const QUOTATIONS_PER_DAY = 0.72;
/** 1営業日あたりの見積なしのリピート注文の件数（平均） */
const REPEAT_ORDERS_PER_DAY = 0.24;
/** 製造一課の1日の加工能力（分） */
const MACHINING_CAPACITY_PER_DAY = 2800;
/** 月ごとの引き合いの多さ */
const SEASON: Record<number, number> = { 1: 0.95, 2: 1.0, 3: 1.2, 4: 0.95, 5: 0.9, 6: 1.05, 7: 1.05, 8: 0.75, 9: 1.15, 10: 1.05, 11: 1.0, 12: 1.0 };
/** 開始直後は受注残がないので、最初の数週間は引き合いを多めにして仕事量を立ち上げる */
const WARM_UP_DAYS = 28;
const WARM_UP_FACTOR = 2.2;
/** 初期データに残す操作履歴の営業日数 */
const AUDIT_KEEP_BUSINESS_DAYS = 40;
/** 乱数のシード */
const SEED = 20260401;

type Phase = "morning" | "sales" | "finance";
type Task = (date: ISODate) => void;

interface PurchaseNeed {
  supplier: Supplier;
  material: Material;
  quantity: number;
  due: ISODate;
  productionOrderIds: ID[];
  reason: string;
}

interface ShipPick {
  line: SalesOrderLine;
  quantity: number;
  plannedDate: ISODate;
  partial: boolean;
}

const PRIORITY_RANK: Record<Priority, number> = { urgent: 0, high: 1, normal: 2, low: 3 };

function unitStep(unitId: string): number {
  switch (unitId) {
    case UNIT.kg:
      return 10;
    case UNIT.meter:
      return 5.5;
    case UNIT.sheet:
      return 50;
    case UNIT.liter:
      return 18;
    default:
      return 1;
  }
}

function roundPrice10(value: number): number {
  return Math.max(10, Math.round(value / 10) * 10);
}

function isMonthEnd(date: ISODate): boolean {
  const d = parseISO(date);
  return new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate() === d.getDate();
}

class BusinessSimulation {
  private readonly db: Database;
  private readonly agenda = new Map<string, Task[]>();
  private readonly openOrders = new Set<ID>();
  private readonly billingQueue: { closingDate: ISODate; issueDate: ISODate }[] = [];
  private readonly basePrice: Map<ID, number>;
  private readonly profiles = new Map(CUSTOMER_PROFILES.map((p) => [p.customerId, p]));
  private readonly attendanceStart: ISODate;
  private readonly skipBillingClosing: ISODate | null;
  private readonly adjustedMonths = new Set<string>();
  private purchaseNeeds: PurchaseNeed[] = [];
  private shipmentsThisWeek = 0;
  private readonly flags = { cancellations: 0, overdue: 0, partial: 0, reissued: false, overpaid: false, midHold: false, endHold: false, breakdown: false, lateDelivery: false, partialStocktake: false };

  constructor(private readonly sim: SimContext) {
    this.db = sim.db;
    this.basePrice = new Map(this.db.materials.map((m) => [m.id, m.unitPrice]));
    const t = parseISO(sim.today);
    this.attendanceStart = toISODate(new Date(t.getFullYear(), t.getMonth() - (ATTENDANCE_MONTHS - 1), 1));
    this.skipBillingClosing = this.lastClosingIssuedBefore(sim.today);
  }

  /* ───────── 全体の流れ ───────── */

  run(): void {
    const { sim } = this;
    // 期間中に取引を休止する顧客・使用停止になる製品は、最初は使える状態にしておく
    for (const p of CUSTOMER_PROFILES) if (p.activeUntilDaysAgo) this.db.customers.find((c) => c.id === p.customerId)!.active = true;
    for (const r of PRODUCT_RETIREMENTS) {
      const product = this.db.products.find((x) => x.id === r.productId)!;
      product.active = true;
      product.note = "";
    }

    this.postOpeningStock(sim.addDays(sim.start, -1));
    for (let date = sim.start; date < sim.today; date = sim.addDays(date, 1)) {
      this.updateMasters(date);
      if (sim.isBusinessDay(date)) this.businessDay(date);
      else this.nonBusinessDay(date);
      this.queueBillingClosing(date);
    }
    this.finishToday();
  }

  private businessDay(date: ISODate): void {
    const { sim } = this;
    const dow = parseISO(date).getDay();
    sim.run(expireQuotations, { today: date }, date, "08:00", null);
    this.flush(date, "morning");
    this.releasePlannedOrders(date);
    this.issueMaterialsDue(date);
    const plans = planWorkday(sim, date, this.overtimeRates(date));

    this.salesActivities(date);
    this.flush(date, "sales");
    this.orderCancellation(date);
    this.processBilling(date);
    this.flush(date, "finance");

    this.planOpenOrders(date);
    if (dow === 1) this.replenishStock(date);
    if (dow === 1 || dow === 4) this.reorderCheck(date);
    this.createPurchaseOrders(date);

    this.shipping(date);
    const lastWorkEnd = runShopFloor(sim, date, plans);
    receiveCompletedGoods(sim, date);
    this.confirmSales(date);
    if (dow === 5) this.issueConsumables(date);
    this.inventoryEvents(date);
    this.productionEvents(date);
    if (date >= this.attendanceStart) writeAttendance(sim, date, plans, lastWorkEnd);
  }

  private nonBusinessDay(date: ISODate): void {
    const { sim, db } = this;
    // 納期が迫った指示が多い週の土曜日は、製造一課の数名が休日出勤する（会社休日は除く）
    if (parseISO(date).getDay() !== 6 || sim.holidays.has(date)) return;
    const limit = sim.addBusinessDays(date, 3);
    const urgent = db.productionOrders.filter((o) => (o.status === "released" || o.status === "in_progress") && this.dueOf(o) <= limit);
    if (urgent.length < 3) return;
    const workers = db.employees.filter((e) => isProductionWorker(e) && e.departmentId === DEPT.machining && e.position === "");
    const plans = planHolidayWork(sim, sim.rng.sample(workers, sim.rng.int(2, 3)));
    const lastWorkEnd = runShopFloor(sim, date, plans);
    receiveCompletedGoods(sim, date);
    if (date >= this.attendanceStart) writeAttendance(sim, date, plans, lastWorkEnd);
  }

  /** 基準日（今日）：出勤済みの人の打刻だけを入れる */
  private finishToday(): void {
    const { sim } = this;
    if (sim.isBusinessDay(sim.today)) {
      const plans = planWorkday(sim, sim.today, { machining: 0, finishing: 0 });
      writeTodayClockIns(sim, new Map<ID, DayPlan>([...plans].filter(([, p]) => p.kind === "work")));
    }
    this.db.settings.currentUserId = STAFF.planners[0];
    // 操作履歴は直近の分だけ残す（初期データの容量を抑える）
    const from = `${this.sim.subtractBusinessDays(this.sim.today, AUDIT_KEEP_BUSINESS_DAYS)}T00:00`;
    this.db.auditLogs = this.db.auditLogs.filter((l) => l.at >= from);
  }

  /* ───────── 予定表（後日に行う処理） ───────── */

  private later(date: ISODate, phase: Phase, task: Task): void {
    const key = `${phase}|${this.sim.addBusinessDays(date, 0)}`;
    const list = this.agenda.get(key);
    if (list) list.push(task);
    else this.agenda.set(key, [task]);
  }

  private flush(date: ISODate, phase: Phase): void {
    for (const [key, tasks] of [...this.agenda]) {
      const [p, d] = key.split("|") as [Phase, ISODate];
      if (p !== phase || d > date) continue;
      this.agenda.delete(key);
      for (const task of tasks) task(date);
    }
  }

  /* ───────── マスタの変化（取引休止・使用停止） ───────── */

  private updateMasters(date: ISODate): void {
    const { sim, db } = this;
    for (const p of CUSTOMER_PROFILES) {
      if (p.activeUntilDaysAgo && date === sim.daysAgo(p.activeUntilDaysAgo)) {
        const c = db.customers.find((x) => x.id === p.customerId)!;
        c.active = false;
        this.recordMasterChange(c, date, "customer", c.name, "取引休止", "取引を休止に変更しました");
      }
    }
    for (const r of PRODUCT_RETIREMENTS) {
      if (date === sim.daysAgo(r.daysAgo)) {
        const product = db.products.find((x) => x.id === r.productId)!;
        product.active = false;
        product.note = r.note;
        this.recordMasterChange(product, date, "product", `${product.name} ${product.code}`, "使用停止", "製品を使用停止にしました");
      }
    }
  }

  private recordMasterChange(
    entity: { id: ID; updatedAt: string; updatedBy: ID | null },
    date: ISODate,
    entityType: "customer" | "product",
    entityLabel: string,
    action: string,
    summary: string,
  ): void {
    const ctx = this.sim.context(date, "09:00", STAFF.adminManager);
    entity.updatedAt = ctx.now.toISOString();
    entity.updatedBy = STAFF.adminManager;
    writeAudit(this.db, ctx, { entityType, entityId: entity.id, entityLabel, action, summary });
  }

  private customerAvailable(profile: CustomerProfile, date: ISODate): boolean {
    if (profile.activeFromDaysAgo && date < this.sim.daysAgo(profile.activeFromDaysAgo)) return false;
    if (profile.activeUntilDaysAgo && date >= this.sim.daysAgo(profile.activeUntilDaysAgo)) return false;
    return true;
  }

  private productsFor(profile: CustomerProfile): Product[] {
    return profile.products.map((id) => this.db.products.find((p) => p.id === id)!).filter((p) => p.active);
  }

  /* ───────── 期首在庫 ───────── */

  private postOpeningStock(date: ISODate): void {
    const { sim, db } = this;
    const ctx = sim.context(date, "17:00", STAFF.buyers[0]);
    for (const m of db.materials) {
      const qty = roundUpTo(m.reorderPoint * (1.3 + sim.rng.next() * 0.9), unitStep(m.unitId));
      postInventory(db, ctx, { type: "opening", itemType: "material", itemId: m.id, locationId: m.locationId, quantity: qty, refType: "manual", reason: "前月末の棚卸在庫" });
    }
    const leftovers = new Set(sim.rng.sample(db.products.filter((p) => p.safetyStock === 0), 6).map((p) => p.id));
    for (const p of db.products) {
      let qty = 0;
      if (p.safetyStock > 0) qty = roundUpTo(p.safetyStock * (1.3 + sim.rng.next() * 0.7), 10);
      else if (leftovers.has(p.id)) qty = roundUpTo(sim.rng.int(8, 30), 5);
      if (qty <= 0) continue;
      postInventory(db, ctx, { type: "opening", itemType: "product", itemId: p.id, locationId: p.locationId, quantity: qty, refType: "manual", reason: "前月末の棚卸在庫" });
    }
  }

  /* ───────── 営業：見積 ───────── */

  private salesActivities(date: ISODate): void {
    const { sim } = this;
    const warm = differenceInCalendarDays(parseISO(date), parseISO(sim.start)) < WARM_UP_DAYS ? WARM_UP_FACTOR : 1;
    const season = (SEASON[parseISO(date).getMonth() + 1] ?? 1) * warm;
    const profiles = CUSTOMER_PROFILES.filter((p) => this.customerAvailable(p, date) && this.productsFor(p).length > 0);

    let quotes = sim.rng.chance(QUOTATIONS_PER_DAY * season) ? 1 : 0;
    if (sim.rng.chance(0.05 * season)) quotes += 1;
    for (let i = 0; i < quotes; i++) {
      const profile = sim.rng.weighted(profiles, (p) => p.weight);
      this.newQuotation(date, profile, `${10 + i}:${String(sim.rng.int(10, 55))}`);
    }
    if (sim.rng.chance(REPEAT_ORDERS_PER_DAY * season)) {
      const repeaters = profiles.filter((p) => p.repeatWeight > 0);
      this.newRepeatOrder(date, sim.rng.weighted(repeaters, (p) => p.repeatWeight));
    }
  }

  private quotationLines(profile: CustomerProfile) {
    const { sim } = this;
    const products = this.productsFor(profile);
    const count = Math.min(products.length, sim.rng.next() < 0.68 ? 1 : sim.rng.next() < 0.8 ? 2 : 3);
    return sim.rng.sample(products, count).map((p) => {
      const lots = PRODUCT_LOTS[p.id] ?? [10];
      const quantity = sim.rng.pick(lots);
      // 数量が多いほど単価を下げる
      const lotFactor = quantity >= lots[lots.length - 1]! ? 0.96 : quantity <= lots[0]! ? 1.04 : 1;
      return {
        productId: p.id,
        itemName: "",
        quantity,
        unitPrice: roundPrice10(p.standardPrice * lotFactor * (0.96 + sim.rng.next() * 0.1)),
        unitCost: p.standardCost,
        note: "",
      };
    });
  }

  private newQuotation(date: ISODate, profile: CustomerProfile, time: TimeHM): void {
    const { sim, db } = this;
    const customer = db.customers.find((c) => c.id === profile.customerId)!;
    const lines = this.quotationLines(profile);
    const products = lines.map((l) => db.products.find((p) => p.id === l.productId)!);
    const lead = Math.max(...lines.map((l, i) => this.leadTimeFor(products[i]!, l.quantity))) + 2;
    const term = db.paymentTerms.find((t) => t.id === customer.paymentTermId)!;
    const first = products[0]!;
    const unit = db.units.find((u) => u.id === first.unitId)!.name;
    const subject =
      lines.length === 1
        ? `${first.name} ${lines[0]!.quantity}${unit}${sim.rng.pick(["", "", " 製作", "（量産）", "（追加手配分）", "（定期品）"])}`
        : sim.rng.pick([`${customer.shortName}様向け 加工部品一式`, "設備更新用 部品一式", "量産部品 単価見積", `${parseISO(date).getMonth() + 1}月度 定期発注分`]);
    const input: QuotationInput = {
      customerId: customer.id,
      subject,
      salesRepId: customer.salesRepId,
      issueDate: date,
      validUntil: sim.addDays(date, 30),
      deliveryTerms: `ご注文後 ${lead}営業日`,
      deliveryPlace: profile.deliveryPlace,
      paymentTerms: term.name,
      lines,
      note: sim.rng.pick(["", "", "", "材料価格の変動により、単価を見直す場合があります。", "数量変更の場合は再見積となります。", "検査成績書を添付します。"]),
    };
    // 直近の見積は、作成中のものも残す
    const draft = date >= sim.subtractBusinessDays(sim.today, 4) && sim.rng.chance(0.4);
    const id = sim.run(createQuotation, { ...input, status: draft ? "draft" : "submitted" }, date, time, customer.salesRepId);
    if (!draft) this.scheduleDecision(id, date, profile.winRate);
  }

  private scheduleDecision(quotationId: ID, date: ISODate, winRate: number): void {
    const { sim } = this;
    const decisionDate = sim.addBusinessDays(date, sim.rng.int(3, 14));
    const r = sim.rng.next();
    if (r < 0.08) return; // 回答がないまま有効期限切れになる
    if (r < 0.2) {
      this.later(decisionDate, "sales", (d) => this.toNegotiating(quotationId, d, winRate));
      return;
    }
    const won = sim.rng.chance(winRate);
    this.later(decisionDate, "sales", (d) => (won ? this.winQuotation(quotationId, d) : this.loseQuotation(quotationId, d)));
  }

  private toNegotiating(quotationId: ID, date: ISODate, winRate: number): void {
    const { sim } = this;
    const q = this.quotation(quotationId);
    if (q.status !== "submitted") return;
    sim.run(changeQuotationStatus, { id: q.id, status: "negotiating" }, date, "10:20", q.salesRepId);
    const next = sim.addBusinessDays(date, sim.rng.int(4, 10));
    const won = sim.rng.chance(Math.min(0.85, winRate + 0.05));
    this.later(next, "sales", (d) => (won ? this.winQuotation(quotationId, d) : this.loseQuotation(quotationId, d)));
  }

  private loseQuotation(quotationId: ID, date: ISODate): void {
    const { sim } = this;
    const q = this.quotation(quotationId);
    if (q.status !== "submitted" && q.status !== "negotiating" && q.status !== "expired") return;
    const requote = sim.rng.chance(0.12);
    sim.run(changeQuotationStatus, { id: q.id, status: "lost", lostReason: requote ? REQUOTE_REASON : sim.rng.pick(LOST_REASONS) }, date, "10:25", q.salesRepId);
    if (requote) this.later(sim.addBusinessDays(date, sim.rng.int(2, 5)), "sales", (d) => this.requote(quotationId, d));
  }

  /** 失注した見積を複製し、単価を見直して再提出する */
  private requote(quotationId: ID, date: ISODate): void {
    const { sim } = this;
    const src = this.quotation(quotationId);
    if (!this.db.customers.find((c) => c.id === src.customerId)?.active) return;
    const id = sim.run(duplicateQuotation, { id: src.id }, date, "10:30", src.salesRepId);
    const copy = this.quotation(id);
    sim.run(
      updateQuotation,
      {
        ...this.quotationInputOf(copy),
        subject: `${src.subject}（仕様変更による再見積）`,
        lines: copy.lines.map((l) => ({ ...l, unitPrice: roundPrice10(l.unitPrice * 0.97) })),
      },
      date,
      "10:40",
      src.salesRepId,
    );
    sim.run(changeQuotationStatus, { id, status: "submitted" }, date, "10:45", src.salesRepId);
    const won = sim.rng.chance(0.7);
    this.later(sim.addBusinessDays(date, sim.rng.int(3, 8)), "sales", (d) => (won ? this.winQuotation(id, d) : this.loseQuotation(id, d)));
  }

  private quotation(id: ID): Quotation {
    return this.db.quotations.find((x) => x.id === id)!;
  }

  private quotationInputOf(q: Quotation): QuotationInput & { id: ID } {
    return {
      id: q.id,
      customerId: q.customerId,
      subject: q.subject,
      salesRepId: q.salesRepId,
      issueDate: q.issueDate,
      validUntil: q.validUntil,
      deliveryTerms: q.deliveryTerms,
      deliveryPlace: q.deliveryPlace,
      paymentTerms: q.paymentTerms,
      lines: q.lines.map((l) => ({ ...l })),
      note: q.note,
    };
  }

  /* ───────── 営業：受注 ───────── */

  private winQuotation(quotationId: ID, date: ISODate): void {
    const { sim, db } = this;
    const q = this.quotation(quotationId);
    if (q.status !== "submitted" && q.status !== "negotiating" && q.status !== "expired") return;
    if (!db.customers.find((c) => c.id === q.customerId)?.active) return;
    if (q.lines.some((l) => !db.products.find((p) => p.id === l.productId)?.active)) return;
    if (q.status === "expired") {
      // 有効期限が切れた後に注文の連絡があった場合は、期限を延ばしてから受注にする
      sim.run(
        updateQuotation,
        { ...this.quotationInputOf(q), validUntil: sim.addDays(date, 14), note: [q.note, "先方の要望により有効期限を延長"].filter(Boolean).join("\n") },
        date,
        "10:30",
        q.salesRepId,
      );
    }
    const lines = q.lines.map((l) => {
      const product = db.products.find((p) => p.id === l.productId)!;
      const { requested, confirmed } = this.deliveryDates(date, product, l.quantity);
      return { quotationLineId: l.id, requestedDate: requested, confirmedDate: confirmed };
    });
    const orderId = sim.run(
      convertQuotationToOrder,
      {
        quotationId: q.id,
        orderDate: date,
        customerPoNumber: this.customerPoNumber(this.profiles.get(q.customerId)!, date),
        productionManagerId: sim.rng.pick(STAFF.planners),
        deliveryPlace: q.deliveryPlace,
        lines,
        note: this.orderNote(),
      },
      date,
      "10:50",
      q.salesRepId,
    );
    this.afterOrderCreated(orderId, date);
  }

  private newRepeatOrder(date: ISODate, profile: CustomerProfile): void {
    const { sim, db } = this;
    const customer = db.customers.find((c) => c.id === profile.customerId)!;
    const products = this.productsFor(profile);
    const picked = sim.rng.sample(products, sim.rng.chance(0.85) ? 1 : Math.min(2, products.length));
    const lines = picked.map((p) => {
      const quantity = sim.rng.pick(PRODUCT_LOTS[p.id] ?? [10]);
      const { requested, confirmed } = this.deliveryDates(date, p, quantity);
      return {
        productId: p.id,
        itemName: "",
        quantity,
        unitPrice: this.lastPrice(customer.id, p.id) ?? roundPrice10(p.standardPrice),
        unitCost: p.standardCost,
        requestedDate: requested,
        confirmedDate: confirmed,
        note: "",
      };
    });
    const orderId = sim.run(
      createSalesOrder,
      {
        customerId: customer.id,
        customerPoNumber: this.customerPoNumber(profile, date),
        orderDate: date,
        salesRepId: customer.salesRepId,
        productionManagerId: sim.rng.pick(STAFF.planners),
        deliveryPlace: profile.deliveryPlace,
        lines,
        note: [sim.rng.pick(["リピート品（前回と同仕様）", "定期品", "リピート品"]), this.orderNote()].filter(Boolean).join("\n"),
      },
      date,
      `11:${String(sim.rng.int(10, 50))}`,
      STAFF.salesAssistant,
    );
    this.afterOrderCreated(orderId, date);
  }

  /** 希望納期と回答納期（希望が早い場合は、回答納期を後ろにずらして合意したものとする） */
  private deliveryDates(date: ISODate, product: Product, quantity: number): { requested: ISODate; confirmed: ISODate } {
    const { sim } = this;
    const confirmed = this.promiseDate(date, product, quantity);
    if (!sim.rng.chance(0.3)) return { requested: confirmed, confirmed };
    const requested = sim.subtractBusinessDays(confirmed, sim.rng.int(2, 5));
    return { requested: requested < date ? date : requested, confirmed };
  }

  private lastPrice(customerId: ID, productId: ID): number | null {
    for (let i = this.db.salesOrders.length - 1; i >= 0; i--) {
      const o = this.db.salesOrders[i]!;
      if (o.customerId !== customerId || o.cancelled) continue;
      const line = o.lines.find((l) => l.productId === productId);
      if (line) return line.unitPrice;
    }
    return null;
  }

  private customerPoNumber(profile: CustomerProfile, date: ISODate): string {
    return `${profile.poPrefix}-${format(parseISO(date), "yyMM")}-${String(this.sim.rng.int(101, 9899)).padStart(4, "0")}`;
  }

  private orderNote(): string {
    return this.sim.rng.pick(["", "", "", "", "納品時に検査成績書を添付", "ミルシート添付のこと", "分納可", "梱包は客先指定の通い箱を使用"]);
  }

  private afterOrderCreated(orderId: ID, date: ISODate): void {
    const { sim } = this;
    this.openOrders.add(orderId);
    // 一部の受注は、後から納期変更・数量追加の連絡が入る
    if (sim.rng.chance(0.08)) this.later(sim.addBusinessDays(date, sim.rng.int(2, 5)), "sales", (d) => this.changeOrder(orderId, d));
  }

  private changeOrder(orderId: ID, date: ISODate): void {
    const { sim, db } = this;
    const order = db.salesOrders.find((o) => o.id === orderId)!;
    if (order.cancelled || order.lines.some((l) => shippedQtyOfLine(db, l.id) > 0)) return;
    const target = sim.rng.pick(order.lines);
    const delay = sim.rng.chance(0.6);
    const step = (PRODUCT_LOTS[target.productId]?.[0] ?? 10) >= 100 ? 10 : 5;
    const lines = order.lines.map((l) => {
      const base = {
        id: l.id,
        productId: l.productId,
        itemName: l.itemName,
        quantity: l.quantity,
        unitPrice: l.unitPrice,
        unitCost: l.unitCost,
        requestedDate: l.requestedDate,
        confirmedDate: l.confirmedDate,
        note: l.note,
      };
      if (l.id !== target.id) return base;
      if (delay) {
        const confirmed = sim.addBusinessDays(l.confirmedDate, sim.rng.int(3, 6));
        return { ...base, requestedDate: confirmed, confirmedDate: confirmed, note: "先方都合により納期変更" };
      }
      return { ...base, quantity: l.quantity + roundUpTo(l.quantity * (0.1 + sim.rng.next() * 0.2), step), note: "数量追加の連絡あり" };
    });
    sim.run(
      updateSalesOrder,
      {
        id: order.id,
        customerId: order.customerId,
        customerPoNumber: order.customerPoNumber,
        orderDate: order.orderDate,
        salesRepId: order.salesRepId,
        productionManagerId: order.productionManagerId,
        deliveryPlace: order.deliveryPlace,
        lines,
        note: order.note,
      },
      date,
      "10:35",
      order.salesRepId,
    );
  }

  /** まだ生産に着手していない受注が、まれに取り消される */
  private orderCancellation(date: ISODate): void {
    const { sim, db } = this;
    if (this.flags.cancellations >= 2 || date < sim.addDays(sim.start, 40) || !sim.rng.chance(0.012)) return;
    const issued = this.issuedProductionOrders();
    const candidate = db.salesOrders.find((o) => {
      if (o.cancelled || o.orderDate < sim.addDays(date, -10)) return false;
      if (o.lines.some((l) => l.allocatedQty > 0 || shippedQtyOfLine(db, l.id) > 0)) return false;
      const productions = db.productionOrders.filter((p) => p.salesOrderId === o.id && p.status !== "cancelled");
      return productions.length > 0 && productions.every((p) => p.status === "planned" && !issued.has(p.id));
    });
    if (!candidate) return;
    sim.run(cancelSalesOrder, { id: candidate.id, reason: "先方の設備計画の変更により注文取消" }, date, "11:40", candidate.salesRepId);
    this.openOrders.delete(candidate.id);
    this.flags.cancellations += 1;
  }

  /* ───────── 納期と生産能力の見積もり ───────── */

  private standardMinutesFor(product: Product, quantity: number): number {
    return product.routing.reduce((s, r) => s + r.setupMinutes + r.minutesPerUnit * quantity, 0);
  }

  /** 製造一課の仕事の残り（分） */
  private machiningBacklog(): number {
    const machining = new Set(this.db.processes.filter((p) => p.departmentId === DEPT.machining).map((p) => p.id));
    let total = 0;
    for (const o of this.db.productionOrders) {
      if (o.status === "completed" || o.status === "cancelled") continue;
      for (const s of o.steps) if (s.status !== "completed" && machining.has(s.processId)) total += s.standardMinutes;
    }
    return total;
  }

  private queueDays(): number {
    return Math.floor(this.machiningBacklog() / MACHINING_CAPACITY_PER_DAY);
  }

  private leadTimeFor(product: Product, quantity: number): number {
    return product.leadTimeDays + Math.floor(this.standardMinutesFor(product, quantity) / 2400);
  }

  /** 回答納期（製造日数＋材料の手配日数＋仕事の混み具合） */
  private promiseDate(date: ISODate, product: Product, quantity: number): ISODate {
    const reserved = this.reservedMaterials();
    let materialDays = 0;
    for (const b of product.bom) {
      const material = this.material(b.materialId);
      const free = stockOf(this.db, "material", material.id, material.locationId) - (reserved.get(material.id) ?? 0);
      if (free < b.quantityPerUnit * quantity) {
        materialDays = Math.max(materialDays, this.supplier(material.supplierId).leadTimeDays + 1);
      }
    }
    return this.sim.addBusinessDays(date, this.leadTimeFor(product, quantity) + materialDays + this.queueDays() + 2);
  }

  private issuedProductionOrders(): Set<ID> {
    const set = new Set<ID>();
    for (const tx of this.db.inventoryTransactions) if (tx.type === "consumption" && tx.refId) set.add(tx.refId);
    return set;
  }

  /** まだ材料を出庫していない生産指示が使う予定の材料 */
  private reservedMaterials(): Map<ID, number> {
    const issued = this.issuedProductionOrders();
    const map = new Map<ID, number>();
    for (const o of this.db.productionOrders) {
      if (o.status === "completed" || o.status === "cancelled" || issued.has(o.id)) continue;
      const product = this.db.products.find((p) => p.id === o.productId)!;
      for (const b of product.bom) map.set(b.materialId, roundQty((map.get(b.materialId) ?? 0) + b.quantityPerUnit * o.quantity));
    }
    return map;
  }

  /** 入荷予定（発注残と、今日これから発注する分）を納期順に */
  private incomingOf(materialId: ID): { due: ISODate; quantity: number }[] {
    const list: { due: ISODate; quantity: number }[] = [];
    for (const po of this.db.purchaseOrders) {
      if (po.state !== "ordered") continue;
      for (const l of po.lines) {
        if (l.materialId !== materialId) continue;
        const remaining = roundQty(l.quantity - receivedQtyOfLine(this.db, l.id));
        if (remaining > 0) list.push({ due: l.dueDate, quantity: remaining });
      }
    }
    for (const n of this.purchaseNeeds) if (n.material.id === materialId) list.push({ due: n.due, quantity: n.quantity });
    return list.sort((a, b) => a.due.localeCompare(b.due));
  }

  private dueOf(o: ProductionOrder): ISODate {
    if (o.salesOrderId && o.salesOrderLineId) {
      const line = this.db.salesOrders.find((s) => s.id === o.salesOrderId)?.lines.find((l) => l.id === o.salesOrderLineId);
      if (line) return line.confirmedDate;
    }
    return o.plannedEnd;
  }

  private overtimeRates(date: ISODate): { machining: number; finishing: number } {
    const limit = this.sim.addBusinessDays(date, 2);
    const late = this.db.productionOrders.filter((o) => (o.status === "released" || o.status === "in_progress") && this.dueOf(o) <= limit).length;
    return { machining: late >= 3 ? 0.6 : late >= 1 ? 0.3 : 0.08, finishing: late >= 2 ? 0.4 : 0.1 };
  }

  private material(id: ID): Material {
    return this.db.materials.find((m) => m.id === id)!;
  }

  private supplier(id: ID): Supplier {
    return this.db.suppliers.find((s) => s.id === id)!;
  }

  /* ───────── 生産計画・材料手配 ───────── */

  /** 未手配の受注明細に、在庫を引き当てるか生産指示を作る */
  private planOpenOrders(date: ISODate): void {
    const { sim, db } = this;
    for (const orderId of [...this.openOrders]) {
      const order = db.salesOrders.find((o) => o.id === orderId)!;
      if (order.cancelled) {
        this.openOrders.delete(orderId);
        continue;
      }
      const planner = order.productionManagerId ?? STAFF.planners[0];
      for (const line of order.lines) {
        let f = lineFulfillment(db, line);
        if (f.unarrangedQty <= 0) continue;
        const free = freeStockOf(db, line.productId);
        if (free > 0) {
          sim.run(allocateStock, { orderId: order.id, lineId: line.id, quantity: Math.min(free, f.unarrangedQty) }, date, "13:00", planner);
          f = lineFulfillment(db, line);
        }
        if (f.unarrangedQty > 0) {
          const product = db.products.find((p) => p.id === line.productId)!;
          // 不良に備えて少し多めに作る（予備。余った分は在庫になる）
          const spare = f.unarrangedQty >= 20 ? Math.ceil(f.unarrangedQty * 0.03) : 1;
          this.planProduction(date, product, f.unarrangedQty + spare, { order, line });
        }
      }
    }
  }

  /** 安全在庫を割りそうな製品を見込生産する（毎週月曜） */
  private replenishStock(date: ISODate): void {
    const { db } = this;
    for (const p of db.products) {
      if (!p.active || p.safetyStock <= 0) continue;
      const free = freeStockOf(db, p.id);
      const open = db.productionOrders
        .filter((o) => o.productId === p.id && !o.salesOrderLineId && o.status !== "completed" && o.status !== "cancelled")
        .reduce((s, o) => s + o.quantity, 0);
      const projected = free + open;
      if (projected >= p.safetyStock) continue;
      const lots = PRODUCT_LOTS[p.id] ?? [p.safetyStock];
      const qty = roundUpTo(Math.max(p.safetyStock * 2 - projected, lots[Math.floor(lots.length / 2)]!), 10);
      this.planProduction(date, p, qty, null);
    }
  }

  private planProduction(date: ISODate, product: Product, quantity: number, link: { order: SalesOrder; line: SalesOrderLine } | null): void {
    const { sim, db } = this;
    const reserved = this.reservedMaterials();
    const needs: PurchaseNeed[] = [];
    let materialReady = date;
    for (const b of product.bom) {
      const material = this.material(b.materialId);
      const required = roundQty(b.quantityPerUnit * quantity);
      const stock = stockOf(db, "material", material.id, material.locationId);
      let cumulative = stock - (reserved.get(material.id) ?? 0);
      if (cumulative >= required) continue;
      let ready: ISODate | null = null;
      for (const inc of this.incomingOf(material.id)) {
        cumulative += inc.quantity;
        if (cumulative >= required) {
          ready = inc.due;
          break;
        }
      }
      if (!ready) {
        const supplier = this.supplier(material.supplierId);
        const need: PurchaseNeed = {
          supplier,
          material,
          quantity: roundUpTo(Math.max(material.reorderQty, required + material.safetyStock - cumulative), unitStep(material.unitId)),
          due: sim.addBusinessDays(date, supplier.leadTimeDays),
          productionOrderIds: [],
          reason: "生産指示の材料手配",
        };
        this.purchaseNeeds.push(need);
        needs.push(need);
        ready = need.due;
      }
      if (ready > materialReady) materialReady = ready;
    }

    const candidates = [sim.addBusinessDays(date, 1), sim.addBusinessDays(date, Math.max(1, this.queueDays()))];
    if (materialReady > date) candidates.push(sim.addBusinessDays(materialReady, 1));
    const plannedStart = candidates.sort()[candidates.length - 1]!;

    let priority: Priority = "low";
    let note = "安全在庫の補充（見込生産）";
    if (link) {
      const due = link.line.confirmedDate;
      const span = due >= plannedStart ? countBusinessDays(plannedStart, due, sim.holidays) - 1 : -countBusinessDays(due, plannedStart, sim.holidays);
      const slack = span - product.leadTimeDays;
      priority = slack < 0 ? "urgent" : slack < 3 ? "high" : "normal";
      const followUp = db.productionOrders.some((p) => p.salesOrderLineId === link.line.id && p.status === "completed");
      note = followUp ? "不良による不足分の追加生産" : sim.rng.pick(["", "", "", "初品は寸法検査成績書を添付"]);
    }
    const planner = link?.order.productionManagerId ?? STAFF.planners[sim.rng.int(0, STAFF.planners.length - 1)];
    const id = sim.run(
      createProductionOrder,
      {
        salesOrderId: link?.order.id ?? null,
        salesOrderLineId: link?.line.id ?? null,
        productId: product.id,
        quantity,
        plannedStart,
        plannedEnd: null,
        departmentId: DEPT.machining,
        managerId: planner,
        priority,
        note,
        release: plannedStart <= sim.addBusinessDays(date, 2),
      },
      date,
      "13:10",
      planner,
    );
    for (const n of needs) n.productionOrderIds.push(id);
  }

  /** 発注点を下回りそうな材料を補充する（毎週月曜・木曜） */
  private reorderCheck(date: ISODate): void {
    const { sim, db } = this;
    // 基準日の直前の週は定例の発注点チェックがまだ（発注点を割った材料が通知に出る）
    if (date >= sim.subtractBusinessDays(sim.today, 5)) return;
    const reserved = this.reservedMaterials();
    for (const m of db.materials) {
      if (!m.active) continue;
      const incoming = this.incomingOf(m.id).reduce((s, x) => s + x.quantity, 0);
      const available = stockOf(db, "material", m.id, m.locationId) + incoming - (reserved.get(m.id) ?? 0);
      if (available >= m.reorderPoint) continue;
      const supplier = this.supplier(m.supplierId);
      this.purchaseNeeds.push({
        supplier,
        material: m,
        quantity: roundUpTo(Math.max(m.reorderQty, m.reorderPoint - available + m.reorderQty / 2), unitStep(m.unitId)),
        due: sim.addBusinessDays(date, supplier.leadTimeDays),
        productionOrderIds: [],
        reason: "発注点による補充",
      });
    }
  }

  /** 仕入単価（鋼材は値上げ、アルミは値下げ、黄銅は銅建値で上下する） */
  private purchasePrice(material: Material, date: ISODate): number {
    const base = this.basePrice.get(material.id) ?? material.unitPrice;
    let factor = 1;
    if (["sup-001", "sup-004", "sup-009"].includes(material.supplierId) && date >= this.sim.daysAgo(170)) factor = 1.04;
    if (material.supplierId === "sup-003" && date >= this.sim.daysAgo(95)) factor = 0.98;
    if (material.supplierId === "sup-005") factor = 1 + 0.03 * Math.sin(parseISO(date).getMonth());
    return Math.round(base * factor);
  }

  /** 今日の手配分を、仕入先ごとに1枚の発注書にまとめて発注する */
  private createPurchaseOrders(date: ISODate): void {
    const { sim } = this;
    if (this.purchaseNeeds.length === 0) return;
    const bySupplier = new Map<ID, PurchaseNeed[]>();
    for (const n of this.purchaseNeeds) bySupplier.set(n.supplier.id, [...(bySupplier.get(n.supplier.id) ?? []), n]);
    this.purchaseNeeds = [];
    for (const needs of bySupplier.values()) {
      const merged = new Map<ID, PurchaseNeed>();
      for (const n of needs) {
        const cur = merged.get(n.material.id);
        if (!cur) merged.set(n.material.id, { ...n, productionOrderIds: [...n.productionOrderIds] });
        else {
          cur.quantity = roundQty(cur.quantity + n.quantity);
          cur.productionOrderIds.push(...n.productionOrderIds);
          if (n.due < cur.due) cur.due = n.due;
        }
      }
      const lines = [...merged.values()];
      const productionIds = [...new Set(lines.flatMap((l) => l.productionOrderIds))];
      const buyer = sim.rng.pick(STAFF.buyers);
      const poId = sim.run(
        createPurchaseOrder,
        {
          supplierId: lines[0]!.supplier.id,
          orderDate: date,
          deliveryLocationId: lines[0]!.material.locationId,
          buyerId: buyer,
          productionOrderId: productionIds.length === 1 ? productionIds[0]! : null,
          lines: lines.map((l) => ({ materialId: l.material.id, quantity: l.quantity, unitPrice: this.purchasePrice(l.material, date), dueDate: l.due, note: "" })),
          note: lines.every((l) => l.reason === "発注点による補充") ? "発注点による補充" : "",
          issue: true,
        },
        date,
        "14:30",
        buyer,
      );
      this.scheduleReceipts(poId);
    }
  }

  /** 入荷の予定（ほとんどは納期どおり、一部は遅れ・分納） */
  private scheduleReceipts(poId: ID): void {
    const { sim } = this;
    const po = this.db.purchaseOrders.find((p) => p.id === poId)!;
    for (const line of po.lines) {
      const step = unitStep(this.material(line.materialId).unitId);
      // 基準日の直前が納期の発注は、一部を「納入遅延」で未入荷のまま残す
      if (line.dueDate >= sim.subtractBusinessDays(sim.today, 5) && line.dueDate < sim.today && (!this.flags.lateDelivery || sim.rng.chance(0.3))) {
        this.flags.lateDelivery = true;
        continue;
      }
      const r = sim.rng.next();
      if (r < 0.1 && line.quantity >= step * 2) {
        const first = Math.min(roundUpTo(line.quantity * (0.5 + sim.rng.next() * 0.3), step), line.quantity - step);
        this.later(line.dueDate, "morning", (d) => this.receive(po.id, line.id, first, d, "分納（残りは後日入荷）"));
        this.later(sim.addBusinessDays(line.dueDate, sim.rng.int(2, 5)), "morning", (d) => this.receive(po.id, line.id, Infinity, d, ""));
      } else if (r < 0.18) {
        this.later(sim.addBusinessDays(line.dueDate, sim.rng.int(1, 3)), "morning", (d) => this.receive(po.id, line.id, Infinity, d, "納期遅れで入荷"));
      } else {
        this.later(line.dueDate, "morning", (d) => this.receive(po.id, line.id, Infinity, d, ""));
      }
    }
  }

  private receive(poId: ID, lineId: ID, quantity: number, date: ISODate, note: string): void {
    const po = this.db.purchaseOrders.find((p) => p.id === poId)!;
    const line = po.lines.find((l) => l.id === lineId)!;
    const remaining = roundQty(line.quantity - receivedQtyOfLine(this.db, line.id));
    const qty = Math.min(quantity, remaining);
    if (qty <= 0 || po.state !== "ordered") return;
    const material = this.material(line.materialId);
    this.sim.run(
      receiveMaterial,
      { purchaseOrderId: po.id, lineId: line.id, date, quantity: qty, locationId: material.locationId, note },
      date,
      "09:00",
      this.sim.rng.pick(STAFF.buyers),
    );
  }

  private releasePlannedOrders(date: ISODate): void {
    const { sim, db } = this;
    const limit = sim.addBusinessDays(date, 2);
    for (const o of db.productionOrders) {
      if (o.status === "planned" && o.plannedStart <= limit) sim.run(releaseProductionOrder, { id: o.id }, date, "08:45", o.managerId);
    }
    this.pullForward(date);
  }

  /** 製造一課の手持ちの仕事（指示発行済み・着手済みの、残りの加工時間） */
  private activeMachiningMinutes(): number {
    const machining = new Set(this.db.processes.filter((p) => p.departmentId === DEPT.machining).map((p) => p.id));
    let total = 0;
    for (const o of this.db.productionOrders) {
      if (o.status !== "released" && o.status !== "in_progress") continue;
      for (const s of o.steps) if (s.status !== "completed" && machining.has(s.processId)) total += s.standardMinutes;
    }
    return total;
  }

  /**
   * 手持ちの仕事が少なく現場が空きそうなときは、材料がそろっている計画中の指示を前倒しで着手する。
   * 開始予定日を今日に変えて（工程の予定も割り付け直す）指示を発行する。
   */
  private pullForward(date: ISODate): void {
    const { sim, db } = this;
    let active = this.activeMachiningMinutes();
    if (active >= MACHINING_CAPACITY_PER_DAY * 2.5) return;
    const planned = db.productionOrders
      .filter((o) => o.status === "planned" && o.plannedStart > date)
      .sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || this.dueOf(a).localeCompare(this.dueOf(b)));
    const machining = new Set(db.processes.filter((p) => p.departmentId === DEPT.machining).map((p) => p.id));
    const used = new Map<ID, number>();
    for (const o of planned) {
      if (active >= MACHINING_CAPACITY_PER_DAY * 2.5) break;
      const reqs = materialRequirements(db, o.productId, o.quantity);
      if (reqs.some((r) => r.stock - (used.get(r.materialId) ?? 0) - this.pendingIssueOf(r.materialId) < r.required)) continue;
      for (const r of reqs) used.set(r.materialId, (used.get(r.materialId) ?? 0) + r.required);
      sim.run(
        updateProductionOrder,
        {
          id: o.id,
          salesOrderId: o.salesOrderId,
          salesOrderLineId: o.salesOrderLineId,
          productId: o.productId,
          quantity: o.quantity,
          plannedStart: date,
          plannedEnd: null,
          departmentId: o.departmentId,
          managerId: o.managerId,
          priority: o.priority,
          note: o.note,
        },
        date,
        "08:40",
        o.managerId,
      );
      sim.run(releaseProductionOrder, { id: o.id }, date, "08:45", o.managerId);
      active += o.steps.filter((s) => machining.has(s.processId)).reduce((s, x) => s + x.standardMinutes, 0);
    }
  }

  /** 指示発行済みで、まだ出庫していない指示が使う材料の量 */
  private pendingIssueOf(materialId: ID): number {
    const { db } = this;
    const issued = this.issuedProductionOrders();
    let total = 0;
    for (const o of db.productionOrders) {
      if (o.status !== "released" || issued.has(o.id)) continue;
      const product = db.products.find((p) => p.id === o.productId)!;
      const b = product.bom.find((x) => x.materialId === materialId);
      if (b) total += b.quantityPerUnit * o.quantity;
    }
    return total;
  }

  /** 開始予定日を迎えた指示の材料を出庫する（材料が足りない指示は入荷を待つ） */
  private issueMaterialsDue(date: ISODate): void {
    const { sim, db } = this;
    const issued = this.issuedProductionOrders();
    const due = db.productionOrders
      .filter((o) => o.status === "released" && o.plannedStart <= date && !issued.has(o.id))
      .sort((a, b) => PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || this.dueOf(a).localeCompare(this.dueOf(b)));
    for (const o of due) {
      const reqs = materialRequirements(db, o.productId, o.quantity);
      if (reqs.length === 0 || reqs.some((r) => r.shortage > 0)) continue;
      sim.run(issueMaterials, { productionOrderId: o.id, date }, date, "08:50", STAFF.machiningLeader);
    }
  }

  /* ───────── 出荷・売上 ───────── */

  private shipping(date: ISODate): void {
    const { sim, db } = this;
    for (const orderId of [...this.openOrders]) {
      const order = db.salesOrders.find((o) => o.id === orderId)!;
      if (order.cancelled) {
        this.openOrders.delete(orderId);
        continue;
      }
      const pending = db.shipments.filter((s) => s.salesOrderId === order.id && s.state === "planned");
      for (const s of pending) if (s.plannedDate <= date) this.ship(s, date);
      if (pending.some((s) => s.state === "planned")) continue;

      const open = order.lines
        .map((line) => ({ line, remaining: roundQty(line.quantity - shippedQtyOfLine(db, line.id)) }))
        .filter((x) => x.remaining > 0);
      if (open.length === 0) {
        this.openOrders.delete(orderId);
        continue;
      }
      const picks: ShipPick[] = [];
      for (const { line, remaining } of open) {
        const target = sim.subtractBusinessDays(line.confirmedDate, 1);
        if (line.allocatedQty >= remaining - 1e-9) {
          if (date >= sim.subtractBusinessDays(target, 2)) picks.push({ line, quantity: remaining, plannedDate: target > date ? target : date, partial: false });
          else if (date >= sim.subtractBusinessDays(target, 6) && sim.rng.chance(0.05)) picks.push({ line, quantity: remaining, plannedDate: date, partial: false });
        } else if (line.allocatedQty > 0 && date >= target && sim.rng.chance(0.35)) {
          picks.push({ line, quantity: line.allocatedQty, plannedDate: date, partial: true });
        }
      }
      if (picks.length === 0) continue;
      const plannedDate = picks.map((p) => p.plannedDate).sort()[0]!;
      const shipment = this.createShipmentFor(order, picks.filter((p) => p.plannedDate === plannedDate), plannedDate, date);
      if (plannedDate <= date) this.ship(shipment, date);
    }
  }

  private createShipmentFor(order: SalesOrder, picks: ShipPick[], plannedDate: ISODate, date: ISODate): Shipment {
    const { sim, db } = this;
    const customer = db.customers.find((c) => c.id === order.customerId)!;
    const products = picks.map((p) => db.products.find((x) => x.id === p.line.productId)!);
    const locations = new Set(products.map((p) => p.locationId));
    // 保管場所が分かれる場合や大口の出荷は、出荷場にまとめてから出荷する
    const viaShippingArea = locations.size > 1 || sim.rng.chance(0.2);
    const osaka = customer.address.startsWith("大阪府");
    const heavy = products.some((p) => p.locationId === LOC.products1F);
    const id = sim.run(
      createShipment,
      {
        salesOrderId: order.id,
        plannedDate,
        deliveryPlace: order.deliveryPlace,
        carrier: osaka ? "自社便" : heavy ? "チャーター便" : "路線便",
        locationId: viaShippingArea ? LOC.shipping : products[0]!.locationId,
        lines: picks.map((p) => ({ salesOrderLineId: p.line.id, quantity: p.quantity })),
        note: picks.some((p) => p.partial) ? "分納（残りは完成次第出荷）" : "",
      },
      date,
      "13:30",
      STAFF.finishingLeader,
    );
    return db.shipments.find((s) => s.id === id)!;
  }

  /** 出荷元の保管場所に在庫をそろえてから出荷する */
  private ship(shipment: Shipment, date: ISODate): void {
    const { sim, db } = this;
    for (const l of shipment.lines) {
      const product = db.products.find((p) => p.id === l.productId)!;
      const missing = roundQty(l.quantity - stockOf(db, "product", product.id, shipment.locationId));
      if (missing <= 0) continue;
      const from = shipment.locationId === LOC.shipping ? product.locationId : LOC.shipping;
      const qty = Math.min(missing, stockOf(db, "product", product.id, from));
      if (qty <= 0) continue;
      sim.run(
        transferInventory,
        { itemType: "product", itemId: product.id, fromLocationId: from, toLocationId: shipment.locationId, quantity: qty, date, reason: "出荷準備（出荷場へ移動）" },
        date,
        "13:40",
        "emp-020",
      );
    }
    const customer = db.customers.find((c) => c.id === shipment.customerId)!;
    const deliveryDate = customer.address.startsWith("大阪府") ? date : sim.addBusinessDays(sim.addDays(date, 1), 0);
    sim.run(shipShipment, { id: shipment.id, shipDate: date, deliveryDate }, date, "14:00", "emp-020");
    this.shipmentsThisWeek += 1;
  }

  /** 売上確定（出荷当日、遅くとも翌営業日） */
  private confirmSales(date: ISODate): void {
    const { sim, db } = this;
    for (const s of db.shipments) {
      if (s.state !== "shipped" || s.saleId || !s.shipDate || s.shipDate > date) continue;
      if (s.shipDate === date && !sim.rng.chance(0.85)) continue;
      sim.run(confirmSale, { shipmentId: s.id, salesDate: s.shipDate }, date, "16:30", STAFF.salesAssistant);
    }
  }

  /* ───────── 請求・入金 ───────── */

  private queueBillingClosing(date: ISODate): void {
    if (parseISO(date).getDate() === 20 || isMonthEnd(date)) {
      this.billingQueue.push({ closingDate: date, issueDate: this.sim.addBusinessDays(this.sim.addDays(date, 1), 1) });
    }
  }

  /** 基準日より前に請求書を発行する、最後の締日 */
  private lastClosingIssuedBefore(today: ISODate): ISODate | null {
    const { sim } = this;
    for (let i = 1; i <= 45; i++) {
      const d = sim.addDays(today, -i);
      if (parseISO(d).getDate() !== 20 && !isMonthEnd(d)) continue;
      if (sim.addBusinessDays(sim.addDays(d, 1), 1) < today) return d;
    }
    return null;
  }

  private processBilling(date: ISODate): void {
    const { sim, db } = this;
    while (this.billingQueue.length > 0 && this.billingQueue[0]!.issueDate <= date) {
      const { closingDate } = this.billingQueue.shift()!;
      let targets = db.customers.filter((c) => {
        const term = db.paymentTerms.find((t) => t.id === c.paymentTermId);
        return term ? closingDayMatches(term.closingDay, closingDate) : false;
      });
      if (closingDate === this.skipBillingClosing) {
        // 直近の締めで1社だけ請求書の発行が漏れている（締日を過ぎた未請求の売上として通知に出る）
        const withSales = targets.filter((c) => db.sales.some((s) => s.customerId === c.id && !s.invoiceId && s.salesDate <= closingDate));
        if (withSales.length > 1) {
          const skipped = sim.rng.pick(withSales);
          targets = targets.filter((c) => c.id !== skipped.id);
        }
      }
      const ids = sim.run(closeBilling, { closingDate, issueDate: date, customerIds: targets.map((c) => c.id) }, date, "10:00", STAFF.accountants[0]);
      for (const id of ids) this.afterInvoice(db.invoices.find((i) => i.id === id)!, date);
    }
  }

  private afterInvoice(invoice: Invoice, date: ISODate): void {
    const { sim } = this;
    if (!this.flags.reissued && date >= sim.daysAgo(170)) {
      // 宛先の誤りで請求書を取り消し、再発行する
      this.flags.reissued = true;
      this.later(sim.addBusinessDays(date, 2), "finance", (d) => this.reissueInvoice(invoice.id, d));
      return;
    }
    this.schedulePayment(invoice);
  }

  private reissueInvoice(invoiceId: ID, date: ISODate): void {
    const { sim, db } = this;
    const inv = db.invoices.find((i) => i.id === invoiceId)!;
    sim.run(cancelInvoice, { id: inv.id, reason: "宛先の部署名に誤りがあったため再発行" }, date, "11:00", STAFF.accountants[0]);
    const id = sim.run(
      createInvoice,
      { customerId: inv.customerId, closingDate: inv.closingDate, issueDate: date, saleIds: inv.saleIds, note: `${inv.number} の再発行（宛先訂正）` },
      date,
      "11:05",
      STAFF.accountants[0],
    );
    this.schedulePayment(db.invoices.find((i) => i.id === id)!);
  }

  /** 入金の予定（ほとんどは期日どおり、一部は遅延・分割・過入金） */
  private schedulePayment(invoice: Invoice): void {
    const { sim, db } = this;
    const customer = db.customers.find((c) => c.id === invoice.customerId)!;
    const term = db.paymentTerms.find((t) => t.id === customer.paymentTermId)!;
    const profile = this.profiles.get(customer.id)!;
    const transfer = term.method === "銀行振込";
    // 振込は支払日が休日なら前営業日、手形・電子記録債権は翌営業日
    const payDate = transfer ? sim.subtractBusinessDays(invoice.dueDate, 0) : sim.addBusinessDays(invoice.dueDate, 0);
    if (payDate >= sim.today) return;
    const fee = transfer ? profile.transferFee : 0;
    const feeNote = fee > 0 ? `振込手数料 ¥${fee} 差引` : "";
    const pay = (date: ISODate, amount: number, payFee: number, allocate: number, note: string) =>
      this.later(date, "finance", (d) => this.registerPaymentFor(invoice, d, amount, payFee, allocate, note));

    if (transfer && payDate >= sim.daysAgo(25) && payDate <= sim.daysAgo(3)) {
      if (this.flags.overdue < 1) {
        this.flags.overdue += 1;
        return; // 支払期限を過ぎても未入金
      }
      if (this.flags.partial < 1) {
        this.flags.partial += 1;
        const first = Math.floor((invoice.total * 0.5) / 1000) * 1000;
        pay(payDate, first, 0, first, "一部入金（残額は翌月に支払うとの連絡あり）");
        return;
      }
    }
    if (!this.flags.overpaid && transfer && fee === 0 && payDate >= sim.daysAgo(200) && payDate <= sim.daysAgo(150)) {
      this.flags.overpaid = true;
      pay(payDate, invoice.total + 1100, 0, invoice.total, "過入金 ¥1,100（次回の請求で相殺予定）");
      return;
    }
    const r = sim.rng.next();
    if (r < 0.03) {
      const late = sim.addBusinessDays(sim.addDays(payDate, sim.rng.int(5, 20)), 0);
      if (late < sim.today) pay(late, invoice.total - fee, fee, invoice.total, ["支払遅延（先方の処理漏れ）", feeNote].filter(Boolean).join("・"));
    } else if (r < 0.06) {
      const first = Math.floor((invoice.total * 0.6) / 1000) * 1000;
      pay(payDate, first, 0, first, "分割入金（1回目）");
      const second = sim.addBusinessDays(sim.addDays(payDate, 30), 0);
      if (second < sim.today) pay(second, invoice.total - first, 0, invoice.total - first, "分割入金（2回目）");
    } else {
      pay(payDate, invoice.total - fee, fee, invoice.total, feeNote);
    }
  }

  private registerPaymentFor(invoice: Invoice, date: ISODate, amount: number, fee: number, allocate: number, note: string): void {
    const { sim, db } = this;
    const customer = db.customers.find((c) => c.id === invoice.customerId)!;
    const method = db.paymentTerms.find((t) => t.id === customer.paymentTermId)!.method;
    const bankAccount =
      method === "銀行振込" ? COMPANY_PROFILE.bankAccounts[Number(customer.code.slice(-1)) % 2]! : method === "手形" ? "受取手形" : "電子記録債権（でんさい）";
    sim.run(
      registerPayment,
      { customerId: customer.id, date, amount, fee, method, bankAccount, allocations: [{ invoiceId: invoice.id, amount: allocate }], note },
      date,
      "11:00",
      STAFF.accountants[1],
    );
  }

  /* ───────── 在庫のその他の処理 ───────── */

  /** 梱包資材・油剤の払い出し（毎週金曜） */
  private issueConsumables(date: ISODate): void {
    const { sim, db } = this;
    const d = parseISO(date);
    const plans: [ID, number, string][] = [
      [CONSUMABLE_MATERIALS[0], this.shipmentsThisWeek * sim.rng.int(1, 3), "梱包作業で使用（今週分）"],
      [CONSUMABLE_MATERIALS[1], this.shipmentsThisWeek * sim.rng.int(4, 10), "防錆梱包で使用（今週分）"],
    ];
    if (Math.floor(d.getDate() / 7) % 2 === 0) plans.push([CONSUMABLE_MATERIALS[2], 18, "NC旋盤・マシニングセンタの切削油を補充"]);
    if (d.getDate() <= 7) plans.push([CONSUMABLE_MATERIALS[3], 18, "表面処理工程の防錆油を補充"]);
    this.shipmentsThisWeek = 0;
    for (const [materialId, wanted, reason] of plans) {
      const m = this.material(materialId);
      const qty = Math.min(wanted, stockOf(db, "material", m.id, m.locationId));
      if (qty <= 0) continue;
      sim.run(registerManualMovement, { kind: "issue", itemType: "material", itemId: m.id, locationId: m.locationId, quantity: qty, date, reason }, date, "16:00", STAFF.finishingLeader);
    }
  }

  private inventoryEvents(date: ISODate): void {
    const { sim, db } = this;
    const d = parseISO(date);
    // 期末（3月）・中間期末（9月）の最終営業日に全数の棚卸をする
    const month = d.getMonth() + 1;
    if ((month === 3 || month === 9) && sim.addBusinessDays(sim.addDays(date, 1), 0).slice(0, 7) !== date.slice(0, 7)) {
      this.fullStocktake(date, month === 3 ? "期末棚卸" : "中間期末棚卸");
    }
    // 基準日の前営業日に、材料棚B の棚卸を始めている（実棚数の入力途中）
    if (!this.flags.partialStocktake && date === sim.subtractBusinessDays(sim.today, 1)) {
      this.flags.partialStocktake = true;
      const id = sim.run(createStocktake, { date, locationId: LOC.rackB, itemType: "material", note: "材料棚B の月次棚卸" }, date, "16:00", STAFF.buyers[1]);
      const st = db.stocktakes.find((s) => s.id === id)!;
      const counted = st.lines.slice(0, Math.ceil(st.lines.length * 0.6));
      sim.run(saveStocktakeCounts, { id, counts: counted.map((l) => ({ lineId: l.id, countedQty: l.systemQty })) }, date, "17:00", STAFF.buyers[1]);
    }
    // 月に1回：製品の破損による廃棄と、端材の戻し入れ
    const key = date.slice(0, 7);
    if (d.getDate() >= 15 && !this.adjustedMonths.has(key)) {
      this.adjustedMonths.add(key);
      const damaged = db.products.filter((p) => freeStockOf(db, p.id) >= 3 && stockOf(db, "product", p.id, p.locationId) >= 1);
      if (damaged.length > 0) {
        const p = sim.rng.pick(damaged);
        sim.run(
          registerManualMovement,
          { kind: "adjustment", itemType: "product", itemId: p.id, locationId: p.locationId, quantity: -1, date, reason: sim.rng.pick(["運搬中の打痕により廃棄", "保管中の錆の発生により廃棄"]) },
          date,
          "15:30",
          STAFF.finishingLeader,
        );
      }
      if (sim.rng.chance(0.6)) {
        const m = sim.rng.pick(db.materials.filter((x) => x.unitId === UNIT.kg));
        const qty = Math.round((2 + sim.rng.next() * 4) * 10) / 10;
        sim.run(registerManualMovement, { kind: "inbound", itemType: "material", itemId: m.id, locationId: m.locationId, quantity: qty, date, reason: "加工後の端材を在庫に戻し入れ" }, date, "15:40", STAFF.machiningLeader);
      }
    }
  }

  private fullStocktake(date: ISODate, note: string): void {
    const { sim, db } = this;
    const id = sim.run(createStocktake, { date, locationId: null, itemType: "all", note }, date, "17:30", STAFF.buyers[0]);
    const st = db.stocktakes.find((s) => s.id === id)!;
    const counts = new Map(st.lines.map((l) => [l.id, l.systemQty]));
    const kgLines = st.lines.filter((l) => l.itemType === "material" && l.systemQty > 20 && this.material(l.itemId).unitId === UNIT.kg);
    for (const l of sim.rng.sample(kgLines, 4)) {
      const diff = Math.round((0.5 + sim.rng.next() * 2.5) * 10) / 10;
      counts.set(l.id, roundQty(l.systemQty + (sim.rng.chance(0.6) ? -diff : diff)));
    }
    const productLines = st.lines.filter((l) => l.itemType === "product" && l.systemQty >= 2 && freeStockOf(db, l.itemId) >= 2);
    for (const l of sim.rng.sample(productLines, 2)) counts.set(l.id, l.systemQty - 1);
    sim.run(saveStocktakeCounts, { id, counts: [...counts].map(([lineId, countedQty]) => ({ lineId, countedQty })) }, date, "18:00", STAFF.buyers[0]);
    sim.run(confirmStocktake, { id }, date, "18:10", STAFF.adminManager);
  }

  /* ───────── 生産の中断 ───────── */

  private productionEvents(date: ISODate): void {
    const { sim, db } = this;
    const pick = () => db.productionOrders.find((o) => o.status === "in_progress" && o.salesOrderLineId && this.dueOf(o) > date);
    if (!this.flags.midHold && date >= sim.daysAgo(180)) {
      const o = pick();
      if (o) {
        this.flags.midHold = true;
        sim.run(setProductionHold, { id: o.id, hold: true, reason: "客先の仕様確認待ち" }, date, "15:00", o.managerId);
        this.later(sim.addBusinessDays(date, 3), "morning", (d) => sim.run(setProductionHold, { id: o.id, hold: false, reason: "" }, d, "09:30", o.managerId));
      }
    }
    // 基準日の直前に設備トラブルで止まった指示（納期が迫っているものを選ぶ。基準日時点で納期遅れになる）
    if (!this.flags.breakdown && date >= sim.subtractBusinessDays(sim.today, 6)) {
      const o = db.productionOrders
        .filter((x) => (x.status === "in_progress" || x.status === "released") && x.salesOrderLineId && this.dueOf(x) >= date)
        .sort((a, b) => this.dueOf(a).localeCompare(this.dueOf(b)))[0];
      if (o) {
        this.flags.breakdown = true;
        sim.run(setProductionHold, { id: o.id, hold: true, reason: "マシニングセンタの主軸異常で加工を中断（メーカー点検待ち）。客先へ納期遅れを連絡済み" }, date, "10:20", o.managerId);
      }
    }
    if (!this.flags.endHold && date >= sim.subtractBusinessDays(sim.today, 7)) {
      const o = pick();
      if (o) {
        this.flags.endHold = true;
        sim.run(setProductionHold, { id: o.id, hold: true, reason: "客先からの図面改訂待ち（材質変更の可能性あり）" }, date, "15:00", o.managerId);
      }
    }
  }
}

/**
 * 業務シミュレーションで取引データを作る。
 * 基準日（今日）の前日までの約12か月分を、本番と同じサービス関数で日付順に処理する。
 */
export function simulateBusiness(db: Database, baseDate: Date): void {
  const today = toISODate(baseDate);
  const t = parseISO(today);
  const start = toISODate(new Date(t.getFullYear(), t.getMonth() - MONTHS, 1));
  const sim = new SimContext(db, createRandom(SEED), start, today, baseDate);
  new BusinessSimulation(sim).run();
}
