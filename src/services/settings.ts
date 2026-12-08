import { getDay } from "date-fns";
import { holidayName, isValidISODate, parseDate } from "@/lib/dates";
import { companySettingsSchema, type CompanySettingsInput } from "@/lib/validation/settings";
import type { ID, ISODate } from "@/types/common";
import type { RoundingMode } from "@/types/database";
import { diffFields, ensure, getOrThrow, parseInput, writeAudit, type Service } from "./core";

export const setCurrentUser: Service<{ employeeId: ID }, void> = (db, input) => {
  const employee = getOrThrow(db.employees, input.employeeId, "社員");
  ensure(employee.active, "在籍していない社員は選べません");
  db.settings.currentUserId = employee.id;
};

export type SettingsInput = CompanySettingsInput;

const ROUNDING_LABEL: Record<RoundingMode, string> = { floor: "切り捨て", round: "四捨五入", ceil: "切り上げ" };

const SETTINGS_LABELS = {
  name: "会社名",
  nameEn: "英文社名",
  postalCode: "郵便番号",
  address: "住所",
  phone: "電話番号",
  fax: "FAX番号",
  representative: "代表者",
  invoiceRegistrationNo: "登録番号",
  bankAccounts: "振込先",
  taxRate: "消費税率",
  taxRounding: "端数処理",
  fiscalYearStartMonth: "期首月",
} as const;

type FlatSettings = Record<keyof typeof SETTINGS_LABELS, unknown>;

function formatSetting(key: keyof FlatSettings, value: unknown): string {
  if (key === "bankAccounts") return (value as string[]).join(" / ");
  if (key === "taxRate") return `${value}%`;
  if (key === "taxRounding") return ROUNDING_LABEL[value as RoundingMode];
  if (key === "fiscalYearStartMonth") return `${value}月`;
  return value === null || value === undefined ? "" : String(value);
}

/**
 * 自社情報・税と端数処理・期首月を更新する。変わった項目の数を返す（0なら何もしない）。
 * 税率と端数処理は、これから作る伝票に使う（登録済みの伝票は作ったときの税率のまま）。
 */
export const updateSettings: Service<SettingsInput, number> = (db, input, ctx) => {
  const data = parseInput(companySettingsSchema, input);
  const s = db.settings;
  const before: FlatSettings = { ...s.company, taxRate: s.taxRate, taxRounding: s.taxRounding, fiscalYearStartMonth: s.fiscalYearStartMonth };
  const after: FlatSettings = { ...data.company, taxRate: data.taxRate, taxRounding: data.taxRounding, fiscalYearStartMonth: data.fiscalYearStartMonth };
  const changes = diffFields(before, after, SETTINGS_LABELS, formatSetting);
  if (changes.length === 0) return 0;
  s.company = { ...data.company, bankAccounts: [...data.company.bankAccounts] };
  s.taxRate = data.taxRate;
  s.taxRounding = data.taxRounding;
  s.fiscalYearStartMonth = data.fiscalYearStartMonth;
  writeAudit(db, ctx, { entityType: "settings", entityId: "settings", entityLabel: "自社情報・税", action: "更新", summary: `自社情報・税の設定を更新（${changes.length}項目）`, changes });
  return changes.length;
};

const WEEKDAY = ["日", "月", "火", "水", "木", "金", "土"];

/** 会社休日として登録できない理由（土日・祝日は、もともと休み） */
export function holidayConflict(date: ISODate): string | null {
  const d = parseDate(date);
  const dow = getDay(d);
  if (dow === 0 || dow === 6) return `${WEEKDAY[dow]}曜日のため、もともと休みです`;
  const name = holidayName(d);
  if (name) return `祝日（${name}）のため、もともと休みです`;
  return null;
}

/**
 * 会社休日を追加する。追加した日数を返す。
 * skipConflicts が true のとき（標準の休日をまとめて追加するとき）は、土日・祝日・登録済みの日を飛ばす。
 * false のとき（1日ずつ追加するとき）は、それらを理由つきで止める。
 */
export const addCompanyHolidays: Service<{ dates: ISODate[]; skipConflicts?: boolean; reason?: string }, number> = (db, input, ctx) => {
  ensure(input.dates.length > 0, "追加する日付を入力してください", "date");
  const existing = new Set(db.settings.companyHolidays);
  const added: ISODate[] = [];
  for (const date of input.dates) {
    ensure(isValidISODate(date), "日付を正しく入力してください", "date");
    const conflict = holidayConflict(date);
    if (existing.has(date)) {
      ensure(input.skipConflicts, "この日はすでに会社休日に登録されています", "date");
      continue;
    }
    if (conflict) {
      ensure(input.skipConflicts, `${conflict}。会社休日に登録する必要はありません`, "date");
      continue;
    }
    existing.add(date);
    added.push(date);
  }
  if (added.length === 0) return 0;
  db.settings.companyHolidays = [...existing].sort();
  const label = added.length === 1 ? added[0] : `${added[0]} ほか${added.length - 1}日`;
  writeAudit(db, ctx, {
    entityType: "settings",
    entityId: "settings",
    entityLabel: "会社休日",
    action: "会社休日を追加",
    summary: `会社休日に ${label} を追加${input.reason ? `（${input.reason}）` : ""}`,
    changes: [{ label: "会社休日", before: "", after: added.join(", ") }],
  });
  return added.length;
};

export const removeCompanyHoliday: Service<{ date: ISODate }, void> = (db, input, ctx) => {
  ensure(db.settings.companyHolidays.includes(input.date), "この日は会社休日に登録されていません");
  db.settings.companyHolidays = db.settings.companyHolidays.filter((d) => d !== input.date);
  writeAudit(db, ctx, {
    entityType: "settings",
    entityId: "settings",
    entityLabel: "会社休日",
    action: "会社休日を削除",
    summary: `会社休日から ${input.date} を削除（営業日に戻す）`,
    changes: [{ label: "会社休日", before: input.date, after: "" }],
  });
};
