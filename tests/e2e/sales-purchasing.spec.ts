import { expect, test, type Page } from "@playwright/test";

/**
 * Phase 4 の完成条件「見積 → 受注 → 発注 → 入荷 を画面で操作できる」を、画面の操作だけで確かめる。
 * 与信の確認、在庫の引当・解除、分納、再読み込み後の保持もあわせて確かめる。
 */

/** コンソールのエラー（Hydration の不一致を含む）と未処理の例外を集める */
function collectErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  page.on("pageerror", (error) => errors.push(error.message));
  return errors;
}

async function open(page: Page, path: string) {
  await page.goto(path);
  await expect(page.getByRole("status", { name: "読み込み中" })).toHaveCount(0);
}

async function ready(page: Page) {
  await expect(page.getByRole("status", { name: "読み込み中" })).toHaveCount(0);
}

/** 見出しから伝票番号（QT-2612-0001 など）を読む */
async function documentNumber(page: Page, prefix: string): Promise<string> {
  const text = (await page.getByRole("heading", { level: 1 }).textContent()) ?? "";
  const match = text.match(new RegExp(`${prefix}-\\d{4}-\\d{4}`));
  expect(match, `見出しに ${prefix} の番号がある`).not.toBeNull();
  return match![0];
}

test.describe("見積 → 受注 → 発注 → 入荷", () => {
  test("画面の操作だけで一連の流れを進められ、再読み込みしても残る", async ({ page }) => {
    test.setTimeout(180_000);
    const errors = collectErrors(page);

    // 1. 顧客マスタから見積を作る（顧客が入った状態で開く）
    await open(page, "/masters/customers/cus-019");
    await page.getByRole("link", { name: "見積を作成" }).click();
    await expect(page).toHaveURL(/\/quotations\/new\?customer=cus-019$/);
    await ready(page);
    await expect(page.getByRole("combobox", { name: "顧客", exact: true })).toContainText("洛西精工株式会社");

    // 入力チェック：件名・製品が空のままでは登録できない
    await page.getByRole("button", { name: "登録する", exact: true }).click();
    await expect(page.getByText("件名を入力してください")).toBeVisible();

    await page.getByRole("textbox", { name: "件名", exact: true }).fill("精密シャフト 量産分");
    await page.getByRole("combobox", { name: "製品（1行目）" }).click();
    await page.getByRole("option", { name: /精密シャフト φ25×250/ }).click();
    // 製品を選ぶと品名・単価が入る
    await expect(page.getByRole("textbox", { name: "品名・仕様（1行目）" })).toHaveValue("精密シャフト φ25×250");
    await expect(page.getByRole("textbox", { name: "単価（1行目）" })).not.toHaveValue("");
    await page.getByRole("textbox", { name: "数量（1行目）" }).fill("1000");
    await page.getByRole("button", { name: "登録して提出済みにする" }).click();

    await expect(page).toHaveURL(/\/quotations\/(?!new)[^/?]+$/);
    await ready(page);
    const quotationNumber = await documentNumber(page, "QT");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("提出済み");

    // 2. 受注に変換する（与信限度額を超えるので確認が出る）
    await page.getByRole("button", { name: "受注に変換" }).click();
    const convert = page.getByRole("dialog");
    await convert.getByRole("textbox", { name: "客先注文番号", exact: true }).fill("RS-2612-0001");
    await convert.getByRole("button", { name: "受注を登録する" }).click();
    const credit = page.getByRole("alertdialog");
    await expect(credit).toContainText("与信限度額を超えます");
    await credit.getByRole("button", { name: "登録する" }).click();

    await expect(page).toHaveURL(/\/orders\/(?!new)[^/?]+$/);
    await ready(page);
    const orderUrl = page.url();
    const orderNumber = await documentNumber(page, "SO");
    await expect(page.getByText(`客先注文番号 RS-2612-0001`)).toBeVisible();
    await expect(page.getByRole("link", { name: quotationNumber })).toBeVisible();
    // 何も手配していないので「未手配」の案内が出て、材料の所要量が分かる
    await expect(page.getByText("まだ手配していない明細が 1件 あります")).toBeVisible();
    await page.getByRole("tab", { name: "材料の所要量" }).click();
    await expect(page.getByRole("link", { name: "S45C 丸棒 φ25" })).toBeVisible();
    // 与信を超えて登録したことが変更履歴に残る
    await page.getByRole("tab", { name: "変更履歴" }).click();
    await expect(page.getByText(/与信限度額を ¥[\d,]+ 超えて登録/)).toBeVisible();

    // 受注を変更すると、変更前後が履歴に残る
    await page.getByRole("link", { name: "変更", exact: true }).click();
    await ready(page);
    await page.getByRole("textbox", { name: "納入先", exact: true }).fill("本社工場 第2受入口");
    await page.getByRole("button", { name: "変更を保存する" }).click();
    // 金額は増えていないので、与信の確認は出ずに保存される
    await expect(page).toHaveURL(orderUrl);
    await ready(page);
    await expect(page.getByText("本社工場 第2受入口")).toBeVisible();

    // 3. 在庫の引当と解除（出荷待ちの受注で、1つ解除してから引き当て直す）
    await open(page, "/orders?status=ready");
    await page.locator("main tbody tr").first().locator("a").first().click();
    await ready(page);
    const releaseButton = page.getByRole("button", { name: /の引当を解除する$/ }).first();
    await releaseButton.click();
    const release = page.getByRole("dialog");
    await expect(release).toContainText("引当を解除する");
    await release.getByRole("textbox", { name: "解除数" }).fill("1");
    await release.getByRole("button", { name: "解除する" }).click();
    await expect(page.getByText(/の引当を 1 .* 解除しました/)).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).not.toContainText("出荷待ち");
    await page.getByRole("button", { name: /に在庫を引き当てる$/ }).first().click();
    const allocate = page.getByRole("dialog");
    await expect(allocate.getByRole("textbox", { name: "引当数" })).toHaveValue("1");
    await allocate.getByRole("button", { name: "引き当てる" }).click();
    await expect(page.getByText(/に在庫を 1 .* 引き当てました/)).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("出荷待ち");

    // 4. 材料マスタから発注する（材料・数量・仕入先が入った状態で開く）
    await open(page, "/masters/materials/mat-05");
    await page.getByRole("link", { name: "発注する", exact: true }).click();
    await expect(page).toHaveURL(/\/purchasing\/new\?items=mat-05/);
    await ready(page);
    await expect(page.getByRole("combobox", { name: "仕入先", exact: true })).not.toContainText("仕入先を選んでください");
    await expect(page.getByRole("combobox", { name: "材料（1行目）" })).toContainText("S45C 丸棒 φ25");
    await page.getByRole("textbox", { name: "発注数量（1行目）" }).fill("300");
    await page.getByRole("button", { name: "発注する", exact: true }).click();

    await expect(page).toHaveURL(/\/purchasing\/(?!new)[^/?]+$/);
    await ready(page);
    const poUrl = page.url();
    const poNumber = await documentNumber(page, "PO");
    await expect(page.getByRole("heading", { level: 1 })).toContainText("発注済み");

    // 注文書を開ける
    await page.getByRole("link", { name: "注文書" }).click();
    await ready(page);
    await expect(page.getByRole("article", { name: `注文書 ${poNumber}` })).toContainText("下記のとおり注文いたします");
    await page.getByRole("link", { name: "戻る" }).click();
    await expect(page).toHaveURL(poUrl);
    await ready(page);

    // 5. 分納：一部だけ入荷する
    await page.getByRole("button", { name: "S45C 丸棒 φ25の入荷を登録" }).click();
    const receive = page.getByRole("dialog");
    await expect(receive.getByRole("textbox", { name: "入荷数量" })).toHaveValue("300");
    // 発注残を超える数は入れられない
    await receive.getByRole("textbox", { name: "入荷数量" }).fill("301");
    await receive.getByRole("button", { name: "入荷を登録する" }).click();
    await expect(receive.getByText(/入荷数量が発注残を超えています/)).toBeVisible();
    await receive.getByRole("textbox", { name: "入荷数量" }).fill("120");
    await receive.getByRole("button", { name: "入荷を登録する" }).click();
    await expect(page.getByText(/120 kg 入荷しました（RV-\d{4}-\d{4}・分納、残り 180 kg）/)).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("一部入荷");

    // 6. 残りは入荷登録画面から入れる（完納）
    await open(page, "/purchasing/receipts");
    await page.getByRole("textbox", { name: "発注番号・仕入先・材料" }).fill(poNumber);
    await page.getByRole("button", { name: `${poNumber} S45C 丸棒 φ25 の入荷を登録` }).click();
    const rest = page.getByRole("dialog");
    await expect(rest.getByRole("textbox", { name: "入荷数量" })).toHaveValue("180");
    await rest.getByRole("button", { name: "入荷を登録する" }).click();
    await expect(page.getByText(/180 kg 入荷しました（RV-\d{4}-\d{4}・完納）/)).toBeVisible();
    await page.getByRole("tab", { name: "入荷履歴" }).click();
    await page.getByRole("textbox", { name: "入荷番号・発注番号・仕入先・材料" }).fill(poNumber);
    await expect(page.locator("main tbody tr")).toHaveCount(2);

    // 7. 再読み込みしても、受注・見積・発注の状態が残っている
    await open(page, poUrl);
    await page.reload();
    await ready(page);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("入荷済み");
    await page.getByRole("tab", { name: /入荷の記録/ }).click();
    await expect(page.getByRole("cell", { name: "120 kg" })).toBeVisible();
    await expect(page.getByRole("cell", { name: "180 kg" })).toBeVisible();

    await open(page, orderUrl);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(orderNumber);
    await expect(page.getByText("本社工場 第2受入口")).toBeVisible();
    await page.getByRole("link", { name: quotationNumber }).click();
    await ready(page);
    // 受注に変換した見積は「受注」になっている
    await expect(page.getByRole("heading", { level: 1 })).toContainText(`${quotationNumber}受注`);

    expect(errors).toEqual([]);
  });

  test("一覧の絞り込みは URL に残り、マスタ画面から条件付きで開ける", async ({ page }) => {
    await open(page, "/masters/suppliers/sup-001");
    await page.getByRole("tab", { name: /^発注/ }).click();
    await page.getByRole("link", { name: "すべて見る" }).click();
    await expect(page).toHaveURL(/\/purchasing\?supplier=sup-001$/);
    await ready(page);
    await expect(page.getByRole("combobox", { name: "仕入先で絞り込み" })).toContainText("浪速鋼材株式会社");
    const rows = page.locator("main tbody tr");
    await expect(rows.first()).toContainText("浪速鋼材株式会社");

    // 絞り込みを変えると URL が変わり、再読み込みしても残る
    await page.getByRole("combobox", { name: "状態で絞り込み" }).click();
    await page.getByRole("option", { name: "入荷済み", exact: true }).click();
    await expect(page).toHaveURL(/status=received/);
    await page.reload();
    await ready(page);
    await expect(page.getByRole("combobox", { name: "状態で絞り込み" })).toContainText("入荷済み");
    await expect(page.getByRole("combobox", { name: "仕入先で絞り込み" })).toContainText("浪速鋼材株式会社");
  });

  test("見積書・注文書が見つからないときは、一覧へ戻る案内を出す", async ({ page }) => {
    await open(page, "/print/quotation/unknown-id");
    await expect(page.getByText("見積書の元になる伝票が見つかりません")).toBeVisible();
    await expect(page.getByRole("link", { name: "見積一覧へ" })).toBeVisible();
  });
});
