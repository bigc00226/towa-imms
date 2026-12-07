import type { ID } from "@/types/common";
import type { CompanyProfile, RoundingMode } from "@/types/database";
import { ensure, getOrThrow, writeAudit, type Service } from "./core";

export const setCurrentUser: Service<{ employeeId: ID }, void> = (db, input) => {
  const employee = getOrThrow(db.employees, input.employeeId, "社員");
  ensure(employee.active, "在籍していない社員は選べません");
  db.settings.currentUserId = employee.id;
};

export interface SettingsInput {
  company: CompanyProfile;
  taxRate: number;
  taxRounding: RoundingMode;
  fiscalYearStartMonth: number;
}

export const updateSettings: Service<SettingsInput, void> = (db, input, ctx) => {
  ensure(input.company.name.trim().length > 0, "会社名を入力してください");
  ensure(Number.isFinite(input.taxRate) && input.taxRate >= 0 && input.taxRate <= 100, "消費税率は0〜100の数で入力してください");
  ensure(Number.isInteger(input.fiscalYearStartMonth) && input.fiscalYearStartMonth >= 1 && input.fiscalYearStartMonth <= 12, "期首月は1〜12で入力してください");
  ensure(/^(T\d{13})?$/.test(input.company.invoiceRegistrationNo.trim()), "登録番号は T に続けて13桁の数字で入力してください");
  db.settings.company = {
    ...input.company,
    name: input.company.name.trim(),
    invoiceRegistrationNo: input.company.invoiceRegistrationNo.trim(),
    bankAccounts: input.company.bankAccounts.map((b) => b.trim()).filter(Boolean),
  };
  db.settings.taxRate = input.taxRate;
  db.settings.taxRounding = input.taxRounding;
  db.settings.fiscalYearStartMonth = input.fiscalYearStartMonth;
  writeAudit(db, ctx, { entityType: "settings", entityId: "settings", entityLabel: "システム設定", action: "更新", summary: "自社情報・税の設定を更新" });
};
