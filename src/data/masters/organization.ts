import type { ISODateTime, TimeHM } from "@/types/common";
import type { Department, Employee, EmploymentType } from "@/types/masters";
import { COMPANY_MAIL_DOMAIN } from "./company";
import { audited } from "./common";

export const DEPT = {
  executive: "dep-01",
  admin: "dep-02",
  sales: "dep-03",
  planning: "dep-04",
  machining: "dep-05",
  finishing: "dep-06",
  purchasing: "dep-07",
  accounting: "dep-08",
} as const;

const DEPARTMENT_ROWS: [string, string, string, Department["kind"]][] = [
  [DEPT.executive, "D10", "役員", "indirect"],
  [DEPT.admin, "D20", "管理部", "indirect"],
  [DEPT.sales, "D30", "営業部", "indirect"],
  [DEPT.planning, "D40", "生産管理部", "indirect"],
  [DEPT.machining, "D51", "製造一課（切削加工）", "production"],
  [DEPT.finishing, "D52", "製造二課（仕上・検査）", "production"],
  [DEPT.purchasing, "D60", "購買部", "indirect"],
  [DEPT.accounting, "D70", "経理部", "indirect"],
];

export function buildDepartments(at: ISODateTime): Department[] {
  return DEPARTMENT_ROWS.map(([id, code, name, kind], i) => ({
    ...audited(id, at),
    code,
    name,
    kind,
    sortOrder: (i + 1) * 10,
    active: true,
  }));
}

interface EmployeeRow {
  id: string;
  code: string;
  name: string;
  kana: string;
  dept: string;
  position: string;
  type: EmploymentType;
  hireDate: string;
  mail: string;
  ext: string;
  hourlyCost: number;
  start?: TimeHM;
  end?: TimeHM;
  active?: boolean;
}

/** 社員（id は業務データから参照するため固定） */
const EMPLOYEE_ROWS: EmployeeRow[] = [
  { id: "emp-001", code: "1001", name: "東 和彦", kana: "アズマ カズヒコ", dept: DEPT.executive, position: "代表取締役", type: "正社員", hireDate: "1996-04-01", mail: "k.azuma", ext: "100", hourlyCost: 6500 },
  { id: "emp-002", code: "1012", name: "田中 健一", kana: "タナカ ケンイチ", dept: DEPT.admin, position: "部長", type: "正社員", hireDate: "2003-04-01", mail: "k.tanaka", ext: "110", hourlyCost: 4200 },
  { id: "emp-003", code: "1045", name: "森 早苗", kana: "モリ サナエ", dept: DEPT.admin, position: "主任", type: "正社員", hireDate: "2011-04-01", mail: "s.mori", ext: "111", hourlyCost: 3100 },
  { id: "emp-004", code: "1018", name: "山本 直樹", kana: "ヤマモト ナオキ", dept: DEPT.sales, position: "部長", type: "正社員", hireDate: "2005-04-01", mail: "n.yamamoto", ext: "200", hourlyCost: 4300 },
  { id: "emp-005", code: "1052", name: "中村 美咲", kana: "ナカムラ ミサキ", dept: DEPT.sales, position: "主任", type: "正社員", hireDate: "2013-04-01", mail: "m.nakamura", ext: "201", hourlyCost: 3300 },
  { id: "emp-006", code: "1078", name: "吉田 翔太", kana: "ヨシダ ショウタ", dept: DEPT.sales, position: "", type: "正社員", hireDate: "2019-04-01", mail: "s.yoshida", ext: "202", hourlyCost: 2800 },
  { id: "emp-007", code: "1083", name: "岡田 恵", kana: "オカダ メグミ", dept: DEPT.sales, position: "営業事務", type: "契約社員", hireDate: "2021-07-01", mail: "m.okada", ext: "203", hourlyCost: 2300 },
  { id: "emp-008", code: "1024", name: "佐藤 和也", kana: "サトウ カズヤ", dept: DEPT.planning, position: "課長", type: "正社員", hireDate: "2007-04-01", mail: "k.sato", ext: "300", hourlyCost: 3900 },
  { id: "emp-009", code: "1061", name: "小林 由紀", kana: "コバヤシ ユキ", dept: DEPT.planning, position: "主任", type: "正社員", hireDate: "2015-04-01", mail: "y.kobayashi", ext: "301", hourlyCost: 3100 },
  { id: "emp-010", code: "1081", name: "石井 亮", kana: "イシイ リョウ", dept: DEPT.planning, position: "", type: "正社員", hireDate: "2020-04-01", mail: "r.ishii", ext: "302", hourlyCost: 2700 },
  { id: "emp-011", code: "1015", name: "松本 拓也", kana: "マツモト タクヤ", dept: DEPT.machining, position: "課長", type: "正社員", hireDate: "2004-04-01", mail: "t.matsumoto", ext: "410", hourlyCost: 3800 },
  { id: "emp-012", code: "1033", name: "井上 誠", kana: "イノウエ マコト", dept: DEPT.machining, position: "班長", type: "正社員", hireDate: "2009-04-01", mail: "m.inoue", ext: "411", hourlyCost: 3300 },
  { id: "emp-013", code: "1057", name: "木村 大輔", kana: "キムラ ダイスケ", dept: DEPT.machining, position: "", type: "正社員", hireDate: "2014-04-01", mail: "d.kimura", ext: "412", hourlyCost: 2900 },
  { id: "emp-014", code: "1066", name: "林 隆之", kana: "ハヤシ タカユキ", dept: DEPT.machining, position: "", type: "正社員", hireDate: "2016-10-01", mail: "t.hayashi", ext: "412", hourlyCost: 2800 },
  { id: "emp-015", code: "1008", name: "清水 浩二", kana: "シミズ コウジ", dept: DEPT.machining, position: "", type: "嘱託", hireDate: "1998-04-01", mail: "k.shimizu", ext: "412", hourlyCost: 2600 },
  { id: "emp-016", code: "1085", name: "山口 拓海", kana: "ヤマグチ タクミ", dept: DEPT.machining, position: "", type: "正社員", hireDate: "2022-04-01", mail: "t.yamaguchi", ext: "413", hourlyCost: 2400 },
  { id: "emp-017", code: "1091", name: "斎藤 健太", kana: "サイトウ ケンタ", dept: DEPT.machining, position: "", type: "契約社員", hireDate: "2024-10-01", mail: "k.saito", ext: "413", hourlyCost: 2200 },
  { id: "emp-018", code: "1027", name: "藤田 裕介", kana: "フジタ ユウスケ", dept: DEPT.finishing, position: "課長", type: "正社員", hireDate: "2008-04-01", mail: "y.fujita", ext: "420", hourlyCost: 3700 },
  { id: "emp-019", code: "1049", name: "阿部 陽子", kana: "アベ ヨウコ", dept: DEPT.finishing, position: "検査主任", type: "正社員", hireDate: "2012-04-01", mail: "y.abe", ext: "421", hourlyCost: 3000 },
  { id: "emp-020", code: "1070", name: "池田 剛", kana: "イケダ ツヨシ", dept: DEPT.finishing, position: "", type: "正社員", hireDate: "2017-04-01", mail: "t.ikeda", ext: "422", hourlyCost: 2700 },
  { id: "emp-021", code: "1088", name: "橋本 勇気", kana: "ハシモト ユウキ", dept: DEPT.finishing, position: "", type: "パート", hireDate: "2023-06-01", mail: "y.hashimoto", ext: "422", hourlyCost: 1900, start: "09:00", end: "16:00" },
  { id: "emp-022", code: "1030", name: "山崎 学", kana: "ヤマザキ マナブ", dept: DEPT.purchasing, position: "課長", type: "正社員", hireDate: "2008-10-01", mail: "m.yamazaki", ext: "500", hourlyCost: 3600 },
  { id: "emp-023", code: "1074", name: "前田 由香", kana: "マエダ ユカ", dept: DEPT.purchasing, position: "", type: "正社員", hireDate: "2018-04-01", mail: "y.maeda", ext: "501", hourlyCost: 2600 },
  { id: "emp-024", code: "1021", name: "西村 和美", kana: "ニシムラ カズミ", dept: DEPT.accounting, position: "課長", type: "正社員", hireDate: "2006-04-01", mail: "k.nishimura", ext: "600", hourlyCost: 3700 },
  { id: "emp-025", code: "1080", name: "原田 真理子", kana: "ハラダ マリコ", dept: DEPT.accounting, position: "", type: "パート", hireDate: "2020-09-01", mail: "m.harada", ext: "601", hourlyCost: 1800, start: "09:30", end: "15:30" },
  { id: "emp-026", code: "1002", name: "大野 修", kana: "オオノ オサム", dept: DEPT.machining, position: "", type: "嘱託", hireDate: "1990-04-01", mail: "o.ono", ext: "", hourlyCost: 2500, active: false },
];

function breakFor(start: TimeHM, end: TimeHM): number {
  const minutes = (Number(end.slice(0, 2)) * 60 + Number(end.slice(3))) - (Number(start.slice(0, 2)) * 60 + Number(start.slice(3)));
  // 6時間を超える勤務は休憩60分、6時間以下は45分
  return minutes > 6 * 60 ? 60 : 45;
}

export function buildEmployees(at: ISODateTime): Employee[] {
  return EMPLOYEE_ROWS.map((r) => {
    const workStart = r.start ?? "08:30";
    const workEnd = r.end ?? "17:30";
    return {
      ...audited(r.id, at),
      code: r.code,
      name: r.name,
      kana: r.kana,
      departmentId: r.dept,
      position: r.position,
      employmentType: r.type,
      hireDate: r.hireDate,
      email: r.active === false ? "" : `${r.mail}@${COMPANY_MAIL_DOMAIN}`,
      extension: r.ext,
      hourlyCost: r.hourlyCost,
      workStart,
      workEnd,
      breakMinutes: breakFor(workStart, workEnd),
      active: r.active ?? true,
    };
  });
}

/** 役割ごとの担当者（業務シミュレーションで操作者として使う） */
export const STAFF = {
  president: "emp-001",
  adminManager: "emp-002",
  salesReps: ["emp-004", "emp-005", "emp-006"],
  salesAssistant: "emp-007",
  planners: ["emp-008", "emp-009", "emp-010"],
  machiningLeader: "emp-012",
  finishingLeader: "emp-018",
  buyers: ["emp-022", "emp-023"],
  accountants: ["emp-024", "emp-025"],
} as const;
