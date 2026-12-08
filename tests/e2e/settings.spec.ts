import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

/**
 * Phase 9：システム設定（自社情報・税、会社休日、データ管理、操作ログ）と全体検索。
 * 設定を保存すると操作ログに残ること、バックアップ → 初期状態に戻す → 復元 でデータが戻ることを確かめる。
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

/** 来年6月の最初の水曜日（祝日がない月） */
function nextYearWednesday(): string {
  const d = new Date(new Date().getFullYear() + 1, 5, 1);
  while (d.getDay() !== 3) d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}-06-${String(d.getDate()).padStart(2, "0")}`;
}

/** 来年6月の最初の土曜日 */
function nextYearSaturday(): string {
  const d = new Date(new Date().getFullYear() + 1, 5, 1);
  while (d.getDay() !== 6) d.setDate(d.getDate() + 1);
  return `${d.getFullYear()}-06-${String(d.getDate()).padStart(2, "0")}`;
}

/** "2027-06-02" → "06/02" （一覧の日付の表示の先頭） */
const md = (date: string) => `${date.slice(5, 7)}/${date.slice(8, 10)}`;

test.describe("システム設定", () => {
  test("自社情報を入力チェックつきで更新し、再読み込み後も残り、操作ログに変更前後が残る", async ({ page }) => {
    const errors = collectErrors(page);
    await open(page, "/settings");
    await expect(page.getByRole("heading", { level: 1, name: "システム設定" })).toBeVisible();
    const phone = page.getByRole("textbox", { name: "電話番号", exact: true });
    await phone.fill("abc");
    await phone.blur();
    await expect(page.getByText("電話番号は 06-1234-5678 の形式で入力してください")).toBeVisible();
    await page.getByRole("button", { name: "保存する" }).click();
    await expect(page.getByText(/入力内容に誤りがあります/)).toBeVisible();

    await phone.fill("06-1745-2280");
    const rep = page.getByRole("textbox", { name: "代表者", exact: true });
    await rep.fill("代表取締役 東 誠一");
    // 入力途中でタブを替えようとすると確かめる
    await page.getByRole("tab", { name: "会社休日" }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toContainText("入力内容を破棄しますか？");
    await dialog.getByRole("button", { name: "入力を続ける" }).click();
    await expect(page.getByRole("tab", { name: "自社情報・税" })).toHaveAttribute("aria-selected", "true");

    await page.getByRole("button", { name: "保存する" }).click();
    await expect(page.getByText("自社情報・税の設定を更新しました（1項目）")).toBeVisible();
    await page.reload();
    await ready(page);
    await expect(page.getByRole("textbox", { name: "代表者", exact: true })).toHaveValue("代表取締役 東 誠一");

    await page.getByRole("tab", { name: "操作ログ" }).click();
    await expect(page).toHaveURL(/tab=logs/);
    const logs = page.getByRole("tabpanel", { name: "操作ログ" });
    const first = logs.getByRole("row").nth(1);
    await expect(first).toContainText("自社情報・税");
    await expect(first).toContainText("代表者：代表取締役 東 和彦 → 代表取締役 東 誠一");

    // 種類で絞り込み、CSV に出す
    await page.getByRole("combobox", { name: "種類で絞り込み" }).click();
    await page.getByRole("option", { name: "請求" }).click();
    await expect(page).toHaveURL(/type=invoice/);
    const rows = logs.getByRole("row");
    await expect(rows.nth(1)).toContainText("IV-");
    const download = page.waitForEvent("download");
    await logs.getByRole("button", { name: "CSV出力" }).click();
    expect((await download).suggestedFilename()).toMatch(/^操作ログ_\d{8}\.csv$/);
    expect(errors).toEqual([]);
  });

  test("会社休日を追加・削除でき、土日は登録できない", async ({ page }) => {
    const errors = collectErrors(page);
    const wed = nextYearWednesday();
    await open(page, "/settings?tab=holidays");
    await page.getByRole("textbox", { name: "日付", exact: true }).fill(nextYearSaturday());
    await page.getByRole("button", { name: "追加", exact: true }).click();
    await expect(page.getByText(/土曜日のため、もともと休みです/).first()).toBeVisible();

    await page.getByRole("textbox", { name: "日付", exact: true }).fill(wed);
    await page.getByRole("button", { name: "追加", exact: true }).click();
    await expect(page.getByText(/を会社休日に追加しました/)).toBeVisible();
    // 追加した日の年に切り替わる
    await expect(page.getByRole("combobox", { name: "表示する年" })).toContainText(wed.slice(0, 4));
    const row = page.getByRole("row").filter({ hasText: md(wed) });
    await expect(row).toContainText("会社休日");

    await row.getByRole("button", { name: /を会社休日から外す$/ }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "外す" }).click();
    await expect(page.getByText(/を会社休日から外しました/)).toBeVisible();
    await expect(page.getByRole("row").filter({ hasText: md(wed) })).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("バックアップを保存し、初期状態に戻してから復元すると、データが戻る", async ({ page }) => {
    test.setTimeout(120_000);
    const errors = collectErrors(page);
    const wed = nextYearWednesday();
    // 目印として会社休日を1日追加する
    await open(page, "/settings?tab=holidays");
    await page.getByRole("textbox", { name: "日付", exact: true }).fill(wed);
    await page.getByRole("button", { name: "追加", exact: true }).click();
    await expect(page.getByText(/を会社休日に追加しました/)).toBeVisible();

    await page.getByRole("tab", { name: "データ管理" }).click();
    await expect(page.getByText("保存しているデータの大きさ")).toBeVisible();
    const download = page.waitForEvent("download");
    await page.getByRole("button", { name: "バックアップを保存" }).click();
    const file = await download;
    expect(file.suggestedFilename()).toMatch(/^業務データ_バックアップ_\d{8}_\d{4}\.json$/);
    const path = await file.path();
    const json = JSON.parse(readFileSync(path, "utf8")) as { format: string; data: { settings: { companyHolidays: string[] } } };
    expect(json.format).toBe("towa-imms-backup");
    expect(json.data.settings.companyHolidays).toContain(wed);

    // 初期状態に戻す（確かめてから）
    await page.getByRole("button", { name: "初期状態に戻す" }).click();
    const reset = page.getByRole("alertdialog");
    await expect(reset).toContainText("初期状態に戻しますか？");
    await reset.getByRole("button", { name: "初期状態に戻す" }).click();
    await expect(page.getByText("初期状態に戻しました")).toBeVisible();
    await expect(page).toHaveURL(/\/dashboard$/);
    // 作り直した初期データには、追加した会社休日はない
    await open(page, "/settings?tab=holidays");
    await page.getByRole("button", { name: "次の年へ" }).click();
    await expect(page.getByRole("row").filter({ hasText: md(wed) })).toHaveCount(0);

    // 誤ったファイルは読み込まない
    await page.getByRole("tab", { name: "データ管理" }).click();
    const input = page.getByLabel("バックアップのファイルを選ぶ");
    await input.setInputFiles({ name: "broken.json", mimeType: "application/json", buffer: Buffer.from("{broken") });
    await expect(page.getByText(/ファイルを読み取れませんでした/)).toBeVisible();

    // 復元する
    await input.setInputFiles(path);
    const restore = page.getByRole("alertdialog");
    await expect(restore).toContainText("バックアップから復元しますか？");
    await restore.getByRole("button", { name: "復元する" }).click();
    await expect(page.getByText("バックアップから復元しました")).toBeVisible();
    await expect(page).toHaveURL(/\/dashboard$/);
    await open(page, "/settings?tab=holidays");
    await page.getByRole("button", { name: "次の年へ" }).click();
    await expect(page.getByRole("row").filter({ hasText: md(wed) })).toHaveCount(1);
    expect(errors).toEqual([]);
  });
});

test.describe("全体検索", () => {
  test("伝票番号で探して、Enter で詳細を開ける", async ({ page }) => {
    const errors = collectErrors(page);
    await open(page, "/invoices");
    const heading = page.getByRole("table").getByRole("row").nth(1);
    const number = (await heading.textContent())!.match(/IV-\d{4}-\d{4}/)![0];
    await page.keyboard.press("Control+k");
    const box = page.getByPlaceholder("画面名・伝票番号・取引先名・品名・社員名を入力");
    await box.fill(number.toLowerCase());
    const dialog = page.getByRole("dialog", { name: "全体検索" });
    await expect(dialog.getByText(/^伝票（\d+件/)).toBeVisible();
    await expect(dialog.getByRole("option").first()).toContainText(number);
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\/invoices\/[^/]+$/);
    await ready(page);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(number);
    expect(errors).toEqual([]);
  });

  test("取引先名で探すと、取引先と伝票が出る", async ({ page }) => {
    await open(page, "/dashboard");
    await page.getByRole("button", { name: "全体検索" }).click();
    await page.getByPlaceholder("画面名・伝票番号・取引先名・品名・社員名を入力").fill("浪速マシナリー");
    const dialog = page.getByRole("dialog", { name: "全体検索" });
    await expect(dialog.getByText(/^取引先（\d+件）/)).toBeVisible();
    await expect(dialog.getByText(/^伝票（\d+件/)).toBeVisible();
    await dialog.getByRole("option", { name: /^顧客/ }).first().click();
    await expect(page).toHaveURL(/\/masters\/customers\/[^/]+$/);
  });
});
