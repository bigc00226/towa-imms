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

async function open(page: Page, path: string) {
  await page.goto(path);
  await expect(page.getByRole("status", { name: "読み込み中" })).toHaveCount(0);
}

test.describe("顧客マスタ", () => {
  test("入力チェック → 登録 → 編集 → 変更履歴 → 削除 ができる", async ({ page }) => {
    const errors = collectErrors(page);
    await open(page, "/masters/customers/new");
    await expect(page.getByRole("textbox", { name: "顧客コード", exact: true })).toHaveValue("C0021");

    // 必須の項目が空のままでは登録できず、項目ごとにメッセージが出る
    await page.getByRole("button", { name: "登録する" }).click();
    await expect(page.getByText("会社名を入力してください")).toBeVisible();
    await expect(page.getByText("フリガナを入力してください")).toBeVisible();
    await expect(page.getByText("与信限度額を入力してください")).toBeVisible();

    await page.getByRole("textbox", { name: "会社名", exact: true }).fill("河内テクノサービス株式会社");
    await page.getByRole("textbox", { name: "フリガナ", exact: true }).fill("かわちてくのさーびす");
    await page.getByRole("textbox", { name: "電話番号", exact: true }).fill("０６ー１７００ー１２３４");
    await page.getByRole("textbox", { name: "郵便番号", exact: true }).fill("5770066");
    await page.getByRole("textbox", { name: "与信限度額", exact: true }).fill("３，０００，０００");
    await page.getByRole("button", { name: "登録する" }).click();

    await expect(page).toHaveURL(/\/masters\/customers\/[0-9a-f-]{36}$/);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("河内テクノサービス株式会社");
    await expect(page.getByText("カワチテクノサービス")).toBeVisible();
    await expect(page.getByText("〒577-0066")).toBeVisible();
    await expect(page.getByText("06-1700-1234")).toBeVisible();
    await expect(page.getByText("¥3,000,000").first()).toBeVisible();
    const detailUrl = page.url();

    // 編集すると、変更前後の値が変更履歴に残る
    await page.getByRole("link", { name: "編集" }).click();
    await expect(page.getByRole("textbox", { name: "会社名", exact: true })).toHaveValue("河内テクノサービス株式会社");
    await page.getByRole("textbox", { name: "先方担当者", exact: true }).fill("吉川 誠");
    await page.getByRole("button", { name: "更新する" }).click();
    await expect(page).toHaveURL(detailUrl);
    await expect(page.getByText("吉川 誠")).toBeVisible();
    await page.getByRole("tab", { name: "変更履歴" }).click();
    await expect(page.getByRole("cell", { name: "先方担当者" })).toBeVisible();
    await expect(page.getByRole("cell", { name: "吉川 誠" })).toBeVisible();

    // どこにも使われていない顧客は削除できる
    await page.getByRole("button", { name: "削除" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "削除する" }).click();
    await expect(page).toHaveURL(/\/masters\/customers$/);
    await expect(page.getByRole("link", { name: "河内テクノサービス株式会社" })).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("コードが重複していると、その欄にメッセージが出る", async ({ page }) => {
    await open(page, "/masters/customers/new");
    await page.getByRole("textbox", { name: "顧客コード", exact: true }).fill("c0001");
    await page.getByRole("textbox", { name: "会社名", exact: true }).fill("重複確認工業株式会社");
    await page.getByRole("textbox", { name: "フリガナ", exact: true }).fill("ジュウフクカクニン");
    await page.getByRole("textbox", { name: "与信限度額", exact: true }).fill("0");
    await page.getByRole("button", { name: "登録する" }).click();
    await expect(page.getByRole("alert").filter({ hasText: "顧客コード「C0001」は「関西機工株式会社」で使われています" })).toBeVisible();
    await expect(page.getByRole("textbox", { name: "顧客コード", exact: true })).toHaveAttribute("aria-invalid", "true");
    await expect(page).toHaveURL(/\/new$/);
  });

  test("使われている顧客は削除できず、代わりに無効にできる", async ({ page }) => {
    await open(page, "/masters/customers/cus-001");
    await page.getByRole("button", { name: "削除" }).click();
    const dialog = page.getByRole("alertdialog");
    await expect(dialog).toContainText("削除できません");
    await expect(dialog).toContainText("受注");
    await dialog.getByRole("button", { name: "無効にする" }).click();
    await expect(page.getByRole("heading", { level: 1 })).toContainText("無効");
    await expect(page.getByRole("button", { name: "有効に戻す" })).toBeVisible();
  });

  test("一覧で検索・絞り込みができ、条件は URL に残る", async ({ page }) => {
    await open(page, "/masters/customers");
    await page.getByPlaceholder(/コード・会社名/).fill("ﾅﾝｺｳ");
    await expect(page.getByRole("link", { name: "南港エンジニアリング株式会社" })).toBeVisible();
    await expect(page.getByText("1社中 1〜1社を表示")).toBeVisible();
    await page.getByPlaceholder(/コード・会社名/).fill("");
    await page.getByRole("combobox", { name: "状態で絞り込み" }).click();
    await page.getByRole("option", { name: "無効のみ" }).click();
    await expect(page).toHaveURL(/status=inactive/);
    await expect(page.getByRole("link", { name: "彦根オートパーツ株式会社" })).toBeVisible();
    await page.reload();
    await expect(page.getByRole("link", { name: "彦根オートパーツ株式会社" })).toBeVisible();
    await expect(page.getByRole("link", { name: "関西機工株式会社" })).toHaveCount(0);
  });
});

test.describe("製品マスタ", () => {
  test("材料構成・標準工程を編集でき、原価の目安を標準原価に入れられる", async ({ page }) => {
    const errors = collectErrors(page);
    await open(page, "/masters/products/prd-01/edit");
    await expect(page.getByRole("textbox", { name: "品番", exact: true })).toHaveValue("SS-250");

    // 材料を1行足して選ぶ
    await page.getByRole("button", { name: "材料を追加" }).click();
    await page.getByRole("combobox", { name: "材料（2行目）" }).click();
    await page.getByRole("option", { name: /SS400 丸棒 φ20/ }).click();
    await page.getByRole("textbox", { name: "使用量（2行目）" }).fill("0.2");

    // 同じ材料を2行に入れると、その行にメッセージが出て保存できない
    await page.getByRole("button", { name: "材料を追加" }).click();
    await page.getByRole("combobox", { name: "材料（3行目）" }).click();
    await page.getByRole("option", { name: /S45C 丸棒 φ25/ }).click();
    await page.getByRole("textbox", { name: "使用量（3行目）" }).fill("1");
    await page.getByRole("button", { name: "更新する" }).click();
    await expect(page.getByText("同じ材料が2回あります。1行にまとめてください")).toBeVisible();
    await page.getByRole("button", { name: "3行目の材料を削除" }).click();

    // 工程の順番を入れ替える
    await expect(page.getByRole("combobox", { name: "工程（1番目）" })).toContainText("材料準備");
    await page.getByRole("button", { name: "2番目の工程を上へ" }).click();
    await expect(page.getByRole("combobox", { name: "工程（1番目）" })).toContainText("切断");
    await expect(page.getByRole("combobox", { name: "工程（2番目）" })).toContainText("材料準備");

    // 原価の目安を標準原価に入れる
    const estimate = (await page.getByText("原価の目安（10円単位）").locator("xpath=following-sibling::dd").textContent()) ?? "";
    await page.getByRole("button", { name: "目安を標準原価に入れる" }).click();
    await expect(page.getByRole("textbox", { name: "標準原価", exact: true })).toHaveValue(estimate.replace(/[^\d,]/g, ""));

    await page.getByRole("button", { name: "更新する" }).click();
    await expect(page).toHaveURL(/\/masters\/products\/prd-01$/);
    await page.getByRole("tab", { name: "材料構成・工程（2・7）" }).click();
    await expect(page.getByRole("cell", { name: "SS400 丸棒 φ20" })).toBeVisible();
    await page.getByRole("tab", { name: "変更履歴" }).click();
    await expect(page.getByRole("cell", { name: "材料構成" })).toBeVisible();
    await expect(page.getByRole("cell", { name: "標準工程" })).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("既存の製品を複製して登録できる", async ({ page }) => {
    await open(page, "/masters/products/prd-04");
    await page.getByRole("link", { name: "複製して登録" }).click();
    await expect(page).toHaveURL(/\/masters\/products\/new\?copy=prd-04$/);
    await expect(page.getByRole("textbox", { name: "品番", exact: true })).toHaveValue("");
    await expect(page.getByRole("textbox", { name: "品名", exact: true })).toHaveValue("スプラインシャフト φ30×400（複製）");
    await page.getByRole("textbox", { name: "品番", exact: true }).fill("sf-450");
    await page.getByRole("textbox", { name: "品名", exact: true }).fill("スプラインシャフト φ30×450");
    await page.getByRole("button", { name: "登録する" }).click();
    await expect(page).toHaveURL(/\/masters\/products\/[0-9a-f-]{36}$/);
    // Next.js は直前の画面を非表示のまま残すため、表示中のものだけを見る
    await expect(page.getByText("品番 SF-450").filter({ visible: true })).toBeVisible();
    await expect(page.getByRole("tab", { name: /材料構成・工程（1・\d+）/ })).toBeVisible();
  });
});

test.describe("項目の少ないマスタ", () => {
  test("部門をダイアログで登録・編集・削除でき、詳細は右側のパネルに出る", async ({ page }) => {
    const errors = collectErrors(page);
    await open(page, "/masters/departments");
    await page.getByRole("button", { name: "新規登録" }).click();
    const create = page.getByRole("dialog", { name: "部門の新規登録" });
    await expect(create.getByRole("textbox", { name: "部門コード", exact: true })).toHaveValue("D71");
    await create.getByRole("button", { name: "登録する" }).click();
    await expect(create.getByText("部門名を入力してください")).toBeVisible();
    await create.getByRole("textbox", { name: "部門名", exact: true }).fill("品質保証課");
    await create.getByRole("button", { name: "登録する" }).click();
    await expect(create).toHaveCount(0);

    // 登録した部門の詳細が開き、URL で開き直せる
    await expect(page).toHaveURL(/\?id=/);
    const panel = page.getByRole("dialog", { name: /品質保証課/ });
    await expect(panel).toBeVisible();
    await expect(panel.getByText("部門コード D71")).toBeVisible();
    await expect(panel.getByRole("button", { name: "削除" })).not.toBeFocused();

    // 編集：キャンセルすると破棄してよいか確かめる
    await panel.getByRole("button", { name: "編集" }).click();
    const edit = page.getByRole("dialog", { name: "部門の編集" });
    await edit.getByRole("textbox", { name: "部門名", exact: true }).fill("品質保証部");
    await edit.getByRole("button", { name: "キャンセル" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "入力に戻る" }).click();
    await expect(edit.getByRole("textbox", { name: "部門名", exact: true })).toHaveValue("品質保証部");
    await edit.getByRole("button", { name: "更新する" }).click();
    await expect(edit).toHaveCount(0);
    const renamed = page.getByRole("dialog", { name: /品質保証部/ });
    await expect(renamed.getByRole("cell", { name: "品質保証課" })).toBeVisible();

    await page.reload();
    await expect(page.getByRole("dialog", { name: /品質保証部/ })).toBeVisible();

    // どこにも使われていないので削除できる
    await page.getByRole("dialog", { name: /品質保証部/ }).getByRole("button", { name: "削除" }).click();
    await page.getByRole("alertdialog").getByRole("button", { name: "削除する" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await expect(page).not.toHaveURL(/id=/);
    await expect(page.getByRole("cell", { name: "品質保証部" })).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("詳細パネルの一覧から関連する画面へ移れる", async ({ page }) => {
    await open(page, "/masters/departments?id=dep-05");
    const panel = page.getByRole("dialog", { name: /製造一課/ });
    await expect(panel.getByText("所属している社員（7名）")).toBeVisible();
    await panel.getByRole("cell", { name: "松本 拓也" }).click();
    await expect(page).toHaveURL(/\/masters\/employees\/emp-011$/);
    await expect(page.getByRole("heading", { level: 1 })).toContainText("松本 拓也");
    await expect(page.getByRole("dialog")).toHaveCount(0);
  });

  test("使われている保管場所は区分を変えられない", async ({ page }) => {
    await open(page, "/masters/locations?id=loc-01");
    await page.getByRole("dialog", { name: /第1倉庫 材料棚A/ }).getByRole("button", { name: "編集" }).click();
    const edit = page.getByRole("dialog", { name: "保管場所の編集" });
    await expect(edit.getByRole("combobox", { name: "区分" })).toBeDisabled();
    await expect(edit.getByText("使われているため区分は変えられません")).toBeVisible();
  });

  test("支払条件の名称は条件に合わせて入り、手で書いた名称は残る", async ({ page }) => {
    await open(page, "/masters/payment-terms");
    await page.getByRole("button", { name: "新規登録" }).click();
    const dialog = page.getByRole("dialog", { name: "支払条件の新規登録" });
    const name = dialog.getByRole("textbox", { name: "名称", exact: true });
    await expect(name).toHaveValue("末日締め 翌月末日払い（振込）");
    await dialog.getByRole("combobox", { name: "締日" }).click();
    await page.getByRole("option", { name: "15日", exact: true }).click();
    await expect(name).toHaveValue("15日締め 翌月末日払い（振込）");
    await name.fill("月2回締め（特約）");
    await dialog.getByRole("combobox", { name: "支払方法" }).click();
    await page.getByRole("option", { name: "手形" }).click();
    await expect(name).toHaveValue("月2回締め（特約）");
    await dialog.getByRole("button", { name: "条件から入れる" }).click();
    await expect(name).toHaveValue("15日締め 翌月末日払い（手形）");
    await dialog.getByRole("button", { name: "登録する" }).click();
    const panel = page.getByRole("dialog", { name: /15日締め 翌月末日払い（手形）/ });
    await expect(panel.getByText("支払条件コード PT07")).toBeVisible();
    // 15日締め・翌月末日払い：今日が15日までなら今月15日締め、過ぎていれば来月15日締め。支払期限はその翌月の末日
    const now = new Date();
    const closing = new Date(now.getFullYear(), now.getMonth() + (now.getDate() <= 15 ? 0 : 1), 15);
    const due = new Date(closing.getFullYear(), closing.getMonth() + 2, 0);
    const ymd = (d: Date) => `${d.getFullYear()}/${String(d.getMonth() + 1).padStart(2, "0")}/${String(d.getDate()).padStart(2, "0")}`;
    await expect(panel.getByText(`${ymd(closing)}締め → 支払期限 ${ymd(due)}`, { exact: false })).toBeVisible();
  });
});
