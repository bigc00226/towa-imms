import { expect, test, type Page } from "@playwright/test";

/**
 * Phase 6 の完成条件「出荷と製品在庫・引当が一致する」を、画面の操作だけで確かめる。
 * 在庫処理と取消、棚卸の確定、受注からの出荷予定 → 出荷 → 納品書 → 売上確定、売上分析まで進める。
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

/** 製品「エアノズル M6」（prd-22・標準の保管場所は製品倉庫 2F）を入庫して、入出庫番号を返す */
async function inboundNozzle(page: Page, quantity: number): Promise<string> {
  await open(page, "/inventory/operations?kind=inbound&type=product&item=prd-22&location=loc-05");
  const form = page.getByRole("form", { name: "入庫の登録" });
  await expect(form.getByRole("combobox", { name: "製品", exact: true })).toContainText("エアノズル M6");
  await form.getByRole("textbox", { name: "入庫数" }).fill(String(quantity));
  await form.getByRole("textbox", { name: "理由" }).fill("出荷準備の入庫");
  await form.getByRole("button", { name: "入庫を登録する" }).click();
  const toast = page.getByText(new RegExp(`エアノズル M6 を ${quantity}\\s?個 入庫しました（IT-\\d{4}-\\d{4}）`));
  await expect(toast).toBeVisible();
  return ((await toast.textContent()) ?? "").match(/IT-\d{4}-\d{4}/)![0];
}

test.describe("在庫処理と棚卸", () => {
  test("入庫の入力エラーが欄の下に出て、登録した入庫を取り消せる", async ({ page }) => {
    const errors = collectErrors(page);
    await open(page, "/inventory/operations?kind=inbound&type=product&item=prd-22&location=loc-05");
    const form = page.getByRole("form", { name: "入庫の登録" });
    // 数量・理由が空のままでは登録できない
    await form.getByRole("button", { name: "入庫を登録する" }).click();
    await expect(form.getByText("入庫数を入力してください")).toBeVisible();
    await expect(form.getByText("理由を入力してください")).toBeVisible();

    const number = await inboundNozzle(page, 30);
    // 最近の在庫処理に出て、取り消せる
    const reverse = page.getByRole("button", { name: `${number} を取り消す` });
    await reverse.click();
    const dialog = page.getByRole("alertdialog");
    await dialog.getByRole("textbox", { name: /取消理由/ }).fill("数量の誤り");
    await dialog.getByRole("button", { name: "取り消す" }).click();
    await expect(page.getByText(`${number} を取り消しました`)).toBeVisible();
    await expect(reverse).toHaveCount(0);

    // 入出庫履歴に元の記録と取消の記録が残る
    await open(page, "/inventory/transactions?item=prd-22&period=all");
    await expect(page.getByRole("cell", { name: number }).first()).toBeVisible();
    await expect(page.getByText(`${number} の取消（数量の誤り）`)).toBeVisible();
    expect(errors, "コンソールエラー").toEqual([]);
  });

  test("棚卸表を作って実棚数を入力し、確定すると差異が在庫に反映される", async ({ page }) => {
    test.setTimeout(120_000);
    const errors = collectErrors(page);
    await open(page, "/inventory/stocktaking");
    await page.getByRole("button", { name: "棚卸を始める" }).first().click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("combobox", { name: "保管場所" }).click();
    await page.getByRole("option", { name: "製品倉庫 1F", exact: true }).click();
    await dialog.getByRole("button", { name: "棚卸表を作る" }).click();
    const started = page.getByText(/棚卸 ST-\d{4}-\d{4} を始めました/);
    await expect(started).toBeVisible();
    const number = ((await started.textContent()) ?? "").match(/ST-\d{4}-\d{4}/)![0];
    const heading = page.getByRole("heading", { level: 1 });
    await expect(heading).toContainText(number);
    await expect(heading).toContainText("棚卸中");

    // 未入力のままでは確定できない
    await page.getByRole("button", { name: "確定する" }).click();
    await expect(page.getByText(/実棚数が未入力の品目が \d+件 あります/)).toBeVisible();

    // 帳簿数を入れてから、1品目だけ数え直した数にする
    await page.getByRole("button", { name: "未入力に帳簿数を入れる" }).click();
    await page.getByRole("combobox", { name: "表示で絞り込み" }).click();
    await page.getByRole("option", { name: "すべて" }).click();
    const first = page.getByRole("textbox", { name: /の実棚数$/ }).first();
    const book = Number(await first.inputValue());
    await first.fill(String(book > 0 ? book - 1 : book + 1));
    await page.getByRole("button", { name: "保存する" }).click();
    await expect(page.getByText(/実棚数を保存しました/)).toBeVisible();

    await page.getByRole("button", { name: "確定する" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "確定する" }).click();
    await expect(page.getByText(new RegExp(`棚卸 ${number} を確定しました（差異 1件`))).toBeVisible();
    await expect(heading).toContainText("確定");
    await expect(page.getByRole("button", { name: "保存する" })).toHaveCount(0);
    expect(errors, "コンソールエラー").toEqual([]);
  });
});

test.describe("受注 → 出荷 → 納品書 → 売上", () => {
  test("出荷すると製品在庫から出庫し、売上を確定すると売上一覧に載る", async ({ page }) => {
    test.setTimeout(180_000);
    const errors = collectErrors(page);

    // 1. 出荷元（製品倉庫 2F）に製品を入れておく
    await inboundNozzle(page, 100);

    // 2. 出荷待ちの受注から出荷予定を作る
    await open(page, "/shipments?tab=waiting&product=prd-22");
    const create = page.getByRole("link", { name: /の出荷予定を作る$/ }).first();
    const orderNumber = ((await create.getAttribute("aria-label")) ?? "").split(" ")[0]!;
    await create.click();
    await expect(page).toHaveURL(/\/shipments\/new\?order=/);
    await ready(page);
    await expect(page.getByRole("combobox", { name: "受注", exact: true })).toContainText(orderNumber);
    await page.getByRole("combobox", { name: "出荷元" }).click();
    await page.getByRole("option", { name: "製品倉庫 2F", exact: true }).click();
    // エアノズルだけを 10 個出荷する
    const quantities = page.getByRole("textbox", { name: /の出荷数量$/ });
    const count = await quantities.count();
    for (let i = 0; i < count; i += 1) await quantities.nth(i).fill("0");
    await page.getByRole("button", { name: "登録して出荷へ進む" }).click();
    await expect(page.getByText("出荷数量を1行以上入力してください")).toBeVisible();
    await page.getByRole("textbox", { name: /エアノズル M6.*の出荷数量$/ }).first().fill("10");
    await page.getByRole("button", { name: "登録して出荷へ進む" }).click();

    // 3. 出荷する（登録後に出荷の画面が開く）
    await expect(page).toHaveURL(/\/shipments\/(?!new)[^/?]+/);
    const shipDialog = page.getByRole("dialog");
    await expect(shipDialog).toContainText("出荷する");
    await shipDialog.getByRole("button", { name: "出荷する" }).click();
    const shippedToast = page.getByText(/出荷 SH-\d{4}-\d{4} を出荷しました（製品倉庫 2Fから 1品目を出庫）/);
    await expect(shippedToast).toBeVisible();
    const shipmentNumber = ((await shippedToast.textContent()) ?? "").match(/SH-\d{4}-\d{4}/)![0];
    const heading = page.getByRole("heading", { level: 1 });
    await expect(heading).toContainText("出荷済み");
    const detailUrl = page.url().replace(/\?.*$/, "");

    // 4. 納品書を開ける
    await page.getByRole("link", { name: "納品書" }).click();
    await ready(page);
    const note = page.getByRole("article", { name: `納品書 ${shipmentNumber}` });
    await expect(note).toContainText("エアノズル M6");
    await expect(note).toContainText("受領印");
    await page.getByRole("link", { name: "戻る" }).click();
    await expect(page).toHaveURL(detailUrl);
    await ready(page);

    // 5. 売上を確定する
    await page.getByRole("button", { name: "売上を確定", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "売上を確定する" }).click();
    const saleToast = page.getByText(/売上 SA-\d{4}-\d{4} を確定しました/);
    await expect(saleToast).toBeVisible();
    const saleNumber = ((await saleToast.textContent()) ?? "").match(/SA-\d{4}-\d{4}/)![0];
    await expect(heading).toContainText("売上確定");
    // 売上を確定した出荷は取り消せない
    await page.getByRole("button", { name: "その他" }).click();
    await expect(page.getByRole("menuitem", { name: "出荷を取り消す" })).toBeDisabled();
    await page.getByRole("menuitem", { name: "売上を見る" }).click();
    await ready(page);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(saleNumber);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("未請求");

    // 6. 売上一覧と入出庫履歴に反映されている
    await open(page, "/sales");
    await expect(page.getByRole("cell", { name: saleNumber })).toBeVisible();
    await open(page, "/inventory/transactions?item=prd-22&period=all");
    await expect(page.getByText(`${shipmentNumber} 出荷（${orderNumber}）`)).toBeVisible();
    expect(errors, "コンソールエラー").toEqual([]);
  });

  test("売上分析は集計の単位を切り替えられる", async ({ page }) => {
    const errors = collectErrors(page);
    await open(page, "/sales/analysis");
    await expect(page.getByText("月別の売上と粗利")).toBeVisible();
    await expect(page.getByText("顧客別の売上 上位10")).toBeVisible();
    await page.getByRole("combobox", { name: "集計の単位で絞り込み" }).click();
    await page.getByRole("option", { name: "製品別" }).click();
    await expect(page.getByText("製品別の売上 上位10")).toBeVisible();
    await expect(page).toHaveURL(/group=product/);
    await expect(page.locator("main tbody tr").first()).toBeVisible();
    expect(errors, "コンソールエラー").toEqual([]);
  });
});
