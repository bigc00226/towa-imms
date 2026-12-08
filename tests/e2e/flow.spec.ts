import { expect, test, type Page } from "@playwright/test";

/**
 * 指示書19章の業務フロー（15手順）を、新しく登録した顧客で、画面の操作だけで最後まで通す。
 * 顧客登録 → 見積 → 受注 → 生産指示 → 材料発注 → 入荷 → 作業実績 → 工数集計 → 完成入庫 →
 * 製品在庫 → 出荷 → 売上確定 → 請求書 → 一部入金 → 残高確認。
 * 各手順の結果が次の画面に引き継がれ、再読み込みしても残ることを確かめる。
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

/** 見出しから伝票番号（QT-2612-0001 など）を読む */
async function documentNumber(page: Page, prefix: string): Promise<string> {
  const text = (await page.getByRole("heading", { level: 1 }).textContent()) ?? "";
  const match = text.match(new RegExp(`${prefix}-\\d{4}-\\d{4}`));
  expect(match, `見出しに ${prefix} の番号がある`).not.toBeNull();
  return match![0];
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

const CUSTOMER = "みなと野精機株式会社";
const PRODUCT = "エアノズル M6";
const ORDER_QTY = 10;

test.describe("業務フロー（指示書19章の15手順）", () => {
  test("顧客登録から入金後の残高確認まで、画面の操作だけで通せる", async ({ page }) => {
    test.setTimeout(420_000);
    const errors = collectErrors(page);
    const heading = page.getByRole("heading", { level: 1 });

    // 1. 顧客を登録する
    await open(page, "/masters/customers/new");
    await page.getByRole("textbox", { name: "会社名", exact: true }).fill(CUSTOMER);
    await page.getByRole("textbox", { name: "フリガナ", exact: true }).fill("みなとのせいき");
    await page.getByRole("textbox", { name: "与信限度額", exact: true }).fill("5000000");
    await page.getByRole("button", { name: "登録する", exact: true }).click();
    await expect(page.getByText(`顧客「${CUSTOMER}」を登録しました`)).toBeVisible();
    await expect(page).toHaveURL(/\/masters\/customers\/(?!new)[^/?]+$/);
    await ready(page);
    const customerId = page.url().split("/").pop()!;
    await expect(heading).toContainText(CUSTOMER);

    // 2. 見積を作成して提出する
    await page.getByRole("link", { name: "見積を作成" }).click();
    await expect(page).toHaveURL(new RegExp(`/quotations/new\\?customer=${customerId}$`));
    await ready(page);
    await expect(page.getByRole("combobox", { name: "顧客", exact: true })).toContainText(CUSTOMER);
    await page.getByRole("textbox", { name: "件名", exact: true }).fill("エアノズル 初回分");
    await page.getByRole("combobox", { name: "製品（1行目）" }).click();
    await page.getByRole("option", { name: new RegExp(PRODUCT) }).click();
    await page.getByRole("textbox", { name: "数量（1行目）" }).fill(String(ORDER_QTY));
    await page.getByRole("button", { name: "登録して提出済みにする" }).click();
    await expect(page).toHaveURL(/\/quotations\/(?!new)[^/?]+$/);
    await ready(page);
    const quotationNumber = await documentNumber(page, "QT");
    await expect(heading).toContainText("提出済み");

    // 3. 受注に変換する
    await page.getByRole("button", { name: "受注に変換" }).click();
    const convert = page.getByRole("dialog");
    await convert.getByRole("textbox", { name: "客先注文番号", exact: true }).fill("MN-0001");
    await convert.getByRole("button", { name: "受注を登録する" }).click();
    await expect(page).toHaveURL(/\/orders\/(?!new)[^/?]+$/);
    await ready(page);
    const orderUrl = page.url();
    const orderNumber = await documentNumber(page, "SO");
    await expect(page.getByRole("link", { name: quotationNumber })).toBeVisible();
    await expect(page.getByText("まだ手配していない明細が 1件 あります")).toBeVisible();

    // 4. 受注から生産指示を作成し、製造指示を発行する（受注数＋予備）
    await page.getByRole("link", { name: `${PRODUCT}の生産指示を作成` }).click();
    await expect(page).toHaveURL(/\/production\/new\?line=/);
    await ready(page);
    await expect(page.getByRole("combobox", { name: "製品", exact: true })).toContainText(PRODUCT);
    const qtyBox = page.getByRole("textbox", { name: "生産数量" });
    const productionQty = Number((await qtyBox.inputValue()).replace(/,/g, ""));
    expect(productionQty).toBeGreaterThanOrEqual(ORDER_QTY);
    await page.getByRole("button", { name: "登録して指示を発行" }).click();
    await expect(page.getByText(/生産指示 MO-\d{4}-\d{4} を登録し、製造指示を発行しました/)).toBeVisible();
    await expect(page).toHaveURL(/\/production\/(?!new)[^/?]+$/);
    await ready(page);
    const productionUrl = page.url();
    const productionNumber = await documentNumber(page, "MO");
    await expect(heading).toContainText("指示済み");
    await expect(page.getByRole("link", { name: orderNumber })).toBeVisible();

    // 5. 材料を発注する（材料マスタから、材料と仕入先が入った状態で開く）
    await open(page, "/masters/materials/mat-20");
    await page.getByRole("link", { name: "発注する", exact: true }).click();
    await expect(page).toHaveURL(/\/purchasing\/new\?items=mat-20/);
    await ready(page);
    await page.getByRole("textbox", { name: "発注数量（1行目）" }).fill("5");
    await page.getByRole("button", { name: "発注する", exact: true }).click();
    await expect(page).toHaveURL(/\/purchasing\/(?!new)[^/?]+$/);
    await ready(page);
    const poNumber = await documentNumber(page, "PO");
    await expect(heading).toContainText("発注済み");

    // 6. 材料を入荷する
    await page.getByRole("button", { name: /の入荷を登録$/ }).first().click();
    const receive = page.getByRole("dialog");
    await expect(receive.getByRole("textbox", { name: "入荷数量" })).toHaveValue("5");
    await receive.getByRole("button", { name: "入荷を登録する" }).click();
    await expect(page.getByText(/入荷しました（RV-\d{4}-\d{4}・完納）/)).toBeVisible();
    await expect(heading).toContainText("入荷済み");

    // 材料を出庫する（最初の工程の前に必要）
    await open(page, productionUrl);
    await page.getByRole("button", { name: "材料出庫" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "出庫する" }).click();
    await expect(page.getByText(`${productionNumber} の材料 1品目を出庫しました`)).toBeVisible();

    // 7. 作業実績を工程ごとに登録する（早朝の時間帯で、ほかの実績と重ならないようにする）
    await open(page, "/work-records/entry");
    await page.getByRole("tab", { name: "実績を手入力" }).click();
    await page.getByRole("combobox", { name: "生産指示", exact: true }).click();
    await page.getByRole("option", { name: new RegExp(productionNumber) }).click();
    await expect(page.getByRole("combobox", { name: "工程", exact: true })).toContainText("材料準備");
    await page.getByLabel("開始時刻").fill("03:00");
    let minute = 3 * 60;
    let steps = 0;
    for (let i = 0; i < 10; i++) {
      const step = page.getByRole("combobox", { name: "工程", exact: true });
      if (/工程を選んでください/.test((await step.textContent()) ?? "")) break;
      const endMinute = minute + 10;
      const end = `${String(Math.floor(endMinute / 60)).padStart(2, "0")}:${String(endMinute % 60).padStart(2, "0")}`;
      await page.getByLabel("終了時刻").fill(end);
      await page.getByRole("textbox", { name: "良品数" }).fill(String(productionQty));
      await page.getByRole("button", { name: "登録する" }).click();
      await expect(page.getByText(/作業実績 WR-\d{4}-\d{4} を登録しました/).last()).toBeVisible();
      await expect(page.getByLabel("開始時刻")).toHaveValue(end);
      minute = endMinute;
      steps += 1;
    }
    expect(steps).toBeGreaterThan(1);

    // 8. 工数集計で、この生産指示の作業時間を確かめる（10分 × 工程数）
    await open(page, "/work-records/summary?group=order");
    const summaryRow = page.getByRole("row").filter({ hasText: productionNumber });
    await expect(summaryRow).toBeVisible();
    // 実績工数は時間（小数1桁まで、末尾の0は付けない）
    await expect(summaryRow).toContainText(`${Number(((steps * 10) / 60).toFixed(1))}h`);

    // 9. 生産を完了する（完成入庫。受注分は自動で引き当てる）
    await open(page, productionUrl);
    await expect(page.getByText(`最終工程の良品 ${productionQty} 個 が完成入庫を待っています`)).toBeVisible();
    await page.getByRole("button", { name: "完成入庫", exact: true }).click();
    const finish = page.getByRole("dialog");
    await expect(finish.getByRole("textbox", { name: "入庫数" })).toHaveValue(String(productionQty));
    await finish.getByRole("button", { name: "入庫する" }).click();
    await expect(page.getByText(`${PRODUCT} を ${productionQty} 個 入庫しました（受注 ${orderNumber} へ ${ORDER_QTY} 引当）。生産完了になりました`)).toBeVisible();
    await expect(heading).toContainText("完了");

    // 10. 完成品の在庫：受注は出荷待ちになり、受注分が引き当たっている
    await open(page, orderUrl);
    await expect(heading).toContainText("出荷待ち");
    await open(page, "/inventory/products");
    await page.getByRole("textbox", { name: "品番・製品名・分類・図番" }).fill("NZ-030");
    await expect(page.getByRole("row").filter({ hasText: PRODUCT }).first()).toBeVisible();

    // 11. 出荷する
    await open(page, orderUrl);
    await page.getByRole("link", { name: "出荷予定を作る" }).click();
    await expect(page).toHaveURL(/\/shipments\/new\?order=/);
    await ready(page);
    await expect(page.getByRole("textbox", { name: new RegExp(`${PRODUCT}.*の出荷数量$`) }).first()).toHaveValue(String(ORDER_QTY));
    await page.getByRole("button", { name: "登録して出荷へ進む" }).click();
    await expect(page).toHaveURL(/\/shipments\/(?!new)[^/?]+/);
    const shipDialog = page.getByRole("dialog");
    await shipDialog.getByRole("button", { name: "出荷する" }).click();
    const shipped = page.getByText(/出荷 SH-\d{4}-\d{4} を出荷しました/);
    await expect(shipped).toBeVisible();
    await expect(heading).toContainText("出荷済み");

    // 12. 売上を確定する
    await page.getByRole("button", { name: "売上を確定", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "売上を確定する" }).click();
    const saleToast = page.getByText(/売上 SA-\d{4}-\d{4} を確定しました（税抜 ¥[\d,]+）/);
    await expect(saleToast).toBeVisible();
    const subtotal = parseYen(((await saleToast.textContent()) ?? "").match(/税抜 (¥[\d,]+)/)![1]!);
    await expect(heading).toContainText("売上確定");
    await open(page, orderUrl);
    await expect(heading).toContainText("完了");

    // 13. 請求書を作成する（締日を今日にして、今日の売上を対象にする）
    const today = await page.evaluate(() => {
      const d = new Date();
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    });
    await open(page, `/invoices/new?customer=${customerId}`);
    await expect(page.getByRole("tab", { name: "顧客を選んで作成" })).toHaveAttribute("aria-selected", "true");
    await page.getByRole("textbox", { name: "締日", exact: true }).fill(today);
    await page.getByRole("button", { name: "請求書を発行する" }).click();
    const issued = page.getByText(/請求書 IV-\d{4}-\d{4} を発行しました（¥[\d,]+）/);
    await expect(issued).toBeVisible();
    const issuedText = (await issued.textContent()) ?? "";
    const invoiceNumber = issuedText.match(/IV-\d{4}-\d{4}/)![0];
    const total = parseYen(issuedText.match(/（(¥[\d,]+)）/)![1]!);
    // 消費税は請求書ごとに1回だけ端数処理（10%・切り捨て）
    expect(total).toBe(subtotal + Math.floor(subtotal * 0.1));
    await expect(page).toHaveURL(/\/invoices\/(?!new)[^/?]+$/);
    await ready(page);
    const invoiceUrl = page.url();
    await expect(heading).toContainText("未入金");

    // 14. 一部入金を登録して消し込む
    await page.getByRole("link", { name: "入金を登録" }).first().click();
    await expect(page).toHaveURL(/\/payments\/new\?customer=.+&invoice=/);
    await ready(page);
    const paid = Math.floor(total / 3);
    await fillAmount(page, "入金額", paid);
    await fillAmount(page, `${invoiceNumber}の消込額`, paid);
    await page.getByRole("button", { name: "入金を登録する" }).click();
    await expect(page.getByText(new RegExp(`入金 RC-\\d{4}-\\d{4} を登録しました（消込 ${yen(paid)}）`))).toBeVisible();

    // 15. 残高を確認する（請求額 − 入金額）。請求の詳細・売掛金残高レポートで同じ額になる
    await open(page, invoiceUrl);
    await page.reload();
    await ready(page);
    await expect(heading).toContainText("一部入金");
    await expect(page.getByText(`一部入金です（残高 ${yen(total - paid)}）`)).toBeVisible();
    await open(page, "/reports/receivables");
    const balanceRow = page.getByRole("tabpanel", { name: "残高一覧" }).getByRole("row").filter({ hasText: CUSTOMER });
    await expect(balanceRow).toContainText(yen(total - paid));

    // 一連の操作は操作ログに残り、全体検索で顧客名から伝票をたどれる
    await open(page, "/settings?tab=logs");
    await expect(page.getByRole("tabpanel", { name: "操作ログ" }).getByText(invoiceNumber).first()).toBeVisible();
    await page.keyboard.press("Control+k");
    await page.getByPlaceholder("画面名・伝票番号・取引先名・品名・社員名を入力").fill(CUSTOMER);
    const dialog = page.getByRole("dialog", { name: "全体検索" });
    for (const n of [quotationNumber, orderNumber, invoiceNumber]) await expect(dialog.getByText(n)).toBeVisible();
    await page.keyboard.press("Escape");
    expect(poNumber).toMatch(/^PO-/);
    expect(errors, "コンソールエラー").toEqual([]);
  });
});
