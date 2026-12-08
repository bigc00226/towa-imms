import { beforeAll, describe, expect, it } from "vitest";
import { createInitialData } from "@/data/initial-data";
import { countBusinessDays } from "@/lib/dates";
import { backupFileName, BACKUP_FORMAT, createBackupText, parseBackupText } from "@/lib/storage/backup";
import { auditRows } from "@/selectors/audit-views";
import { entityHref } from "@/selectors/entity-links";
import { businessNotices } from "@/selectors/notifications";
import { normalizeQuery, searchEntries, searchIndex } from "@/selectors/search";
import { createContext, DomainError, runService, type Service } from "@/services/core";
import { addCompanyHolidays, holidayConflict, removeCompanyHoliday, updateSettings, type SettingsInput } from "@/services/settings";
import { SCHEMA_VERSION, type Database } from "@/types/database";

/**
 * システム設定（自社情報・税・会社休日）、バックアップと復元、操作ログ、全体検索、業務通知の追加分。
 */

const NOW = new Date(2026, 11, 8, 9, 0);
let base: Database;

beforeAll(() => {
  base = createInitialData(NOW);
});

function exec<I, R>(db: Database, service: Service<I, R>, input: I): { db: Database; result: R } {
  return runService(db, service, input, createContext("emp-001", NOW));
}

function fails<I, R>(db: Database, service: Service<I, R>, input: I): DomainError {
  try {
    exec(db, service, input);
  } catch (e) {
    expect(e).toBeInstanceOf(DomainError);
    return e as DomainError;
  }
  throw new Error("業務ルールで止まらなかった");
}

function settingsInput(db: Database): SettingsInput {
  const s = db.settings;
  return { company: { ...s.company, bankAccounts: [...s.company.bankAccounts] }, taxRate: s.taxRate, taxRounding: s.taxRounding, fiscalYearStartMonth: s.fiscalYearStartMonth };
}

describe("自社情報・税の設定", () => {
  it("初期データの設定は入力チェックを通り、何も変えなければ記録しない", () => {
    const { db, result } = exec(base, updateSettings, settingsInput(base));
    expect(result).toBe(0);
    expect(db.auditLogs.length).toBe(base.auditLogs.length);
  });

  it("変えた項目だけを変更前・変更後つきで記録し、入力を整えて保存する", () => {
    const input = settingsInput(base);
    input.taxRate = 8;
    input.taxRounding = "round";
    // 全角・小文字で入れた登録番号、空行のある振込先（画面では1行に1口座の文字列）
    input.company = { ...input.company, invoiceRegistrationNo: "ｔ１２３４５６７８９０１２３", bankAccounts: "  A銀行 本店 普通 1111111 \n\nB銀行 支店 当座 2222222" };
    const { db, result } = exec(base, updateSettings, input);
    expect(result).toBe(4);
    expect(db.settings.taxRate).toBe(8);
    expect(db.settings.company.invoiceRegistrationNo).toBe("T1234567890123");
    expect(db.settings.company.bankAccounts).toEqual(["A銀行 本店 普通 1111111", "B銀行 支店 当座 2222222"]);
    const log = db.auditLogs.at(-1)!;
    expect(log.entityType).toBe("settings");
    expect(log.userId).toBe("emp-001");
    expect(log.changes.map((c) => c.label)).toEqual(["登録番号", "振込先", "消費税率", "端数処理"]);
    expect(log.changes.find((c) => c.label === "消費税率")).toEqual({ label: "消費税率", before: "10%", after: "8%" });
    expect(log.changes.find((c) => c.label === "端数処理")!.after).toBe("四捨五入");
    // 登録済みの伝票の税率は変わらない
    expect(db.salesOrders.every((o, i) => o.taxRate === base.salesOrders[i]!.taxRate)).toBe(true);
  });

  it("誤った入力は、原因の項目を示して止める", () => {
    const bad = (patch: (i: SettingsInput) => void) => {
      const input = settingsInput(base);
      patch(input);
      return fails(base, updateSettings, input);
    };
    expect(bad((i) => (i.company = { ...i.company, name: " " })).field).toBe("company.name");
    expect(bad((i) => (i.company = { ...i.company, invoiceRegistrationNo: "T123" })).field).toBe("company.invoiceRegistrationNo");
    expect(bad((i) => (i.company = { ...i.company, phone: "abc" })).field).toBe("company.phone");
    expect(bad((i) => (i.company = { ...i.company, bankAccounts: ["1", "2", "3", "4"] })).message).toContain("3口座まで");
    expect(bad((i) => (i.taxRate = 101)).field).toBe("taxRate");
    expect(bad((i) => (i.fiscalYearStartMonth = 13)).field).toBe("fiscalYearStartMonth");
  });
});

describe("会社休日", () => {
  it("平日を追加すると営業日から外れ、削除すると営業日に戻る", () => {
    // 2026-11-04（水）は祝日でも初期の会社休日でもない
    expect(holidayConflict("2026-11-04")).toBeNull();
    const before = countBusinessDays("2026-11-01", "2026-11-30", new Set(base.settings.companyHolidays));
    const added = exec(base, addCompanyHolidays, { dates: ["2026-11-04"] });
    expect(added.result).toBe(1);
    expect(countBusinessDays("2026-11-01", "2026-11-30", new Set(added.db.settings.companyHolidays))).toBe(before - 1);
    expect(added.db.settings.companyHolidays).toEqual([...added.db.settings.companyHolidays].sort());
    expect(added.db.auditLogs.at(-1)!.action).toBe("会社休日を追加");

    const removed = exec(added.db, removeCompanyHoliday, { date: "2026-11-04" });
    expect(countBusinessDays("2026-11-01", "2026-11-30", new Set(removed.db.settings.companyHolidays))).toBe(before);
    expect(fails(removed.db, removeCompanyHoliday, { date: "2026-11-04" }).message).toContain("登録されていません");
  });

  it("土日・祝日・登録済みの日は1日ずつの追加では止め、まとめて追加するときは飛ばす", () => {
    expect(fails(base, addCompanyHolidays, { dates: ["2026-11-07"] }).message).toContain("土曜日");
    expect(fails(base, addCompanyHolidays, { dates: ["2026-11-03"] }).message).toContain("文化の日");
    expect(fails(base, addCompanyHolidays, { dates: ["2026-12-29"] }).message).toContain("すでに会社休日");
    expect(fails(base, addCompanyHolidays, { dates: ["2026-13-01"] }).field).toBe("date");
    // 2026年の標準（年末年始・夏季休暇）は初期データに入っているので、追加は0日
    expect(exec(base, addCompanyHolidays, { dates: ["2026-12-29", "2026-12-30", "2026-11-07"], skipConflicts: true }).result).toBe(0);
  });
});

describe("バックアップと復元", () => {
  it("書き出したファイルを読み込むと、同じ業務データに戻る", () => {
    const text = createBackupText(base, NOW);
    expect(JSON.parse(text).format).toBe(BACKUP_FORMAT);
    const parsed = parseBackupText(text);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.db).toEqual(JSON.parse(JSON.stringify(base)));
    expect(parsed.exportedAt).toBe(NOW.toISOString());
    expect(backupFileName(NOW)).toBe("業務データ_バックアップ_20261208_0900.json");
  });

  it("業務データそのもの（形式の名前なし）も読み込める", () => {
    const parsed = parseBackupText(JSON.stringify(base));
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.exportedAt).toBeNull();
  });

  it("壊れたファイル・別のファイル・欠けたデータ・新しい版のデータは読み込まない", () => {
    const reason = (text: string) => {
      const r = parseBackupText(text);
      expect(r.ok).toBe(false);
      return r.ok ? "" : r.reason;
    };
    expect(reason("{not json")).toContain("読み取れませんでした");
    expect(reason(JSON.stringify({ hello: "world" }))).toContain("このシステムのバックアップではありません");
    const missing = JSON.parse(JSON.stringify(base)) as Record<string, unknown>;
    delete missing.invoices;
    expect(reason(JSON.stringify(missing))).toContain("欠けています");
    const noSettings = { ...JSON.parse(JSON.stringify(base)), settings: null };
    expect(reason(JSON.stringify(noSettings))).toContain("欠けています");
    const newer = { ...JSON.parse(JSON.stringify(base)), meta: { ...base.meta, schemaVersion: SCHEMA_VERSION + 1 } };
    expect(reason(JSON.stringify({ format: BACKUP_FORMAT, data: newer }))).toContain("新しい版");
  });
});

describe("操作ログとリンク", () => {
  it("新しい順に並び、操作者の名前と対象の画面が分かる", () => {
    const rows = auditRows(base);
    expect(rows.length).toBe(base.auditLogs.length);
    expect(rows.every((r, i) => i === 0 || rows[i - 1]!.log.at >= r.log.at)).toBe(true);
    const withUser = rows.find((r) => r.log.userId)!;
    expect(withUser.userName).toBe(base.employees.find((e) => e.id === withUser.log.userId)!.name);
    const invoiceLog = rows.find((r) => r.log.entityType === "invoice")!;
    expect(invoiceLog.href).toBe(`/invoices/${invoiceLog.log.entityId}`);
  });

  it("詳細画面のあるデータは詳細へ、ないものは一覧へ。削除したデータはリンクにしない", () => {
    const order = base.salesOrders[0]!;
    expect(entityHref(base, "salesOrder", order.id)).toBe(`/orders/${order.id}`);
    expect(entityHref(base, "salesOrder", "deleted-id")).toBeNull();
    expect(entityHref(base, "department", "any")).toBe("/masters/departments");
    const att = base.attendance[0]!;
    expect(entityHref(base, "attendance", att.id)).toBe(`/attendance?date=${att.date}`);
    const st = base.stocktakes[0]!;
    expect(entityHref(base, "stocktake", st.id)).toBe(`/inventory/stocktaking?id=${st.id}`);
  });
});

describe("全体検索", () => {
  it("番号が一致するものを先頭に出し、全角・小文字で入れても探せる", () => {
    const index = searchIndex(base);
    const inv = base.invoices[0]!;
    const result = searchEntries(index, inv.number);
    expect(result[0]!.entries[0]!.code).toBe(inv.number);
    const fuzzy = searchEntries(index, inv.number.toLowerCase().replace(/[A-Z0-9-]/gi, (c) => String.fromCharCode(c.charCodeAt(0) + 0xfee0)));
    expect(fuzzy[0]!.entries[0]!.code).toBe(inv.number);
    expect(normalizeQuery("　ＱＴ－２６１２　")).toBe("qt-2612");
  });

  it("空白で区切った語はすべてを含むものだけ。区分ごとに上限まで出し、件数を数える", () => {
    const index = searchIndex(base);
    const customer = base.customers[0]!;
    const all = searchEntries(index, customer.name, 1000);
    const docs = all.find((g) => g.id === "document")!;
    expect(docs.total).toBe(docs.entries.length);
    const limited = searchEntries(index, customer.name, 3).find((g) => g.id === "document")!;
    expect(limited.entries.length).toBe(Math.min(3, docs.total));
    expect(limited.total).toBe(docs.total);
    const narrowed = searchEntries(index, `${customer.name} 請求`, 1000);
    expect(narrowed.flatMap((g) => g.entries).length).toBeLessThanOrEqual(all.flatMap((g) => g.entries).length);
    expect(searchEntries(index, "該当しない語ｘｙｚ")).toEqual([]);
    expect(searchEntries(index, "   ")).toEqual([]);
  });

  it("マスタはコード・名称・フリガナで探せる", () => {
    const index = searchIndex(base);
    const product = base.products[0]!;
    expect(searchEntries(index, product.code).find((g) => g.id === "item")!.entries[0]!.href).toBe(`/masters/products/${product.id}`);
    const employee = base.employees[0]!;
    expect(searchEntries(index, employee.kana).find((g) => g.id === "employee")!.entries.some((e) => e.href === `/masters/employees/${employee.id}`)).toBe(true);
  });
});

describe("業務通知（追加分）", () => {
  it("未消込の入金・売上未確定の出荷・終了していない作業を知らせる", () => {
    const db = structuredClone(base);
    // 未消込の入金：消込を外す
    const payment = db.payments.find((p) => p.allocations.length > 0)!;
    payment.allocations = [];
    // 売上未確定：出荷済みの出荷の売上を外したことにする
    const shipment = db.shipments.find((s) => s.state === "shipped" && s.saleId)!;
    shipment.saleId = null;
    // 前日に開始した作業
    const order = db.productionOrders.find((o) => o.status === "in_progress")!;
    db.workSessions.push({ id: "ws-test", employeeId: db.employees[0]!.id, productionOrderId: order.id, stepId: order.steps[0]!.id, startedAt: "2026-12-07T08:30" });

    const notices = businessNotices(db, "2026-12-08");
    const unallocated = notices.find((n) => n.id === `unallocated-${payment.id}`)!;
    expect(unallocated.category).toBe("請求");
    expect(unallocated.href).toBe(`/payments/${payment.id}`);
    const unsold = notices.find((n) => n.id === `unsold-${shipment.id}`)!;
    expect(unsold.severity).toBe(shipment.shipDate! < "2026-12-08" ? "warning" : "info");
    const session = notices.find((n) => n.id === "session-ws-test")!;
    expect(session.category).toBe("工数");
    expect(session.detail).toContain(order.number);
    // 今日始めた作業は知らせない
    db.workSessions[db.workSessions.length - 1]!.startedAt = "2026-12-08T08:30";
    expect(businessNotices(structuredClone(db), "2026-12-08").some((n) => n.id === "session-ws-test")).toBe(false);
  });
});
