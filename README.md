# 統合生産管理システム（株式会社東和精密工業）

金属部品の受注生産を行う製造業向けの、見積から入金・勤怠までを一つにまとめた生産管理システムです。
データはブラウザ（localStorage）に保存するため、サーバーやデータベースを用意しなくても、すべての画面と業務処理を動かせます。

設計の詳細（画面一覧・データモデル・業務ルール・計算ルール）は [docs/DESIGN.md](docs/DESIGN.md) にあります。

## 主な機能

| 区分 | 画面 |
|---|---|
| ダッシュボード | 今月の売上・受注・生産・在庫・請求の要点、業務通知 |
| 営業管理 | 見積（見積書）、受注（引当） |
| 生産管理 | 生産指示（製造指示書・材料出庫）、工程進捗、生産スケジュール |
| 購買管理 | 発注（注文書）、入荷（分納）、発注残、仕入先 |
| 在庫管理 | 材料在庫・製品在庫、入庫・出庫・調整・移動、棚卸、入出庫履歴 |
| 工数管理 | 作業実績の入力（開始・終了）、作業実績一覧、工数集計 |
| 販売・売上管理 | 出荷（納品書）、売上、売上分析 |
| 請求・入金管理 | 請求の締め（請求書）、入金と消込 |
| 勤怠管理 | 出退勤の打刻、日別勤怠、月別集計 |
| レポート | 売上、生産実績、工数分析、在庫評価、売掛金残高 |
| マスタ管理 | 顧客・仕入先・社員・部門・製品・材料・工程・単位・保管場所・支払条件 |

- 一覧はすべて検索・絞り込み・並べ替え・ページ送り・CSV 出力ができます（CSV は Excel で開ける UTF-8）。
- 帳票（見積書・注文書・製造指示書・納品書・請求書）は、印刷のほか、文字を検索・コピーできる PDF を直接保存できます。
- ログインはありません。画面右上で操作する社員を切り替え、変更履歴と担当者の初期値に使います。

## 技術構成

Next.js 16（App Router）、React 19、TypeScript、Tailwind CSS 4、shadcn/ui、Lucide、Recharts、React Hook Form、Zod、date-fns、Zustand、@react-pdf/renderer。
テストは Vitest（業務処理・集計）と Playwright（画面操作）です。

## 動かし方

Node.js 22 以降が必要です。

```bash
npm install
npm run dev
```

ブラウザで http://localhost:3000 を開くと、ダッシュボードが表示されます。初回は初期データ（約1年分の取引）を作ってブラウザに保存します。

## スクリプト

| コマンド | 内容 |
|---|---|
| `npm run dev` | 開発サーバー |
| `npm run build` / `npm run start` | 本番ビルドと、その起動 |
| `npm run typecheck` | 型チェック |
| `npm run lint` | ESLint |
| `npm run test` | 単体テスト・業務フローテスト（Vitest） |
| `npm run test:e2e` | 画面の E2E テスト（Playwright。端末に導入済みの Google Chrome を使う。先に `npm run build`） |
| `npm run check` | 型チェック・ESLint・単体テスト・本番ビルドをまとめて実行 |
| `npm run fonts:pdf -- <フォントのパス>` | PDF 用の日本語フォントを作り直す（下記） |

## データの保存

- 業務データは、使っているブラウザの localStorage に圧縮して保存します。再読み込みしても残りますが、別のブラウザ・別の端末とは共有されません。
- ブラウザの保存容量の上限に達して保存できなかったときは、画面でお知らせします。

## 帳票の PDF と日本語フォント

PDF には Noto Sans JP（SIL Open Font License 1.1）を埋め込みます。ライセンス文は [public/fonts/OFL.txt](public/fonts/OFL.txt) です。
同梱のフォントは、JIS 第1・第2水準の漢字・かな・記号と、ソースコードで使っている文字に絞ったもので（標準・太字 各約2.6MB）、PDF を作るときだけ読み込みます。

画面に新しい文字（第2水準にない漢字など）を加えたときは、Noto Sans JP の可変フォント（`NotoSansJP[wght].ttf`、[Google Fonts](https://fonts.google.com/noto/specimen/Noto+Sans+JP) などから入手）を指定してフォントを作り直してください。

```bash
npm run fonts:pdf -- ~/Downloads/NotoSansJP[wght].ttf
```

## Vercel へのデプロイ

環境変数は必要ありません。

1. このフォルダを GitHub のリポジトリに登録します。
2. [Vercel](https://vercel.com/new) で「Add New… → Project」を選び、そのリポジトリをインポートします。
3. Framework Preset が「Next.js」、Build Command が `npm run build`、Output Directory が既定のままであることを確かめます。
4. 「Deploy」を押します。
5. 発行された URL を開き、ダッシュボードが表示されること、画面を移動・再読み込みしてもデータが残ることを確かめます。

社内向けのシステムのため、検索エンジンには載らないよう設定しています（`X-Robots-Tag: noindex`、robots.txt）。

## フォルダ構成

```
src/
  app/            画面（(app) は業務画面、(print) は帳票）
  components/     画面の部品（業務ごと・共通・UI）
  services/       業務処理（登録・変更・取消と業務ルール）
  selectors/      一覧・集計・レポートの計算
  lib/            計算・日付・書式・CSV・帳票の内容・入力チェック
  data/           初期データ（マスタと、取引を時系列で作るシミュレーション）
  stores/         データの保持と保存（Zustand・localStorage）
  types/          型定義
tests/
  unit/  flow/    Vitest
  e2e/            Playwright
scripts/          PDF 用フォントの作成
docs/DESIGN.md    設計書
```
