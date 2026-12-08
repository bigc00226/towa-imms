import { expect, test, type Page } from "@playwright/test";
import { STATIC_ROUTES } from "./routes";

/**
 * スマートフォン（390px）・タブレット（820px）の幅で全画面を開き、
 * 画面全体が横にはみ出さないこと（表は表の枠の中だけで横にスクロールすること）を確かめる。
 * 詳細画面は、一覧の先頭の行から開く。
 */

async function ready(page: Page) {
  await expect(page.getByRole("status", { name: "読み込み中" })).toHaveCount(0);
}

async function overflowOf(page: Page): Promise<number> {
  return page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
}

/** 一覧の先頭の行から開く詳細画面 */
const DETAIL_FROM_LIST = ["/quotations", "/orders", "/purchasing", "/production", "/shipments", "/sales", "/invoices", "/payments", "/masters/customers", "/masters/products", "/masters/employees"];

const SIZES = [
  { name: "スマートフォン", width: 390, height: 844 },
  { name: "タブレット", width: 820, height: 1180 },
] as const;

for (const size of SIZES) {
  test.describe(`${size.name}（${size.width}px）`, () => {
    test.use({ viewport: { width: size.width, height: size.height } });

    test("全画面が横にはみ出さない", async ({ page }) => {
      test.setTimeout(400_000);
      const wide: string[] = [];
      for (const route of STATIC_ROUTES) {
        await page.goto(route);
        await ready(page);
        await expect(page.locator("h1").filter({ visible: true }).first()).toBeVisible();
        const overflow = await overflowOf(page);
        if (overflow > 0) wide.push(`${route}（${overflow}px）`);
      }
      expect(wide, "横にはみ出した画面").toEqual([]);
    });

    test("詳細画面が横にはみ出さない", async ({ page }) => {
      test.setTimeout(200_000);
      const wide: string[] = [];
      for (const list of DETAIL_FROM_LIST) {
        await page.goto(list);
        await ready(page);
        await page.locator("main tbody tr").first().click();
        await expect(page).not.toHaveURL(new RegExp(`${list}(\\?.*)?$`));
        await ready(page);
        await expect(page.locator("h1").filter({ visible: true }).first()).toBeVisible();
        const overflow = await overflowOf(page);
        if (overflow > 0) wide.push(`${page.url()}（${overflow}px）`);
      }
      expect(wide, "横にはみ出した画面").toEqual([]);
    });
  });
}

test("スマートフォンではサイドバーをメニューボタンで開閉できる", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("/dashboard");
  await ready(page);
  await expect(page.locator("[data-slot=sidebar]").getByRole("link", { name: "ダッシュボード" })).toBeHidden();
  await page.getByRole("button", { name: /サイドバー|メニュー/ }).first().click();
  const menu = page.getByRole("dialog");
  await menu.getByRole("button", { name: "営業管理" }).click();
  await menu.getByRole("link", { name: "受注管理" }).click();
  await expect(page).toHaveURL(/\/orders$/);
  await expect(page.getByRole("dialog")).toHaveCount(0);
});
