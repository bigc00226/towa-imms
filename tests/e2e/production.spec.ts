import { expect, test, type Page } from "@playwright/test";

/**
 * Phase 5 の完成条件「作業実績が工程と指示の進捗に反映される」を、画面の操作だけで確かめる。
 * 生産指示の登録・変更・指示発行・材料出庫、現場の作業開始・終了、手入力、完成入庫まで進める。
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

test.describe("生産指示 → 材料出庫 → 作業実績 → 完成入庫", () => {
  test("作業実績が工程と生産指示の進捗に反映され、完成入庫で完了になる", async ({ page }) => {
    test.setTimeout(240_000);
    const errors = collectErrors(page);

    // 1. 製品マスタから生産指示を作る（見込生産）
    await open(page, "/masters/products/prd-22");
    await page.getByRole("link", { name: "生産指示を作成" }).click();
    await expect(page).toHaveURL(/\/production\/new\?product=prd-22$/);
    await ready(page);
    await expect(page.getByRole("combobox", { name: "製品", exact: true })).toContainText("エアノズル M6");
    // 標準工程が入っている
    await expect(page.getByRole("combobox", { name: "工程（1番目）" })).toContainText("材料準備");
    // 数量が空のままでは登録できない
    await page.getByRole("button", { name: "計画として保存" }).click();
    await expect(page.getByText("生産数量を入力してください")).toBeVisible();
    await page.getByRole("textbox", { name: "生産数量" }).fill("10");
    await page.getByRole("button", { name: "計画として保存" }).click();

    await expect(page).toHaveURL(/\/production\/(?!new)[^/?]+$/);
    await ready(page);
    const detailUrl = page.url();
    const heading = page.getByRole("heading", { level: 1 });
    await expect(heading).toContainText("計画");
    const number = ((await heading.textContent()) ?? "").match(/MO-\d{4}-\d{4}/)![0];

    // 2. 数量を変更する（変更履歴に残る）
    await page.getByRole("link", { name: "変更", exact: true }).click();
    await ready(page);
    await page.getByRole("textbox", { name: "生産数量" }).fill("12");
    await page.getByRole("button", { name: "変更を保存する" }).click();
    await expect(page).toHaveURL(detailUrl);
    await ready(page);
    await expect(page.getByText("12 個").first()).toBeVisible();
    await page.getByRole("tab", { name: "変更履歴" }).click();
    await expect(page.getByText(/数量 10→12/)).toBeVisible();
    await page.getByRole("tab", { name: /^工程/ }).click();

    // 3. 製造指示を発行する
    await page.getByRole("button", { name: "指示を発行" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "指示を発行" }).click();
    await expect(heading).toContainText("指示済み");

    // 製造指示書を開ける
    await page.getByRole("link", { name: "製造指示書" }).click();
    await ready(page);
    await expect(page.getByRole("article", { name: `製造指示書 ${number}` })).toContainText("使用材料");
    await page.getByRole("link", { name: "戻る" }).click();
    await expect(page).toHaveURL(detailUrl);
    await ready(page);

    // 4. 材料を出庫する
    await expect(page.getByText("材料をまだ出庫していません")).toBeVisible();
    await page.getByRole("button", { name: "材料出庫" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "出庫する" }).click();
    await expect(page.getByText(`${number} の材料 1品目を出庫しました`)).toBeVisible();

    // 5. 現場の作業開始・終了（最初の工程）
    await open(page, "/work-records/entry");
    await page.getByRole("combobox", { name: "生産指示", exact: true }).click();
    await page.getByRole("option", { name: new RegExp(number) }).click();
    await expect(page.getByRole("combobox", { name: "工程", exact: true })).toContainText("材料準備");
    await page.getByRole("button", { name: "開始" }).click();
    await expect(page.getByText(/さんの作業を開始しました/)).toBeVisible();
    const finish = page.getByRole("button", { name: /さんの作業を終了$/ });
    await expect(finish).toBeVisible();
    await finish.click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("textbox", { name: "良品数" }).fill("12");
    await dialog.getByRole("textbox", { name: "休憩時間" }).fill("0");
    await dialog.getByRole("button", { name: "終了して実績を登録" }).click();
    await expect(page.getByText(/作業実績 WR-\d{4}-\d{4} を登録しました（材料準備 の進捗 100%）/)).toBeVisible();

    // 6. 残りの工程は手入力する
    await page.getByRole("tab", { name: "実績を手入力" }).click();
    await page.getByRole("combobox", { name: "生産指示", exact: true }).click();
    await page.getByRole("option", { name: new RegExp(number) }).click();
    await expect(page.getByRole("combobox", { name: "工程", exact: true })).toContainText("切断");
    await page.getByLabel("開始時刻").fill("04:00");
    await page.getByLabel("終了時刻").fill("04:10");
    // 前工程の良品数（12）を超えては登録できない
    await page.getByRole("textbox", { name: "良品数" }).fill("13");
    await page.getByRole("button", { name: "登録する" }).click();
    await expect(page.getByText(/前工程「材料準備」の良品数（12）を超えています/)).toBeVisible();

    // 04:00 から10分ずつ（日中の作業実績と時間帯が重ならないよう早朝にする）
    let minute = 4 * 60 + 10;
    for (let i = 0; i < 8; i++) {
      const step = page.getByRole("combobox", { name: "工程", exact: true });
      if (/工程を選んでください/.test((await step.textContent()) ?? "")) break;
      const endMinute = minute + 10;
      const end = `${String(Math.floor(endMinute / 60)).padStart(2, "0")}:${String(endMinute % 60).padStart(2, "0")}`;
      await page.getByLabel("終了時刻").fill(end);
      await page.getByRole("textbox", { name: "良品数" }).fill("12");
      await page.getByRole("button", { name: "登録する" }).click();
      await expect(page.getByText(/作業実績 WR-\d{4}-\d{4} を登録しました/).last()).toBeVisible();
      await expect(page.getByLabel("開始時刻")).toHaveValue(end);
      minute += 10;
    }

    // 7. 生産指示の進捗に反映され、完成入庫を待つ状態になる
    await open(page, detailUrl);
    await expect(page.getByText("最終工程の良品 12 個 が完成入庫を待っています")).toBeVisible();
    await expect(page.locator("main").getByText("100%").first()).toBeVisible();
    await page.getByRole("button", { name: "完成入庫", exact: true }).click();
    const receive = page.getByRole("dialog");
    await expect(receive.getByRole("textbox", { name: "入庫数" })).toHaveValue("12");
    await receive.getByRole("button", { name: "入庫する" }).click();
    await expect(page.getByText("エアノズル M6 を 12 個 入庫しました。生産完了になりました")).toBeVisible();
    await expect(heading).toContainText("完了");

    // 8. 作業実績の一覧で、この指示の実績だけを見られる
    await page.getByRole("tab", { name: /作業実績/ }).click();
    await page.getByRole("link", { name: "作業実績一覧で見る" }).click();
    await expect(page).toHaveURL(/\/work-records\?production=/);
    await ready(page);
    await expect(page.getByText(`${number}`).first()).toBeVisible();
    await page.getByRole("combobox", { name: "期間で絞り込み" }).click();
    await page.getByRole("option", { name: "全期間" }).click();
    await expect(page.locator("main tbody tr")).toHaveCount(6);

    // 9. 再読み込みしても残る
    await open(page, detailUrl);
    await page.reload();
    await ready(page);
    await expect(heading).toContainText("完了");
    await expect(page.getByText("12／12").first()).toBeVisible();

    expect(errors).toEqual([]);
  });

  test("工程進捗とスケジュールは絞り込みが URL に残る", async ({ page }) => {
    const errors = collectErrors(page);
    await open(page, "/production/processes");
    const card = page.getByRole("button", { name: /^旋盤加工/ });
    await card.click();
    await expect(page).toHaveURL(/process=/);
    await expect(card).toHaveAttribute("aria-pressed", "true");
    await page.reload();
    await ready(page);
    await expect(page.getByRole("combobox", { name: "工程で絞り込み" })).toContainText("旋盤加工");

    await open(page, "/production/schedule");
    await expect(page.getByRole("region", { name: "生産スケジュールの日程表" })).toBeVisible();
    await page.getByRole("button", { name: "次の週へ" }).click();
    await expect(page).toHaveURL(/from=\d{4}-\d{2}-\d{2}/);
    await page.getByRole("button", { name: "今週" }).click();
    await expect(page).not.toHaveURL(/from=/);
    expect(errors).toEqual([]);
  });

  test("製造指示書が見つからないときは、一覧へ戻る案内を出す", async ({ page }) => {
    await open(page, "/print/production-order/unknown-id");
    await expect(page.getByText("製造指示書の元になる伝票が見つかりません")).toBeVisible();
    await expect(page.getByRole("link", { name: "生産指示一覧へ" })).toBeVisible();
  });
});
