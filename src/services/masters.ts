import type { z } from "zod";
import {
  customerSchema,
  departmentSchema,
  employeeSchema,
  locationSchema,
  materialSchema,
  paymentTermSchema,
  processSchema,
  productSchema,
  supplierSchema,
  unitSchema,
} from "@/lib/validation/masters";
import { describePaymentTerm } from "@/lib/calculations/payment-terms";
import { describeUsage, masterUsage } from "@/selectors/master-usage";
import type { Audited, ID } from "@/types/common";
import type { Database, MasterCollection } from "@/types/database";
import { END_OF_MONTH, type LocationKind } from "@/types/masters";
import type { EntityType } from "@/types/transactions";
import { diffFields, DomainError, ensure, getOrThrow, newAudited, parseInput, touch, writeAudit, type Service } from "./core";

/**
 * マスタの登録・更新・削除・有効／無効の切り替え。
 *
 * - 入力チェックは画面と同じ Zod の定義（lib/validation/masters.ts）でもう一度行う。
 * - コードは同じマスタの中で重複させない（全角・半角、大文字・小文字の違いは同じとみなす）。
 * - 参照先（支払条件・部門・材料など）は存在し、かつ有効なものだけを選べる。
 *   ただし更新時に参照先を変えていなければ、その後に無効になった参照先のままでもよい。
 * - 伝票などで使われているマスタは削除できない。代わりに「無効」にすると、新しい伝票では選べなくなる。
 * - 変更した項目は、変更前と変更後の値を操作ログに残す。
 */

type MasterOf<C extends MasterCollection> = Database[C][number];
type MasterData<C extends MasterCollection> = Omit<MasterOf<C>, keyof Audited>;
type Labels<C extends MasterCollection> = Partial<Record<keyof MasterData<C> & string, string>>;

interface MasterDef<C extends MasterCollection, S extends z.ZodType<MasterData<C>>> {
  collection: C;
  entityType: EntityType;
  /** 「顧客」「材料」など */
  noun: string;
  codeLabel: string;
  schema: S;
  nameOf: (item: MasterData<C>) => string;
  /** 操作ログに残す項目と、その表示名 */
  labels: Labels<C>;
  /** 操作ログでの値の書き方（ID を名前に直すなど）。undefined なら標準の書き方 */
  display?: (db: Database, key: string, value: unknown) => string | undefined;
  /** 参照先の確認など。current は更新前の値（新規登録では null） */
  check?: (db: Database, data: MasterData<C>, current: MasterOf<C> | null) => void;
  /** 無効にする前の確認 */
  beforeDeactivate?: (db: Database, item: MasterOf<C>) => void;
}

function normalizeCode(code: string): string {
  return code.normalize("NFKC").trim().toUpperCase();
}

function standardDisplay(key: string, value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "boolean") return key === "active" ? (value ? "有効" : "無効") : value ? "あり" : "なし";
  if (typeof value === "number") return value.toLocaleString("ja-JP", { maximumFractionDigits: 4 });
  if (Array.isArray(value)) return JSON.stringify(value);
  return String(value);
}

/** 参照先が存在し、有効であることを確かめる（previous と同じなら無効でもよい） */
function ensureRef(
  items: readonly { id: ID; active: boolean }[],
  id: ID | null,
  label: string,
  field: string,
  previous?: ID | null,
): void {
  if (!id) return;
  const item = items.find((i) => i.id === id);
  if (!item) throw new DomainError(`${label}が見つかりません。選び直してください`, { field });
  if (!item.active && id !== previous) throw new DomainError(`${label}「${"name" in item ? String(item.name) : id}」は無効になっています。別の${label}を選んでください`, { field });
}

function nameOfId(items: readonly { id: ID; name: string; code?: string }[], id: unknown): string {
  if (typeof id !== "string" || !id) return "";
  const item = items.find((i) => i.id === id);
  return item ? item.name : id;
}

function defineMaster<C extends MasterCollection, S extends z.ZodType<MasterData<C>>>(def: MasterDef<C, S>) {
  const list = (db: Database) => db[def.collection] as MasterOf<C>[];
  const labelOf = (item: MasterData<C>) => `${item.code} ${def.nameOf(item)}`;

  const ensureUniqueCode = (db: Database, code: string, exceptId: ID | null) => {
    const key = normalizeCode(code);
    const dup = list(db).find((m) => m.id !== exceptId && normalizeCode(m.code) === key);
    if (dup) throw new DomainError(`${def.codeLabel}「${code}」は「${def.nameOf(dup)}」で使われています。別のコードにしてください`, { field: "code" });
  };

  const format = (db: Database) => (key: keyof MasterData<C>, value: unknown) =>
    def.display?.(db, key as string, value) ?? standardDisplay(key as string, value);

  /** 新規登録。登録したマスタの ID を返す */
  const create: Service<z.input<S>, ID> = (db, input, ctx) => {
    const data = parseInput(def.schema, input) as MasterData<C>;
    ensureUniqueCode(db, data.code, null);
    def.check?.(db, data, null);
    const item = { ...newAudited(ctx), ...data } as MasterOf<C>;
    list(db).push(item);
    writeAudit(db, ctx, {
      entityType: def.entityType,
      entityId: item.id,
      entityLabel: labelOf(data),
      action: "登録",
      summary: `${def.noun}「${def.nameOf(data)}」を登録`,
    });
    return item.id;
  };

  /** 更新。変わった項目の数を返す（0 なら何もしない） */
  const update: Service<{ id: ID; data: z.input<S> }, number> = (db, input, ctx) => {
    const current = getOrThrow(list(db), input.id, def.noun);
    const data = parseInput(def.schema, input.data) as MasterData<C>;
    ensureUniqueCode(db, data.code, current.id);
    def.check?.(db, data, current);
    if (current.active && !data.active) def.beforeDeactivate?.(db, current);
    const changes = diffFields(current as MasterData<C>, data, def.labels as Partial<Record<keyof MasterData<C>, string>>, format(db));
    if (changes.length === 0) return 0;
    Object.assign(current, data);
    touch(current, ctx);
    writeAudit(db, ctx, {
      entityType: def.entityType,
      entityId: current.id,
      entityLabel: labelOf(data),
      action: "更新",
      summary: `${def.noun}「${def.nameOf(data)}」を更新（${changes.map((c) => c.label).join("・")}）`,
      changes,
    });
    return changes.length;
  };

  /** 削除。どこかで使われていれば削除せず、無効にするよう案内する */
  const remove: Service<{ id: ID }, void> = (db, input, ctx) => {
    const items = list(db);
    const current = getOrThrow(items, input.id, def.noun);
    const usage = masterUsage(db, def.collection, current.id);
    ensure(
      usage.length === 0,
      `${def.noun}「${def.nameOf(current)}」は ${describeUsage(usage)} で使われているため削除できません。今後使わない場合は「無効」にしてください`,
    );
    items.splice(items.indexOf(current), 1);
    writeAudit(db, ctx, {
      entityType: def.entityType,
      entityId: current.id,
      entityLabel: labelOf(current),
      action: "削除",
      summary: `${def.noun}「${def.nameOf(current)}」を削除`,
    });
  };

  /** 有効／無効の切り替え */
  const setActive: Service<{ id: ID; active: boolean }, void> = (db, input, ctx) => {
    const current = getOrThrow(list(db), input.id, def.noun);
    if (current.active === input.active) return;
    if (!input.active) def.beforeDeactivate?.(db, current);
    current.active = input.active;
    touch(current, ctx);
    writeAudit(db, ctx, {
      entityType: def.entityType,
      entityId: current.id,
      entityLabel: labelOf(current),
      action: input.active ? "有効化" : "無効化",
      summary: `${def.noun}「${def.nameOf(current)}」を${input.active ? "有効" : "無効"}にしました`,
      changes: [{ label: "状態", before: input.active ? "無効" : "有効", after: input.active ? "有効" : "無効" }],
    });
  };

  return { create, update, remove, setActive };
}

/* ───────── 各マスタの定義 ───────── */

const termName = (db: Database, v: unknown) => nameOfId(db.paymentTerms, v);
const employeeName = (db: Database, v: unknown) => nameOfId(db.employees, v);

function ensureLocationKind(db: Database, id: ID, kind: LocationKind, label: string, field: string, previous?: ID): void {
  ensureRef(db.locations, id, "保管場所", field, previous);
  const loc = db.locations.find((l) => l.id === id)!;
  ensure(loc.kind === kind || id === previous, `${label}の保管場所には、区分が「${{ material: "材料", product: "製品", wip: "仕掛品" }[kind]}」の場所を選んでください`);
}

export const customerService = defineMaster({
  collection: "customers",
  entityType: "customer",
  noun: "顧客",
  codeLabel: "顧客コード",
  schema: customerSchema,
  nameOf: (c) => c.name,
  labels: {
    code: "顧客コード",
    name: "会社名",
    kana: "フリガナ",
    shortName: "略称",
    postalCode: "郵便番号",
    address: "住所",
    phone: "電話番号",
    fax: "FAX番号",
    contactName: "先方担当者",
    contactDept: "担当部署",
    email: "メールアドレス",
    paymentTermId: "支払条件",
    salesRepId: "担当営業",
    creditLimit: "与信限度額",
    note: "備考",
    active: "状態",
  },
  display: (db, key, v) => (key === "paymentTermId" ? termName(db, v) : key === "salesRepId" ? employeeName(db, v) : undefined),
  check: (db, data, current) => {
    ensureRef(db.paymentTerms, data.paymentTermId, "支払条件", "paymentTermId", current?.paymentTermId);
    ensureRef(db.employees, data.salesRepId, "担当営業", "salesRepId", current?.salesRepId);
  },
});

export const supplierService = defineMaster({
  collection: "suppliers",
  entityType: "supplier",
  noun: "仕入先",
  codeLabel: "仕入先コード",
  schema: supplierSchema,
  nameOf: (s) => s.name,
  labels: {
    code: "仕入先コード",
    name: "会社名",
    kana: "フリガナ",
    shortName: "略称",
    postalCode: "郵便番号",
    address: "所在地",
    phone: "電話番号",
    fax: "FAX番号",
    contactName: "先方担当者",
    email: "メールアドレス",
    tradeTerms: "取引条件",
    paymentTermId: "支払条件",
    leadTimeDays: "標準リードタイム",
    note: "備考",
    active: "状態",
  },
  display: (db, key, v) => (key === "paymentTermId" ? termName(db, v) : undefined),
  check: (db, data, current) => {
    ensureRef(db.paymentTerms, data.paymentTermId, "支払条件", "paymentTermId", current?.paymentTermId);
  },
});

export const employeeService = defineMaster({
  collection: "employees",
  entityType: "employee",
  noun: "社員",
  codeLabel: "社員番号",
  schema: employeeSchema,
  nameOf: (e) => e.name,
  labels: {
    code: "社員番号",
    name: "氏名",
    kana: "フリガナ",
    departmentId: "部門",
    position: "役職",
    employmentType: "雇用区分",
    hireDate: "入社日",
    email: "メールアドレス",
    extension: "内線",
    hourlyCost: "工数単価",
    workStart: "始業時刻",
    workEnd: "終業時刻",
    breakMinutes: "休憩時間",
    active: "状態",
  },
  display: (db, key, v) => (key === "departmentId" ? nameOfId(db.departments, v) : undefined),
  check: (db, data, current) => {
    ensureRef(db.departments, data.departmentId, "部門", "departmentId", current?.departmentId);
  },
  beforeDeactivate: (db, employee) => {
    ensure(db.settings.currentUserId !== employee.id, "操作中のユーザーは無効にできません。先にヘッダーの操作ユーザーを切り替えてください");
    ensure(!db.workSessions.some((s) => s.employeeId === employee.id), `${employee.name}さんは作業中です。作業を終了してから無効にしてください`);
  },
});

export const departmentService = defineMaster({
  collection: "departments",
  entityType: "department",
  noun: "部門",
  codeLabel: "部門コード",
  schema: departmentSchema,
  nameOf: (d) => d.name,
  labels: { code: "部門コード", name: "部門名", kind: "区分", sortOrder: "並び順", active: "状態" },
  display: (_db, key, v) => (key === "kind" ? (v === "production" ? "製造" : "間接") : undefined),
  check: (db, data, current) => {
    if (current && data.kind === "indirect") {
      const n = db.processes.filter((p) => p.departmentId === current.id).length;
      if (n > 0) throw new DomainError(`この部門は ${n}件の工程の担当部門になっているため、区分を「間接」にできません`, { field: "kind" });
    }
  },
  beforeDeactivate: (db, dept) => {
    const members = db.employees.filter((e) => e.active && e.departmentId === dept.id).length;
    ensure(members === 0, `在籍中の社員が ${members}名いるため無効にできません。先に社員の所属部門を変更してください`);
    const procs = db.processes.filter((p) => p.active && p.departmentId === dept.id).length;
    ensure(procs === 0, `${procs}件の工程の担当部門になっているため無効にできません。先に工程の担当部門を変更してください`);
  },
});

export const productService = defineMaster({
  collection: "products",
  entityType: "product",
  noun: "製品",
  codeLabel: "品番",
  schema: productSchema,
  nameOf: (p) => p.name,
  labels: {
    code: "品番",
    name: "品名",
    category: "分類",
    drawingNo: "図番",
    unitId: "単位",
    standardPrice: "標準単価",
    standardCost: "標準原価",
    bom: "材料構成",
    routing: "標準工程",
    locationId: "保管場所",
    safetyStock: "安全在庫",
    leadTimeDays: "標準製造日数",
    note: "備考",
    active: "状態",
  },
  display: (db, key, v) => {
    if (key === "unitId") return nameOfId(db.units, v);
    if (key === "locationId") return nameOfId(db.locations, v);
    if (key === "bom" && Array.isArray(v)) {
      return (v as { materialId: ID; quantityPerUnit: number }[])
        .map((b) => `${db.materials.find((m) => m.id === b.materialId)?.code ?? b.materialId}×${b.quantityPerUnit}`)
        .join("、");
    }
    if (key === "routing" && Array.isArray(v)) {
      return (v as { processId: ID; setupMinutes: number; minutesPerUnit: number }[])
        .map((r) => `${nameOfId(db.processes, r.processId)}（段取${r.setupMinutes}分・${r.minutesPerUnit}分/個）`)
        .join(" → ");
    }
    return undefined;
  },
  check: (db, data, current) => {
    ensureRef(db.units, data.unitId, "単位", "unitId", current?.unitId);
    ensureLocationKind(db, data.locationId, "product", "製品", "locationId", current?.locationId);
    const prevMaterials = new Set(current?.bom.map((b) => b.materialId));
    data.bom.forEach((line, i) => {
      ensureRef(db.materials, line.materialId, "材料", `bom.${i}.materialId`, prevMaterials.has(line.materialId) ? line.materialId : null);
    });
    const prevProcesses = new Set(current?.routing.map((r) => r.processId));
    data.routing.forEach((step, i) => {
      ensureRef(db.processes, step.processId, "工程", `routing.${i}.processId`, prevProcesses.has(step.processId) ? step.processId : null);
    });
  },
});

export const materialService = defineMaster({
  collection: "materials",
  entityType: "material",
  noun: "材料",
  codeLabel: "材料コード",
  schema: materialSchema,
  nameOf: (m) => m.name,
  labels: {
    code: "材料コード",
    name: "材料名",
    grade: "材質",
    spec: "規格",
    unitId: "単位",
    unitPrice: "単価",
    safetyStock: "安全在庫",
    reorderPoint: "発注点",
    reorderQty: "標準発注量",
    supplierId: "主仕入先",
    locationId: "保管場所",
    note: "備考",
    active: "状態",
  },
  display: (db, key, v) => {
    if (key === "unitId") return nameOfId(db.units, v);
    if (key === "supplierId") return nameOfId(db.suppliers, v);
    if (key === "locationId") return nameOfId(db.locations, v);
    return undefined;
  },
  check: (db, data, current) => {
    ensureRef(db.units, data.unitId, "単位", "unitId", current?.unitId);
    ensureRef(db.suppliers, data.supplierId, "主仕入先", "supplierId", current?.supplierId);
    ensureLocationKind(db, data.locationId, "material", "材料", "locationId", current?.locationId);
  },
});

export const processService = defineMaster({
  collection: "processes",
  entityType: "process",
  noun: "工程",
  codeLabel: "工程コード",
  schema: processSchema,
  nameOf: (p) => p.name,
  labels: { code: "工程コード", name: "工程名", departmentId: "担当部門", chargeRate: "チャージ", sortOrder: "並び順", description: "説明", active: "状態" },
  display: (db, key, v) => (key === "departmentId" ? nameOfId(db.departments, v) : undefined),
  check: (db, data, current) => {
    ensureRef(db.departments, data.departmentId, "担当部門", "departmentId", current?.departmentId);
    const dept = db.departments.find((d) => d.id === data.departmentId)!;
    if (dept.kind !== "production") throw new DomainError("担当部門には、区分が「製造」の部門を選んでください", { field: "departmentId" });
  },
});

export const unitService = defineMaster({
  collection: "units",
  entityType: "unit",
  noun: "単位",
  codeLabel: "単位コード",
  schema: unitSchema,
  nameOf: (u) => u.name,
  labels: { code: "単位コード", name: "単位名", allowDecimal: "小数の入力", active: "状態" },
});

export const locationService = defineMaster({
  collection: "locations",
  entityType: "location",
  noun: "保管場所",
  codeLabel: "保管場所コード",
  schema: locationSchema,
  nameOf: (l) => l.name,
  labels: { code: "保管場所コード", name: "保管場所名", kind: "区分", note: "備考", active: "状態" },
  display: (_db, key, v) => (key === "kind" ? ({ material: "材料", product: "製品", wip: "仕掛品" } as Record<string, string>)[String(v)] : undefined),
  check: (db, data, current) => {
    if (current && current.kind !== data.kind) {
      const usage = masterUsage(db, "locations", current.id);
      if (usage.length > 0) throw new DomainError(`この保管場所は ${describeUsage(usage)} で使われているため、区分を変更できません`, { field: "kind" });
    }
  },
  beforeDeactivate: (db, loc) => {
    const stock = new Map<string, number>();
    for (const t of db.inventoryTransactions) {
      if (t.locationId !== loc.id) continue;
      const key = `${t.itemType}:${t.itemId}`;
      stock.set(key, (stock.get(key) ?? 0) + t.quantity);
    }
    const remaining = [...stock.values()].filter((q) => Math.abs(q) > 1e-9).length;
    ensure(remaining === 0, `この保管場所には ${remaining}品目の在庫が残っているため無効にできません。先に在庫を移動してください`);
    const items =
      db.products.filter((p) => p.active && p.locationId === loc.id).length + db.materials.filter((m) => m.active && m.locationId === loc.id).length;
    ensure(items === 0, `${items}品目の標準の保管場所になっているため無効にできません。先に製品・材料マスタの保管場所を変更してください`);
  },
});

export const paymentTermService = defineMaster({
  collection: "paymentTerms",
  entityType: "paymentTerm",
  noun: "支払条件",
  codeLabel: "支払条件コード",
  schema: paymentTermSchema,
  nameOf: (t) => t.name,
  labels: { code: "支払条件コード", name: "名称", closingDay: "締日", paymentMonthOffset: "支払月", paymentDay: "支払日", method: "支払方法", active: "状態" },
  display: (_db, key, v) => {
    if (key === "closingDay" || key === "paymentDay") return v === END_OF_MONTH ? "末日" : `${String(v)}日`;
    if (key === "paymentMonthOffset") return ["当月", "翌月", "翌々月", "3か月後"][Number(v)] ?? String(v);
    return undefined;
  },
});

/** 支払条件の名称の初期値（例：末日締め 翌月末日払い（振込）） */
export function suggestPaymentTermName(term: { closingDay: number; paymentMonthOffset: number; paymentDay: number; method: string }): string {
  const method = term.method === "銀行振込" ? "振込" : term.method;
  return `${describePaymentTerm(term)}（${method}）`;
}

/** マスタの種類ごとの業務処理 */
export const MASTER_SERVICES = {
  customers: customerService,
  suppliers: supplierService,
  employees: employeeService,
  departments: departmentService,
  products: productService,
  materials: materialService,
  processes: processService,
  units: unitService,
  locations: locationService,
  paymentTerms: paymentTermService,
} as const;
