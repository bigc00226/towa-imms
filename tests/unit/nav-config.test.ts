import { describe, expect, it } from "vitest";
import { buildBreadcrumbs, matchNav, NAV_GROUPS } from "@/components/navigation/nav-config";

describe("matchNav", () => {
  it("いちばん長く一致するメニュー項目を選ぶ", () => {
    expect(matchNav("/production/processes")?.item?.title).toBe("工程進捗");
    expect(matchNav("/production")?.item?.title).toBe("生産指示");
    expect(matchNav("/sales/analysis")?.item?.title).toBe("売上分析");
  });

  it("詳細・編集画面は一覧のメニュー項目に属する", () => {
    const match = matchNav("/quotations/abc/edit");
    expect(match?.item?.title).toBe("見積管理");
    expect(match?.rest).toEqual(["abc", "edit"]);
  });

  it("途中までしか一致しないパスは別の項目として扱わない", () => {
    // /orders と /orders-xxx を取り違えない
    expect(matchNav("/orders-archive")).toBeNull();
  });

  it("1画面だけのカテゴリはカテゴリ自体に一致する", () => {
    const match = matchNav("/dashboard");
    expect(match?.group.id).toBe("dashboard");
    expect(match?.item).toBeNull();
  });
});

describe("buildBreadcrumbs", () => {
  it("一覧画面：カテゴリ › 画面名", () => {
    expect(buildBreadcrumbs("/quotations")).toEqual([
      { label: "営業管理" },
      { label: "見積管理", href: undefined },
    ]);
  });

  it("新規登録画面", () => {
    expect(buildBreadcrumbs("/orders/new").map((c) => c.label)).toEqual(["営業管理", "受注管理", "新規登録"]);
  });

  it("詳細画面は画面から渡された伝票番号を出す", () => {
    const crumbs = buildBreadcrumbs("/quotations/id-1", "QT-2612-0001");
    expect(crumbs.map((c) => c.label)).toEqual(["営業管理", "見積管理", "QT-2612-0001"]);
    expect(crumbs[1]?.href).toBe("/quotations");
    expect(crumbs[2]?.href).toBeUndefined();
  });

  it("編集画面は詳細画面へのリンクを含む", () => {
    const crumbs = buildBreadcrumbs("/quotations/id-1/edit", "QT-2612-0001");
    expect(crumbs.map((c) => c.label)).toEqual(["営業管理", "見積管理", "QT-2612-0001", "編集"]);
    expect(crumbs[2]?.href).toBe("/quotations/id-1");
  });

  it("ダッシュボードはカテゴリ名だけ", () => {
    expect(buildBreadcrumbs("/dashboard").map((c) => c.label)).toEqual(["ダッシュボード"]);
  });
});

describe("NAV_GROUPS", () => {
  it("指示書のサイドバー12カテゴリを順番どおりに持つ", () => {
    expect(NAV_GROUPS.map((g) => g.title)).toEqual([
      "ダッシュボード",
      "営業管理",
      "生産管理",
      "購買管理",
      "在庫管理",
      "工数管理",
      "販売・売上管理",
      "請求・入金管理",
      "勤怠管理",
      "レポート",
      "マスタ管理",
      "システム設定",
    ]);
  });

  it("メニューの URL に重複がない", () => {
    const hrefs = NAV_GROUPS.flatMap((g) => (g.href ? [g.href] : (g.items ?? []).map((i) => i.href)));
    expect(new Set(hrefs).size).toBe(hrefs.length);
  });
});
