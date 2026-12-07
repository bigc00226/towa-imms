import { expect, test, type Page } from "@playwright/test";

/** コンソールのエラー（Hydration の不一致を含む）と未処理の例外を集める */
function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
}

async function openDashboard(page: Page) {
  await page.goto("/dashboard");
  await expect(page.getByRole("status", { name: "読み込み中" })).toHaveCount(0);
  await page.waitForLoadState("networkidle");
}

const KPI_LABELS = ["今月の売上高", "今月の受注金額", "今月の受注件数", "生産中の案件", "今月の生産完了", "納期遅延", "材料の在庫不足", "未請求金額", "未入金金額"];
const PANELS = ["月別売上推移", "月別受注推移", "生産工程別進捗率", "部門別作業工数", "最近の受注", "本日の生産予定", "直近の入出庫", "対応が必要な業務"];

test.describe("ダッシュボード", () => {
  test("指標9つと各区画が表示される", async ({ page }) => {
    const errors = collectErrors(page);
    await openDashboard(page);
    const main = page.locator("main");
    for (const label of KPI_LABELS) await expect(main.getByRole("link", { name: new RegExp(label) }).first()).toBeVisible();
    for (const name of PANELS) await expect(main.getByRole("region", { name })).toBeVisible();
    // グラフが描かれている（棒が1本以上ある）
    await expect(main.getByRole("region", { name: "月別売上推移" }).locator(".recharts-bar-rectangle").first()).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("グラフを表に切り替えると、同じ数値を表で読める", async ({ page }) => {
    await openDashboard(page);
    const panel = page.getByRole("region", { name: "月別売上推移" });
    await panel.getByRole("button", { name: "表で表示" }).click();
    await expect(panel.getByRole("button", { name: "表で表示" })).toHaveAttribute("aria-pressed", "true");
    await expect(panel.getByRole("table")).toBeVisible();
    await expect(panel.getByRole("row")).toHaveCount(13); // 見出し + 12か月
    await panel.getByRole("button", { name: "グラフで表示" }).click();
    await expect(panel.getByRole("table")).toHaveCount(0);
  });

  test("業務通知の一覧は画面内に収まり、中だけがスクロールする", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 640 });
    await openDashboard(page);
    await page.getByRole("button", { name: /^業務通知/ }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByText("対応が必要な業務")).toBeVisible();
    const box = await dialog.boundingBox();
    expect(box).not.toBeNull();
    expect(box!.y + box!.height).toBeLessThanOrEqual(640);
    // 一覧の最後の項目は、ポップオーバーの枠の外に描かれない
    const lastItem = dialog.getByRole("listitem").last();
    const list = dialog.getByRole("list");
    const listBox = await list.evaluate((el) => {
      const scroller = el.parentElement!;
      return { scrollHeight: scroller.scrollHeight, clientHeight: scroller.clientHeight };
    });
    if (listBox.scrollHeight > listBox.clientHeight) {
      await lastItem.scrollIntoViewIfNeeded();
      const itemBox = await lastItem.boundingBox();
      expect(itemBox!.y + itemBox!.height).toBeLessThanOrEqual(box!.y + box!.height + 1);
    }
    await expect(dialog.getByRole("link", { name: "ダッシュボードで確認" })).toBeInViewport();
  });

  test("操作ユーザーを切り替えると、再読み込み後も保持される", async ({ page }) => {
    const errors = collectErrors(page);
    await openDashboard(page);
    await page.getByRole("button", { name: /^操作ユーザー：/ }).click();
    await page.getByRole("menuitem", { name: "操作ユーザーを切り替え" }).click();
    await page.getByRole("menuitem", { name: /山本 直樹/ }).click();
    await expect(page.getByText("操作ユーザーを 山本 直樹 さんに切り替えました")).toBeVisible();
    await expect(page.getByRole("button", { name: "操作ユーザー：山本 直樹" })).toBeVisible();
    // 保存は少し遅らせてまとめて行うので、画面を離れる前に書き込まれることも確かめる
    await page.reload();
    await expect(page.getByRole("status", { name: "読み込み中" })).toHaveCount(0);
    await expect(page.getByRole("button", { name: "操作ユーザー：山本 直樹" })).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("スマートフォンの幅でも横にはみ出さない", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await openDashboard(page);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });
});
