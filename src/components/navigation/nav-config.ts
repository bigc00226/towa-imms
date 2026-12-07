import {
  Boxes,
  CalendarClock,
  ChartColumn,
  Database,
  Factory,
  Handshake,
  LayoutDashboard,
  ReceiptJapaneseYen,
  Settings,
  ShoppingCart,
  Timer,
  Truck,
  type LucideIcon,
} from "lucide-react";

export interface NavItem {
  title: string;
  href: string;
  /** 全体検索で引っかける別名 */
  keywords?: string[];
}

export interface NavGroup {
  id: string;
  title: string;
  icon: LucideIcon;
  /** 1画面だけのカテゴリ（ダッシュボード・システム設定）は href を持つ */
  href?: string;
  items?: NavItem[];
}

/** サイドバー・パンくず・全体検索で共通に使うメニュー定義 */
export const NAV_GROUPS: NavGroup[] = [
  { id: "dashboard", title: "ダッシュボード", icon: LayoutDashboard, href: "/dashboard" },
  {
    id: "sales",
    title: "営業管理",
    icon: Handshake,
    items: [
      { title: "見積管理", href: "/quotations", keywords: ["見積書", "QT"] },
      { title: "受注管理", href: "/orders", keywords: ["受注", "注文", "SO"] },
    ],
  },
  {
    id: "production",
    title: "生産管理",
    icon: Factory,
    items: [
      { title: "生産指示", href: "/production", keywords: ["製造指示", "MO"] },
      { title: "工程進捗", href: "/production/processes", keywords: ["工程管理"] },
      { title: "生産スケジュール", href: "/production/schedule", keywords: ["生産計画", "日程"] },
    ],
  },
  {
    id: "purchasing",
    title: "購買管理",
    icon: ShoppingCart,
    items: [
      { title: "発注管理", href: "/purchasing", keywords: ["発注書", "注文書", "PO"] },
      { title: "入荷登録", href: "/purchasing/receipts", keywords: ["入荷", "分納", "受入"] },
      { title: "発注残", href: "/purchasing/backorders", keywords: ["未入荷"] },
      { title: "仕入先管理", href: "/purchasing/suppliers", keywords: ["仕入先"] },
    ],
  },
  {
    id: "inventory",
    title: "在庫管理",
    icon: Boxes,
    items: [
      { title: "材料在庫", href: "/inventory/materials", keywords: ["材料", "在庫不足"] },
      { title: "製品在庫", href: "/inventory/products", keywords: ["製品", "引当"] },
      { title: "在庫処理", href: "/inventory/operations", keywords: ["入庫", "出庫", "在庫調整", "在庫移動"] },
      { title: "棚卸", href: "/inventory/stocktaking", keywords: ["実地棚卸"] },
      { title: "入出庫履歴", href: "/inventory/transactions", keywords: ["受払"] },
    ],
  },
  {
    id: "work",
    title: "工数管理",
    icon: Timer,
    items: [
      { title: "作業実績入力", href: "/work-records/entry", keywords: ["作業開始", "作業終了", "日報"] },
      { title: "作業実績一覧", href: "/work-records", keywords: ["作業履歴"] },
      { title: "工数集計", href: "/work-records/summary", keywords: ["工数", "計画対実績"] },
    ],
  },
  {
    id: "shipping",
    title: "販売・売上管理",
    icon: Truck,
    items: [
      { title: "出荷管理", href: "/shipments", keywords: ["出荷", "納品書", "SH"] },
      { title: "売上管理", href: "/sales", keywords: ["売上", "SA"] },
      { title: "売上分析", href: "/sales/analysis", keywords: ["顧客別", "製品別", "月別"] },
    ],
  },
  {
    id: "billing",
    title: "請求・入金管理",
    icon: ReceiptJapaneseYen,
    items: [
      { title: "請求管理", href: "/invoices", keywords: ["請求書", "請求締め", "IV"] },
      { title: "入金管理", href: "/payments", keywords: ["入金", "消込", "RC"] },
    ],
  },
  {
    id: "attendance",
    title: "勤怠管理",
    icon: CalendarClock,
    items: [
      { title: "出退勤登録", href: "/attendance/clock", keywords: ["出勤", "退勤", "打刻"] },
      { title: "日別勤怠", href: "/attendance", keywords: ["勤怠一覧"] },
      { title: "月別集計", href: "/attendance/monthly", keywords: ["残業", "勤怠集計"] },
    ],
  },
  {
    id: "reports",
    title: "レポート",
    icon: ChartColumn,
    items: [
      { title: "レポート一覧", href: "/reports" },
      { title: "売上レポート", href: "/reports/sales" },
      { title: "生産実績レポート", href: "/reports/production" },
      { title: "工数分析レポート", href: "/reports/work-hours" },
      { title: "在庫評価レポート", href: "/reports/inventory" },
      { title: "売掛金残高レポート", href: "/reports/receivables", keywords: ["未入金", "売掛"] },
    ],
  },
  {
    id: "masters",
    title: "マスタ管理",
    icon: Database,
    items: [
      { title: "マスタ一覧", href: "/masters" },
      { title: "顧客マスタ", href: "/masters/customers", keywords: ["得意先", "取引先"] },
      { title: "仕入先マスタ", href: "/masters/suppliers" },
      { title: "社員マスタ", href: "/masters/employees", keywords: ["従業員"] },
      { title: "部門マスタ", href: "/masters/departments", keywords: ["部署"] },
      { title: "製品マスタ", href: "/masters/products", keywords: ["品番", "標準工程"] },
      { title: "材料マスタ", href: "/masters/materials", keywords: ["材質", "規格"] },
      { title: "工程マスタ", href: "/masters/processes" },
      { title: "単位マスタ", href: "/masters/units" },
      { title: "保管場所マスタ", href: "/masters/locations", keywords: ["倉庫", "棚"] },
      { title: "支払条件マスタ", href: "/masters/payment-terms", keywords: ["締日", "支払日"] },
    ],
  },
  { id: "settings", title: "システム設定", icon: Settings, href: "/settings" },
];

export interface NavMatch {
  group: NavGroup;
  item: NavItem | null;
  /** メニュー項目の後ろに続くパス（例：/quotations/abc/edit → ["abc", "edit"]） */
  rest: string[];
}

function startsWithSegment(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** パスにいちばん長く一致するメニュー項目を探す */
export function matchNav(pathname: string): NavMatch | null {
  let best: { group: NavGroup; item: NavItem | null; href: string } | null = null;
  for (const group of NAV_GROUPS) {
    const candidates: { item: NavItem | null; href: string }[] = group.href
      ? [{ item: null, href: group.href }]
      : (group.items ?? []).map((item) => ({ item, href: item.href }));
    for (const c of candidates) {
      if (startsWithSegment(pathname, c.href) && (!best || c.href.length > best.href.length)) {
        best = { group, item: c.item, href: c.href };
      }
    }
  }
  if (!best) return null;
  const rest = pathname.slice(best.href.length).split("/").filter(Boolean);
  return { group: best.group, item: best.item, rest };
}

export interface Crumb {
  label: string;
  href?: string;
}

/**
 * パンくずを作る。
 * detailLabel は詳細画面で伝票番号や名称を出すために画面側から渡す。
 */
export function buildBreadcrumbs(pathname: string, detailLabel?: string | null): Crumb[] {
  const match = matchNav(pathname);
  if (!match) return [];
  const { group, item, rest } = match;

  if (!item) return [{ label: group.title, href: group.href }];

  const crumbs: Crumb[] = [{ label: group.title }, { label: item.title, href: item.href }];
  let href = item.href;
  rest.forEach((segment, index) => {
    href = `${href}/${segment}`;
    const isLast = index === rest.length - 1;
    let label: string;
    if (segment === "new") label = "新規登録";
    else if (segment === "edit") label = "編集";
    else label = detailLabel || "詳細";
    crumbs.push({ label, href: isLast ? undefined : href });
  });
  // 最後の項目は現在地なのでリンクにしない
  const last = crumbs[crumbs.length - 1];
  if (last) last.href = undefined;
  return crumbs;
}
