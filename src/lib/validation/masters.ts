import { z } from "zod";
import { hmToMinutes } from "@/lib/calculations/time";
import { EMPLOYMENT_TYPES, END_OF_MONTH, PAYMENT_METHODS } from "@/types/masters";
import {
  codeText,
  dateText,
  emailText,
  kanaText,
  numberValue,
  optionalRefId,
  optionalText,
  phoneText,
  postalCodeText,
  refId,
  requiredText,
  timeText,
} from "./common";

/**
 * マスタの入力チェック。
 * 画面のフォームと業務処理（services/masters.ts）で同じ定義を使う。
 * 他のデータとの関係（コードの重複・参照先の有無・使用中かどうか）は業務処理で確かめる。
 */

const active = z.boolean();

export const customerSchema = z.object({
  code: codeText("顧客コード"),
  name: requiredText("会社名"),
  kana: kanaText(),
  shortName: optionalText("略称", 30),
  postalCode: postalCodeText(),
  address: optionalText("住所"),
  phone: phoneText("電話番号"),
  fax: phoneText("FAX番号"),
  contactName: optionalText("担当者名", 50),
  contactDept: optionalText("担当部署", 50),
  email: emailText(),
  paymentTermId: refId("支払条件"),
  salesRepId: optionalRefId(),
  creditLimit: numberValue("与信限度額", { int: true, min: 0, max: 100_000_000_000 }),
  note: optionalText("備考", 500),
  active,
});

export const supplierSchema = z.object({
  code: codeText("仕入先コード"),
  name: requiredText("会社名"),
  kana: kanaText(),
  shortName: optionalText("略称", 30),
  postalCode: postalCodeText(),
  address: optionalText("住所"),
  phone: phoneText("電話番号"),
  fax: phoneText("FAX番号"),
  contactName: optionalText("担当者名", 50),
  email: emailText(),
  tradeTerms: optionalText("取引条件", 300),
  paymentTermId: refId("支払条件"),
  leadTimeDays: numberValue("標準リードタイム", { int: true, min: 0, max: 365 }),
  note: optionalText("備考", 500),
  active,
});

export const employeeSchema = z
  .object({
    code: codeText("社員番号", 10),
    name: requiredText("氏名", 50),
    kana: kanaText(),
    departmentId: refId("部門"),
    position: optionalText("役職", 30),
    employmentType: z.enum(EMPLOYMENT_TYPES, { error: "雇用区分を選んでください" }),
    hireDate: dateText("入社日"),
    email: emailText(),
    extension: optionalText("内線", 10),
    hourlyCost: numberValue("工数単価", { int: true, min: 0, max: 100_000 }),
    workStart: timeText("始業時刻"),
    workEnd: timeText("終業時刻"),
    breakMinutes: numberValue("休憩時間", { int: true, min: 0, max: 480 }),
    active,
  })
  .superRefine((v, ctx) => {
    const start = hmToMinutes(v.workStart);
    const end = hmToMinutes(v.workEnd);
    if (end <= start) ctx.addIssue({ code: "custom", path: ["workEnd"], message: "終業時刻は始業時刻より後にしてください" });
    else if (v.breakMinutes >= end - start) ctx.addIssue({ code: "custom", path: ["breakMinutes"], message: "休憩時間は勤務時間より短くしてください" });
  });

export const departmentSchema = z.object({
  code: codeText("部門コード", 10),
  name: requiredText("部門名", 50),
  kind: z.enum(["indirect", "production"], { error: "区分を選んでください" }),
  sortOrder: numberValue("並び順", { int: true, min: 0, max: 9999 }),
  active,
});

export const bomLineSchema = z.object({
  materialId: refId("材料"),
  quantityPerUnit: numberValue("使用量", { positive: true, max: 100_000, decimals: 4 }),
});

export const routingStepSchema = z.object({
  processId: refId("工程"),
  setupMinutes: numberValue("段取時間", { min: 0, max: 10_000, decimals: 1 }),
  minutesPerUnit: numberValue("標準時間", { positive: true, max: 10_000, decimals: 2 }),
});

export const productSchema = z
  .object({
    code: codeText("品番", 30),
    name: requiredText("品名"),
    category: optionalText("分類", 30),
    drawingNo: optionalText("図番", 40),
    unitId: refId("単位"),
    standardPrice: numberValue("標準単価", { min: 0, max: 1_000_000_000, decimals: 2 }),
    standardCost: numberValue("標準原価", { min: 0, max: 1_000_000_000, decimals: 2 }),
    bom: z.array(bomLineSchema).max(30, "材料は30行までです"),
    routing: z.array(routingStepSchema).min(1, "標準工程を1つ以上登録してください").max(20, "標準工程は20行までです"),
    locationId: refId("保管場所"),
    safetyStock: numberValue("安全在庫", { min: 0, max: 10_000_000, decimals: 3 }),
    leadTimeDays: numberValue("標準製造日数", { int: true, min: 1, max: 365 }),
    note: optionalText("備考", 500),
    active,
  })
  .superRefine((v, ctx) => {
    const seen = new Set<string>();
    v.bom.forEach((line, i) => {
      if (!line.materialId) return;
      if (seen.has(line.materialId)) ctx.addIssue({ code: "custom", path: ["bom", i, "materialId"], message: "同じ材料が2回あります。1行にまとめてください" });
      seen.add(line.materialId);
    });
  });

export const materialSchema = z
  .object({
    code: codeText("材料コード"),
    name: requiredText("材料名"),
    grade: optionalText("材質", 30),
    spec: optionalText("規格", 60),
    unitId: refId("単位"),
    unitPrice: numberValue("単価", { min: 0, max: 100_000_000, decimals: 2 }),
    safetyStock: numberValue("安全在庫", { min: 0, max: 10_000_000, decimals: 3 }),
    reorderPoint: numberValue("発注点", { min: 0, max: 10_000_000, decimals: 3 }),
    reorderQty: numberValue("標準発注量", { positive: true, max: 10_000_000, decimals: 3 }),
    supplierId: refId("主仕入先"),
    locationId: refId("保管場所"),
    note: optionalText("備考", 500),
    active,
  })
  .superRefine((v, ctx) => {
    if (v.reorderPoint < v.safetyStock) ctx.addIssue({ code: "custom", path: ["reorderPoint"], message: "発注点は安全在庫以上にしてください" });
  });

export const processSchema = z.object({
  code: codeText("工程コード", 10),
  name: requiredText("工程名", 30),
  departmentId: refId("担当部門"),
  chargeRate: numberValue("チャージ", { int: true, min: 0, max: 1_000_000 }),
  sortOrder: numberValue("並び順", { int: true, min: 0, max: 9999 }),
  description: optionalText("説明", 300),
  active,
});

export const unitSchema = z.object({
  code: codeText("単位コード", 10),
  name: requiredText("単位名", 10),
  allowDecimal: z.boolean(),
  active,
});

export const locationSchema = z.object({
  code: codeText("保管場所コード", 10),
  name: requiredText("保管場所名", 50),
  kind: z.enum(["material", "product", "wip"], { error: "区分を選んでください" }),
  note: optionalText("備考", 300),
  active,
});

/** 締日・支払日：1〜28日、または末日（99） */
const dayOfMonth = (label: string) =>
  numberValue(label, { int: true, min: 1, max: END_OF_MONTH }).refine((v) => v <= 28 || v === END_OF_MONTH, `${label}は1〜28日か末日を選んでください`);

export const paymentTermSchema = z.object({
  code: codeText("支払条件コード", 10),
  name: requiredText("名称", 50),
  closingDay: dayOfMonth("締日"),
  paymentMonthOffset: numberValue("支払月", { int: true, min: 0, max: 3 }),
  paymentDay: dayOfMonth("支払日"),
  method: z.enum(PAYMENT_METHODS, { error: "支払方法を選んでください" }),
  active,
});

export type CustomerInput = z.input<typeof customerSchema>;
export type SupplierInput = z.input<typeof supplierSchema>;
export type EmployeeInput = z.input<typeof employeeSchema>;
export type DepartmentInput = z.input<typeof departmentSchema>;
export type ProductInput = z.input<typeof productSchema>;
export type MaterialInput = z.input<typeof materialSchema>;
export type ProcessInput = z.input<typeof processSchema>;
export type UnitInput = z.input<typeof unitSchema>;
export type LocationInput = z.input<typeof locationSchema>;
export type PaymentTermInput = z.input<typeof paymentTermSchema>;
