import { expect, test, type Page } from "@playwright/test";
import { STATIC_ROUTES, UNKNOWN_ID_ROUTES } from "./routes";

/** コンソールのエラー（Hydration の不一致を含む）と未処理の例外を集める */
function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
}

/** 業務データの読み込みと画面の準備が終わるまで待つ */
async function waitForApp(page: Page) {
  await expect(page.getByRole("status", { name: "読み込み中" })).toHaveCount(0);
  await page.waitForLoadState("networkidle");
}

test.describe("全画面の巡回", () => {
  for (const route of [...STATIC_ROUTES, ...UNKNOWN_ID_ROUTES]) {
    test(`${route} がエラーなく表示される`, async ({ page }) => {
      const errors = collectErrors(page);
      const response = await page.goto(route);
      expect(response?.status(), "HTTP ステータス").toBeLessThan(400);
      // レポートの印刷用の見出し・Next.js が残す直前の画面は非表示なので、表示中の見出しを見る
      await expect(page.locator("h1").filter({ visible: true }).first()).toBeVisible();
      // 業務データの読み込み完了（読み込み中の表示が消える）まで待つ
      await expect(page.getByRole("status", { name: "読み込み中" })).toHaveCount(0);
      await page.waitForLoadState("networkidle");
      expect(errors, "コンソールエラー").toEqual([]);
    });
  }

  test("存在しない URL は 404 ページになる", async ({ page }) => {
    const response = await page.goto("/no-such-page");
    expect(response?.status()).toBe(404);
    await expect(page.getByRole("heading", { name: "ページが見つかりません" })).toBeVisible();
  });

  test("/ はダッシュボードへ移動する", async ({ page }) => {
    await page.goto("/");
    await expect(page).toHaveURL(/\/dashboard$/);
  });
});

test.describe("レイアウト", () => {
  test("サイドバーから画面を移動でき、選択中のメニューとパンくずが変わる", async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto("/dashboard");
    await waitForApp(page);
    await page.getByRole("button", { name: "営業管理" }).click();
    await page.locator("[data-slot=sidebar]").getByRole("link", { name: "見積管理" }).click();
    await expect(page).toHaveURL(/\/quotations$/);
    const sidebar = page.locator("[data-slot=sidebar]");
    await expect(sidebar.getByRole("link", { name: "見積管理" })).toHaveAttribute("aria-current", "page");
    await expect(page.getByLabel("breadcrumb").getByText("見積管理")).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("全体検索（Ctrl+K）から画面を開ける", async ({ page }) => {
    const errors = collectErrors(page);
    await page.goto("/dashboard");
    await waitForApp(page);
    // 入力の直後に Enter を押しても、入力した語の候補が開くこと（遅い端末を CPU の低速化で再現する）
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 6 });
    await page.keyboard.press("Control+k");
    await page.getByPlaceholder("画面名・伝票番号・取引先名・品名・社員名を入力").fill("棚卸");
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/inventory\/stocktaking$/, { timeout: 15_000 });
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
    expect(errors).toEqual([]);
  });

  test("再読み込みしても業務データが保持される", async ({ page }) => {
    await page.goto("/dashboard");
    await expect(page.getByRole("status", { name: "読み込み中" })).toHaveCount(0);
    const first = await readStoredDb(page);
    expect(first).not.toBeNull();
    await page.reload();
    await expect(page.getByRole("status", { name: "読み込み中" })).toHaveCount(0);
    const second = await readStoredDb(page);
    expect(second!.meta.createdAt).toBe(first!.meta.createdAt);
  });
});

/**
 * localStorage に保存された業務データを読む。
 * 保存形式は "z1:" + base64(deflate(JSON))（src/lib/storage/codec.ts）なので、ブラウザの DecompressionStream で戻す。
 */
async function readStoredDb(page: Page): Promise<{ meta: { createdAt: string } } | null> {
  return page.evaluate(async () => {
    const text = window.localStorage.getItem("towa-imms:db");
    if (!text) return null;
    if (!text.startsWith("z1:")) return JSON.parse(text);
    const bytes = Uint8Array.from(atob(text.slice(3)), (c) => c.charCodeAt(0));
    const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw"));
    return JSON.parse(await new Response(stream).text());
  });
}
