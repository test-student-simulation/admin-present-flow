# Cloudflare Worker環境構築

`admin-present-flow` のリアルタイム通信サーバーをCloudflare WorkersとDurable Objectsで構築する手順・設定の記録です。

## 1. ディレクトリ構成

Next.jsアプリケーションとCloudflare Workerを同じGitリポジトリで管理します。Workerは独立したプロジェクトとして扱います。

```text
admin-present-flow/
├── app/                              # Next.js
└── cloudflare/
    └── present-server/
        ├── src/
        ├── test/
        ├── cloudflare.config.ts
        ├── package.json
        ├── package-lock.json
        ├── tsconfig.json
        ├── vite.config.ts
        └── vitest.config.ts
```

## 2. プロジェクトの作成

Cloudflareの新しいCLIを使って作成しました。

```bash
cd cloudflare
cf init
```

作成したプロジェクト名は `present-server` です。

当初 `npm create cloudflare@latest` を試しましたが、実行環境ではCreate Cloudflareの廃止メッセージが表示されたため、`cf init` を使用しました。

## 3. package.json

主なスクリプトと依存関係は次のとおりです。

```json
{
  "name": "present-server",
  "private": true,
  "type": "module",
  "scripts": {
    "dev": "cf dev",
    "build": "cf build",
    "deploy": "cf deploy",
    "check": "cf workers types && vp check",
    "format": "vp fmt",
    "test": "vp test",
    "typecheck": "cf workers types && vp check --no-fmt --no-lint"
  },
  "devDependencies": {
    "@cloudflare/oxlint-config": "0.3.0",
    "@cloudflare/vite-plugin": "^2.0.0",
    "@cloudflare/vitest-plugin": "^1.8.3",
    "cf": "^1.4.0",
    "typescript": "^7.0.2",
    "vite": "npm:@voidzero-dev/vite-plus-core@8.4.2000",
    "vite-plus": "1.10.0",
    "vitest": "5.1.2"
  },
  "overrides": {
    "vite": "npm:@voidzero-dev/vite-plus-core@8.4.2000",
    "vitest": "5.1.2"
  },
  "engines": {
    "node": "^22.19.0 || ^24.11.0 || >=26.0.0"
  }
}
```

## 4. Cloudflare設定

設定は `cloudflare.config.ts` にあります。

- Worker名は `present-server`。
- `worker.exports` で `WebSocketRoom` Durable Objectを公開します。ストレージはSQLiteです。
- `worker.env` の値は次のとおりです。

| 名前 | 内容 |
|---|---|
| `WORLD` | HTTP応答で使う文字列 |
| `ALLOWED_ORIGIN` | WebSocket接続を許可するサイト。`cf dev` では `http://localhost:3000`、デプロイ時は本番のVercelのURL |
| `ADMIN_PASSWORD` | 教員画面のパスワード（シークレット） |

## 5. WorkerとDurable Objectの実装

| ファイル | 役割 |
|---|---|
| `src/index.ts` | 入口。`/websocket` への接続を確認し、`main` ルームへ渡す |
| `src/room.ts` | `WebSocketRoom` Durable Object。操作の処理と配信 |
| `src/store.ts` | SQLiteの読み書き |
| `src/messages.ts` | 届いたメッセージの検証 |
| `src/protocol.ts` | メッセージの形式、教室の大きさ、発表順の計算。Next.jsからも読み込む |

届いたメッセージをそのまま全員に転送する、当初のブロードキャストは廃止しました。

## 6. TypeScript設定

`tsconfig.json` の現在の設定です。

```json
{
  "compilerOptions": {
    "target": "es2024",
    "lib": ["es2024"],
    "module": "preserve",
    "moduleResolution": "bundler",
    "types": ["@cloudflare/vitest-plugin/types"],
    "strict": true,
    "noEmit": true,
    "allowImportingTsExtensions": true,
    "isolatedModules": true,
    "verbatimModuleSyntax": true,
    "skipLibCheck": true
  },
  "include": ["src", "test", "cloudflare.config.ts", ".cloudflare/types"]
}
```

## 7. 認証・ビルド・デプロイ

Workerプロジェクトのディレクトリで実行します。

```bash
cd cloudflare/present-server
```

Cloudflareにログインします。

```bash
cf auth login
```

ログイン状態を確認します。

```bash
cf auth whoami
```

教員画面のパスワードを登録します（初回と変更時だけ）。未登録だとデプロイできません。推測されにくい長めの値にしてください。

```bash
npx cf workers secrets update ADMIN_PASSWORD --type secret_text
```

ビルドします。

```bash
npm run build
```

ビルド成功後、デプロイします。

```bash
npm run deploy
```

初回デプロイ時にはCloudflareへの認証が必要です。デプロイが成功するとWorkerのURLが表示されます。

## 8. 動作確認

```bash
npm test         # 自動テスト
npm run check    # 型と書き方の検査
```

デプロイ後は、WorkerのURLで `Hello World!` が返ることと、Vercelの学生画面に座席表が表示されることを確認します。接続元を制限しているため、ほかのサイトの開発者ツールからはWebSocketに接続できません。
