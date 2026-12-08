import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

/**
 * Phase 8：レポートと帳票 PDF。
 * レポート一覧から各レポートを開き、条件の切り替え（URL に残る）・表の切り替え・CSV 出力・印刷を確かめる。
 * 詳細画面の「その他」から帳票を PDF で保存し、ダウンロードしたファイルが PDF であることを確かめる。
 */

function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
}

async function ready(page: Page) {
  await expect(page.getByRole("status", { name: "読み込み中" })).toHaveCount(0);
}

async function open(page: Page, path: string) {
  await page.goto(path);
  await ready(page);
}

/** 印刷ダイアログは開かず、印刷を呼んだことだけを記録する */
async function stubPrint(page: Page) {
  await page.evaluate(() => {
    (window as unknown as { __printed: number }).__printed = 0;
    window.print = () => {
      (window as unknown as { __printed: number }).__printed += 1;
    };
  });
}

async function printedCount(page: Page): Promise<number> {
  return page.evaluate(() => (window as unknown as { __printed: number }).__printed);
}

async function chooseFilter(page: Page, label: string, option: string) {
  await page.getByRole("combobox", { name: `${label}で絞り込み` }).click();
  await page.getByRole("option", { name: option }).click();
}

test.describe("レポート", () => {
  test("一覧から売上レポートを開き、年度・表を切り替えて CSV と印刷ができる", async ({ page }) => {
    const errors = collectErrors(page);
    await open(page, "/reports");
    for (const name of ["売上レポート", "生産実績レポート", "工数分析レポート", "在庫評価レポート", "売掛金残高レポート"]) {
      await expect(page.getByRole("main").getByRole("link", { name: new RegExp(`^${name}`) })).toBeVisible();
    }
    await page.getByRole("main").getByRole("link", { name: /^売上レポート/ }).click();
    await expect(page).toHaveURL(/\/reports\/sales$/);
    await ready(page);
    await expect(page.getByRole("heading", { level: 1, name: "売上レポート" })).toBeVisible();
    await expect(page.getByRole("region", { name: "月別の売上" })).toBeVisible();
    // 月別の表は年度の12か月
    await expect(page.getByText("12か月中 1〜12か月を表示")).toBeVisible();

    // 前の年度に切り替えると URL に残り、再読み込みしても同じ年度
    const years = page.getByRole("combobox", { name: "年度で絞り込み" });
    await years.click();
    const options = page.getByRole("option");
    const count = await options.count();
    if (count > 1) {
      const label = (await options.nth(1).textContent())!.trim();
      await options.nth(1).click();
      await expect(page).toHaveURL(/year=\d{4}/);
      await page.reload();
      await ready(page);
      await expect(years).toContainText(label);
      await page.getByRole("button", { name: "今期に戻す" }).click();
      await expect(page).not.toHaveURL(/year=/);
    } else {
      await page.keyboard.press("Escape");
    }

    // 顧客別（ABC）の表と CSV
    await page.getByRole("tab", { name: "顧客別（ABC）" }).click();
    await expect(page).toHaveURL(/tab=customer/);
    const table = page.getByRole("tabpanel", { name: "顧客別（ABC）" });
    await expect(table.getByRole("columnheader", { name: /ランク/ })).toBeVisible();
    await expect(table.getByLabel("Aランク").first()).toBeVisible();
    const download = page.waitForEvent("download");
    await table.getByRole("button", { name: "CSV出力" }).click();
    expect((await download).suggestedFilename()).toMatch(/^売上レポート_顧客別_\d{4}年度_\d{8}\.csv$/);

    await stubPrint(page);
    await page.getByRole("button", { name: "印刷" }).click();
    expect(await printedCount(page)).toBe(1);
    expect(errors).toEqual([]);
  });

  test("生産実績・工数分析：期間・月・部署を切り替え、表を切り替える", async ({ page }) => {
    const errors = collectErrors(page);
    await open(page, "/reports/production");
    await expect(page.getByText("納期遵守率").first()).toBeVisible();
    await chooseFilter(page, "期間", "直近12か月");
    await expect(page).toHaveURL(/period=12m/);
    await page.getByRole("tab", { name: "工程別" }).click();
    await expect(page.getByRole("tabpanel", { name: "工程別" }).getByRole("columnheader", { name: /能率/ })).toBeVisible();
    await page.getByRole("tab", { name: /生産指示別/ }).click();
    const orders = page.getByRole("tabpanel", { name: /生産指示別/ });
    await orders.getByRole("row").nth(1).click();
    await expect(page).toHaveURL(/\/production\/[^/]+$/);
    await page.goBack();
    await ready(page);
    await expect(page).toHaveURL(/period=12m/);

    await open(page, "/reports/work-hours");
    const month = page.getByRole("combobox", { name: "集計する月" });
    const thisMonth = (await month.textContent())!.trim();
    await page.getByRole("button", { name: "前の月へ" }).click();
    await expect(page).toHaveURL(/month=\d{4}-\d{2}/);
    await expect(month).not.toContainText(thisMonth);
    const employees = page.getByRole("tabpanel", { name: "社員別" });
    await expect(employees.getByRole("columnheader", { name: /稼働率/ })).toBeVisible();
    const before = await employees.getByRole("row").count();
    await chooseFilter(page, "部署", "製造二課（仕上・検査）");
    await expect(page).toHaveURL(/dept=/);
    await expect.poll(async () => employees.getByRole("row").count()).toBeLessThan(before);
    await expect(employees.getByText("製造一課（切削加工）")).toHaveCount(0);
    await page.getByRole("button", { name: "今月" }).click();
    await expect(page).not.toHaveURL(/month=/);
    expect(errors).toEqual([]);
  });

  test("在庫評価：滞留だけに絞り込む・基準日を変える", async ({ page }) => {
    const errors = collectErrors(page);
    await open(page, "/reports/inventory");
    const totalText = await page.getByText(/^\d+品目中/).textContent();
    await chooseFilter(page, "状態", "滞留（90日出庫なし）");
    await expect(page).toHaveURL(/state=slow/);
    await expect(page.getByText(/^\d+品目中/)).not.toHaveText(totalText!);
    const rows = page.getByRole("table").getByRole("row");
    const n = await rows.count();
    // 見出しの行を除くすべての行が滞留
    for (let i = 1; i < n; i++) await expect(rows.nth(i)).toContainText("滞留");
    await page.getByRole("button", { name: "条件をクリア" }).first().click();
    await expect(page.getByText(totalText!)).toBeVisible();

    await page.getByLabel("基準日").fill("2026-06-30");
    await expect(page).toHaveURL(/asOf=2026-06-30/);
    await expect(page.getByText("2026/06/30 時点").last()).toBeVisible();
    await page.getByRole("button", { name: "今日" }).click();
    await expect(page).not.toHaveURL(/asOf=/);
    expect(errors).toEqual([]);
  });

  test("売掛金残高：期限超過に絞り込み、年齢表に切り替える", async ({ page }) => {
    const errors = collectErrors(page);
    await open(page, "/reports/receivables");
    await expect(page.getByRole("region", { name: "年齢別の残高" })).toBeVisible();
    const balance = page.getByRole("tabpanel", { name: "残高一覧" });
    const allText = (await balance.getByText(/^\d+社中/).textContent())!;
    await chooseFilter(page, "確認", "期限超過あり");
    await expect(page).toHaveURL(/check=overdue/);
    await expect(balance.getByText(/^\d+社中/)).not.toHaveText(allText);
    const rows = balance.getByRole("row");
    const n = await rows.count();
    expect(n).toBeGreaterThan(1);
    // 期限超過の列（6列目）に金額がある
    for (let i = 1; i < n; i++) await expect(rows.nth(i).getByRole("cell").nth(5)).toContainText("¥");
    await page.getByRole("tab", { name: "年齢表" }).click();
    await expect(page.getByRole("tabpanel", { name: "年齢表" }).getByRole("columnheader", { name: /超過 91日以上/ })).toBeVisible();
    await page.getByRole("button", { name: "前の月へ" }).click();
    await expect(page).toHaveURL(/month=/);
    await expect(page.getByText("当月末の売掛金残高", { exact: true })).toBeVisible();
    expect(errors).toEqual([]);
  });
});

test.describe("帳票 PDF", () => {
  test("請求の詳細の「その他」から請求書を PDF で保存できる", async ({ page }) => {
    test.setTimeout(90_000);
    const errors = collectErrors(page);
    await open(page, "/invoices");
    await page.getByRole("table").getByRole("row").nth(1).click();
    await expect(page).toHaveURL(/\/invoices\/[^/]+$/);
    await ready(page);
    const number = (await page.getByRole("heading", { level: 1 }).textContent())!.match(/IV-\d{4}-\d{4}/)![0];
    await page.getByRole("button", { name: "その他" }).click();
    const download = page.waitForEvent("download", { timeout: 60_000 });
    await page.getByRole("menuitem", { name: "請求書をPDFで保存" }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(new RegExp(`^請求書_${number}_.+\\.pdf$`));
    const path = await file.path();
    expect(readFileSync(path).subarray(0, 5).toString()).toBe("%PDF-");
    await expect(page.getByText(/\.pdf を保存しました/)).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("印刷画面の「PDFで保存」から見積書を保存できる", async ({ page }) => {
    test.setTimeout(90_000);
    const errors = collectErrors(page);
    await open(page, "/quotations");
    await page.getByRole("table").getByRole("row").nth(1).click();
    await expect(page).toHaveURL(/\/quotations\/[^/]+$/);
    const id = page.url().split("/").pop()!;
    await open(page, `/print/quotation/${id}`);
    await expect(page.getByRole("article", { name: /^見積書 QT-/ })).toBeVisible();
    const download = page.waitForEvent("download", { timeout: 60_000 });
    await page.getByRole("button", { name: "PDFで保存" }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/^見積書_QT-\d{4}-\d{4}_.+\.pdf$/);
    expect(readFileSync(await file.path()).subarray(0, 5).toString()).toBe("%PDF-");
    expect(errors).toEqual([]);
  });
});
