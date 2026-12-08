import { expect, test, type Page } from "@playwright/test";

/**
 * Phase 7 の完成条件「一部入金後の請求残高が合う」を、画面の操作だけで確かめる。
 * 業務通知から請求書を作成 → 請求書の印刷画面 → 一部入金と消込 → 請求の残高、
 * 出退勤の打刻、日別勤怠の修正・削除・登録、月別集計への反映まで進める。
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

const yen = (n: number) => `¥${n.toLocaleString("ja-JP")}`;
const parseYen = (text: string) => Number(text.replace(/[^\d]/g, ""));

/** 金額の欄に入力する（欄に入ると桁区切りを外して表示し直すので、先に欄へ入ってから入れ替える） */
async function fillAmount(page: Page, name: string, value: number) {
  const box = page.getByRole("textbox", { name });
  await box.click();
  await box.fill(String(value));
  await box.blur();
}

test.describe("請求と入金", () => {
  test("通知から請求書を作り、一部入金のあとの請求残高が合う", async ({ page }) => {
    test.setTimeout(120_000);
    const errors = collectErrors(page);

    // 締日を過ぎた未請求の売上は業務通知に出て、そこから請求書を作れる
    await open(page, "/dashboard");
    await page.getByRole("button", { name: /^業務通知/ }).click();
    await page.getByRole("dialog").getByRole("link", { name: /請求書の未作成/ }).first().click();
    await expect(page).toHaveURL(/\/invoices\/new\?customer=/);
    await ready(page);
    await expect(page.getByRole("tab", { name: "顧客を選んで作成" })).toHaveAttribute("aria-selected", "true");
    await page.getByRole("button", { name: "請求書を発行する" }).click();
    const issued = page.getByText(/請求書 IV-\d{4}-\d{4} を発行しました（¥[\d,]+）/);
    await expect(issued).toBeVisible();
    const issuedText = (await issued.textContent()) ?? "";
    const number = issuedText.match(/IV-\d{4}-\d{4}/)![0];
    const total = parseYen(issuedText.match(/（(¥[\d,]+)）/)![1]!);
    await expect(page).toHaveURL(/\/invoices\/[^/]+$/);
    const heading = page.getByRole("heading", { level: 1 });
    await expect(heading).toContainText(number);
    await expect(heading).toContainText("未入金");

    // 請求書の印刷画面
    await page.getByRole("link", { name: "請求書", exact: true }).click();
    await expect(page).toHaveURL(/\/print\/invoice\//);
    await ready(page);
    const sheet = page.getByRole("article", { name: `請求書 ${number}` });
    await expect(sheet.getByText("ご請求金額").first()).toBeVisible();
    await expect(sheet.getByText(yen(total)).first()).toBeVisible();
    await expect(sheet.getByText(/登録番号 T\d{13}/)).toBeVisible();
    await page.goBack();
    await ready(page);

    // 一部入金：振込額の半分＋振込手数料 660円（当社負担）を、この請求に消し込む
    await page.getByRole("link", { name: "入金を登録" }).first().click();
    await expect(page).toHaveURL(/\/payments\/new\?customer=.+&invoice=/);
    await ready(page);
    const amount = Math.floor(total / 2);
    const fee = 660;
    await expect(page.getByRole("textbox", { name: "入金額" })).toHaveValue(total.toLocaleString("ja-JP"));
    await fillAmount(page, "入金額", amount);
    await fillAmount(page, "振込手数料", fee);
    // 消込額が入金額＋手数料を超えたままでは登録できない
    await page.getByRole("button", { name: "入金を登録する" }).click();
    await expect(page.getByText(/消込額の合計（¥[\d,]+）が入金額と振込手数料の合計/).first()).toBeVisible();
    await fillAmount(page, `${number}の消込額`, amount + fee);
    await page.getByRole("button", { name: "入金を登録する" }).click();
    const registered = page.getByText(new RegExp(`入金 RC-\\d{4}-\\d{4} を登録しました（消込 ${yen(amount + fee)}）`));
    await expect(registered).toBeVisible();
    await expect(page).toHaveURL(/\/payments\/[^/]+$/);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("消込済み");

    // 請求の残高 = 請求額 −（入金額＋手数料）
    await page.getByRole("link", { name: number }).click();
    await expect(page).toHaveURL(/\/invoices\/[^/]+$/);
    await ready(page);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("一部入金");
    await expect(page.getByText(`一部入金です（残高 ${yen(total - amount - fee)}）`)).toBeVisible();
    await page.getByRole("tab", { name: /入金（1）/ }).click();
    await expect(page.getByRole("cell", { name: yen(amount + fee) })).toBeVisible();

    // 請求一覧（未入金）にも同じ残高で出る
    await open(page, "/invoices?filter=unpaid");
    const row = page.getByRole("row", { name: new RegExp(number) });
    await expect(row).toContainText(yen(total - amount - fee));
    await expect(row).toContainText("一部入金");
    expect(errors, "コンソールエラー").toEqual([]);
  });

  test("入金の入力エラーは欄の下に出る", async ({ page }) => {
    const errors = collectErrors(page);
    await open(page, "/payments/new");
    await page.getByRole("button", { name: "入金を登録する" }).click();
    await expect(page.getByText("顧客を選んでください")).toBeVisible();
    await expect(page.getByText("入金額を入力してください")).toBeVisible();
    expect(errors, "コンソールエラー").toEqual([]);
  });
});

test.describe("勤怠", () => {
  test("出勤・退勤を打刻すると、実働と残業が計算される", async ({ page }) => {
    const errors = collectErrors(page);
    // 平日の始業前から始める（初期データはこの時刻までの打刻を持つ）
    await page.clock.install({ time: new Date("2026-12-08T07:30:00+09:00") });
    await open(page, "/attendance/clock");
    const punch = page.getByRole("region", { name: "打刻" });
    await expect(punch.getByRole("combobox", { name: "社員" })).toContainText("佐藤 和也");
    const status = punch.getByRole("status");
    await expect(status).toContainText("未出勤");
    await punch.getByRole("button", { name: "出勤", exact: true }).click();
    await expect(page.getByText("佐藤 和也 さんの出勤を 07:30 で登録しました")).toBeVisible();
    await expect(status).toContainText("勤務中");
    await expect(punch.getByRole("button", { name: "出勤", exact: true })).toBeDisabled();

    // 17:45 に退勤：7:30〜17:45、休憩60分 → 実働 9:15、法定（8時間）超えの残業 1:15
    await page.clock.fastForward("10:15:00");
    await expect(page.getByText("17:45").first()).toBeVisible();
    await punch.getByRole("button", { name: "退勤", exact: true }).click();
    await expect(page.getByText("佐藤 和也 さんの退勤を 17:45 で登録しました（実働 9:15・残業 1:15）")).toBeVisible();
    await expect(status).toContainText("退勤済み");
    expect(errors, "コンソールエラー").toEqual([]);
  });

  test("日別勤怠で修正・削除・登録すると、月別集計に反映される", async ({ page }) => {
    test.setTimeout(120_000);
    const errors = collectErrors(page);
    await page.clock.install({ time: new Date("2026-12-08T12:00:00+09:00") });
    await open(page, "/attendance?date=2026-12-07");
    await expect(page.getByText("12/07（月）")).toBeVisible();

    // 修正：退勤時刻を出勤より前にするとエラー、直して保存
    await page.getByRole("button", { name: "清水 浩二 さんの勤怠を修正" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByLabel("退勤時刻").fill("08:00");
    await dialog.getByRole("button", { name: "修正を保存する" }).click();
    await expect(dialog.getByText("退勤時刻は出勤時刻より後にしてください")).toBeVisible();
    await dialog.getByLabel("退勤時刻").fill("19:00");
    await dialog.getByRole("textbox", { name: "備考" }).fill("退勤の打刻忘れ（本人申告）");
    await dialog.getByRole("button", { name: "修正を保存する" }).click();
    await expect(page.getByText("清水 浩二 さんの 2026/12/07 の勤怠を修正しました（出勤）")).toBeVisible();
    await expect(page.getByRole("row", { name: /清水 浩二/ })).toContainText("19:00");

    // 削除すると未登録になり、登録し直せる
    await page.getByRole("button", { name: "井上 誠 さんの勤怠を削除" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "削除する" }).click();
    await expect(page.getByText("井上 誠 さんの 2026/12/07 の勤怠を削除しました")).toBeVisible();
    await expect(page.getByRole("row", { name: /井上 誠/ })).toContainText("未登録");
    await page.getByRole("button", { name: "井上 誠 さんの勤怠を登録" }).click();
    await dialog.getByRole("button", { name: "登録する" }).click();
    await expect(page.getByText("井上 誠 さんの 2026/12/07 の勤怠を登録しました（出勤）")).toBeVisible();
    await expect(page.getByRole("row", { name: /井上 誠/ })).toContainText("08:30");

    // 月別集計：社員の行を押すと日ごとの勤怠が開き、修正が反映されている
    await open(page, "/attendance/monthly?month=2026-12");
    await page.getByRole("row", { name: /清水 浩二/ }).click();
    const panel = page.getByRole("dialog");
    await expect(panel.getByRole("heading", { name: /清水 浩二 さんの勤怠（2026年12月）/ })).toBeVisible();
    await expect(panel.getByRole("row", { name: /12\/07（月）/ })).toContainText("〜19:00");
    expect(errors, "コンソールエラー").toEqual([]);
  });
});
