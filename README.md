# admin-present-flow

大学の授業における発表進行を管理するWebアプリケーションです。

## 全体像

Next.jsで構築するフロントエンドと、Cloudflare Workers上で動作するリアルタイム通信サーバーで構成します。

```text
admin-present-flow/
├── app/                         # Next.jsアプリケーション
│   ├── page.tsx                 # 学生画面（/）
│   ├── admin/page.tsx           # 教員画面（/admin）
│   ├── components/              # 画面の部品
│   └── lib/                     # Workerとの接続
└── cloudflare/
    └── present-server/          # Cloudflare Workerプロジェクト
```

### 各部分の役割

- **Next.js (`app/`)**
  - 教員・学生が利用する画面を提供します。
  - 教員による発表進行の操作や、学生側への状態表示を担当します。
  - WorkerとはWebSocketで通信します。

- **Cloudflare Worker (`cloudflare/present-server/`)**
  - WebSocket接続を受け付けます。
  - Durable Objectへ接続を振り分けます。
  - 同じルームに接続しているクライアント間でメッセージを中継します。

- **Durable Objects**
  - ルーム単位の接続管理とメッセージ配信を担当します。
  - 現在は `main` という名前の単一ルームを使用しています。

### 通信の概要

```text
教員ブラウザ ─┐
              ├─ WebSocket ─> Cloudflare Worker
学生ブラウザ ─┘                    │
                                   ▼
                            Durable Object
                                   │
                         接続中の全クライアントへ配信
```

Workerは届いた操作を検証してSQLiteに保存し、最新の座席とモードを全員に配信します。氏名・発表タイトル・同意の有無は本人にだけ送ります。

メッセージの形式は `cloudflare/present-server/src/protocol.ts` で定義し、Next.jsとWorkerの両方から読み込みます。

## 手元で動かす

WorkerとNext.jsを、別々のターミナルで起動します。手元のデータは本番とは別に保存されます。

```bash
# 1つ目：Worker（http://localhost:5173）
cd cloudflare/present-server
cp .dev.vars.example .dev.vars   # 初回だけ。ADMIN_PASSWORD に好きな値を書く
npm run dev

# 2つ目：Next.js（http://localhost:3000）
npm run dev
```

- 学生画面：http://localhost:3000
- 教員画面：http://localhost:3000/admin

接続を許可しているのは、手元では `http://localhost:3000`、本番では `https://admin-present-flow.vercel.app` だけです。Vercelのプレビュー用URLからは接続できません。

## Cloudflare環境の構築

Cloudflare Workerのプロジェクト作成、設定、ローカル確認、デプロイ、WebSocketの動作確認については、次の説明を参照してください。

- [Cloudflare Worker環境構築](cloudflare/README.md)

## 仕様

### 席選択モード

- 教室は7列 × 机3台 × 椅子3脚の63席。画面の上が教卓。
- 学生は席を選び、学籍番号（`25IM0000` 形式。小文字も可）、氏名、発表タイトル（60文字以内）、使用履歴の利用への同意を入力する。
- 学生は端末に保存したIDで見分け、再読み込みしても自分の席に戻る。
- 教員は四隅からスタート位置を選ぶ。決めるまで発表スケジュールモードには切り替えられない。
- 発表順は、机の列を端から端まで進み、隣の列へ移って折り返す。空席は飛ばす。

### 発表スケジュールモード（未実装）

- 学生には氏名と発表タイトル、教員には学籍番号も表示する。教員が「前」「次」で現在の発表者を動かす。
- 遅刻者：このモードで開いた未登録の学生には、席と発表者情報を入力してもらう。その席の順番がまだ来ていなければ順番どおりの位置に入れ、過ぎていれば最後に回す。
- いいね：1つの発表に、種類ごとに1回だけ押せる。件数は発表者本人にだけ表示する。種類は増やせるようにする。

### 使用履歴とリセット（未実装）

- 同意した学生について、画面を「見ている」「見ていない」を記録し、定期的に送信する。別のアプリやページの表示、画面の消灯、自動ロックはすべて「見ていない」とする。
- 教員画面から記録をダウンロードできる。
- リセットは全データの削除。その前に、それまでの記録を自動でダウンロードする。

## 現在の状態

- [x] Workerの保存機能、教員ログイン、接続元の制限
- [x] 席選択モード（学生画面・教員画面）
- [ ] 発表スケジュールモード、遅刻者の登録
- [ ] いいね
- [ ] 使用履歴の記録、ダウンロード、リセット
