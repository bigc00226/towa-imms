import { format } from "date-fns";
import { defaultCompanyHolidays } from "@/lib/dates";
import { SCHEMA_VERSION, type Database } from "@/types/database";
import { buildMasters, COMPANY_PROFILE } from "./masters";
import { simulateBusiness } from "./seed/simulator";

/** 空のデータ（マスタも取引もない） */
function emptyDatabase(baseDate: Date): Database {
  const year = baseDate.getFullYear();
  return {
    meta: {
      schemaVersion: SCHEMA_VERSION,
      createdAt: baseDate.toISOString(),
      seedBaseDate: format(baseDate, "yyyy-MM-dd"),
      savedAt: null,
    },
    settings: {
      company: { ...COMPANY_PROFILE, bankAccounts: [...COMPANY_PROFILE.bankAccounts] },
      taxRate: 10,
      taxRounding: "floor",
      fiscalYearStartMonth: 4,
      companyHolidays: defaultCompanyHolidays([year - 2, year - 1, year, year + 1]),
      currentUserId: null,
    },
    counters: {},
    departments: [],
    employees: [],
    customers: [],
    suppliers: [],
    products: [],
    materials: [],
    processes: [],
    units: [],
    locations: [],
    paymentTerms: [],
    quotations: [],
    salesOrders: [],
    purchaseOrders: [],
    receipts: [],
    productionOrders: [],
    workSessions: [],
    workRecords: [],
    inventoryTransactions: [],
    stocktakes: [],
    shipments: [],
    sales: [],
    invoices: [],
    payments: [],
    attendance: [],
    auditLogs: [],
  };
}

/**
 * 初期データを作る。
 * マスタを登録し、基準日（初回起動日、または「初期状態へ戻す」を実行した日）の前日までの
 * 約12か月分の業務を、本番と同じ業務処理で日付順に再生して取引データを作る。
 */
export function createInitialData(baseDate: Date): Database {
  const db = createMasterData(baseDate);
  simulateBusiness(db, baseDate);
  return db;
}

/** マスタだけを登録したデータ（取引はない） */
export function createMasterData(baseDate: Date): Database {
  const db = emptyDatabase(baseDate);
  const mastersAt = new Date(baseDate.getFullYear() - 1, baseDate.getMonth() - 1, 1, 9, 0).toISOString();
  Object.assign(db, buildMasters(mastersAt));
  return db;
}

/** 読み込み前に画面へ渡す空のデータ（表示はされない） */
export function createEmptyDatabase(): Database {
  return emptyDatabase(new Date(0));
}
