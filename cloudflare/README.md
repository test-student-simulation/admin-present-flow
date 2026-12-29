# Cloudflare Worker環境構築

`admin-present-flow` のリアルタイム通信サーバーをCloudflare WorkersとDurable Objectsで構築する手順・設定の記録です。

## 1. ディレクトリ構成

Next.jsアプリケーションとCloudflare Workerを同じGitリポジトリで管理します。Workerは独立したプロジェクトとして扱います。

```text
admin-present-flow/
├── src/                              # Next.js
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

`cloudflare.config.ts` の現在の設定です。

```typescript
import { bindings, defineConfig, exports } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

export default defineConfig({
  worker: {
    name: "present-server",
    compatibilityDate: "2026-12-17",
    entrypoint,
    exports: {
      WebSocketRoom: exports.durableObject({
        storage: "sqlite",
      }),
    },
    observability: {
      enabled: true,
      logs: { enabled: true },
      traces: { enabled: true, headSamplingRate: 0.05 },
      issues: { enabled: true },
    },
    env: {
      WORLD: bindings.text("World"),
    },
  },
});
```

- Worker名は `present-server`。
- `worker.exports` で `WebSocketRoom` Durable Objectを公開します。
- Durable ObjectのストレージにはSQLiteを指定しています。
- `worker.env` の `WORLD` はHTTP応答で使うテキストバインディングです。
- `worker.exports` と `worker.env` は用途が異なる設定です。

## 5. WorkerとDurable Objectの実装

`src/index.ts` の現時点の実装です。

```typescript
import { DurableObject } from "cloudflare:workers";

export default {
  async fetch(request, env, ctx): Promise<Response> {
    const url = new URL(request.url);

    if (url.pathname === "/websocket") {
      if (request.method !== "GET") {
        return new Response("Method Not Allowed", { status: 405 });
      }

      if (request.headers.get("Upgrade") !== "websocket") {
        return new Response("Expected Upgrade: websocket", {
          status: 426,
        });
      }

      const stub = ctx.exports.WebSocketRoom.getByName("main");
      return stub.fetch(request);
    }

    return new Response(`Hello ${env.WORLD}!`);
  },
} satisfies ExportedHandler<Env>;

export class WebSocketRoom extends DurableObject {
  async fetch(request: Request): Promise<Response> {
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);

    this.ctx.acceptWebSocket(server);

    return new Response(null, {
      status: 101,
      webSocket: client,
    });
  }

  async webSocketMessage(ws: WebSocket, message: string | ArrayBuffer) {
    for (const socket of this.ctx.getWebSockets()) {
      socket.send(message);
    }
  }
}
```

### 現在の動作

1. `/websocket` へのGETリクエストを受け付けます。
2. WebSocketへのUpgrade要求であることを確認します。
3. `ctx.exports.WebSocketRoom.getByName("main")` で `main` ルームのDurable Objectを取得します。
4. Durable ObjectがWebSocket接続を受け付けます。
5. `webSocketMessage` が受信メッセージを、同じDurable Objectに接続している全WebSocketへ送信します。

現在の配信方式はブロードキャストです。送信者自身も配信対象に含まれます。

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

デプロイしたWorkerのHTTPエンドポイントをブラウザで開き、`Hello World!` が返ることを確認しました。

WebSocketは、WorkerのURLのスキームを `wss` にし、末尾に `/websocket` を付けて接続します。

```javascript
const ws = new WebSocket(
  "wss://present-server.<account-subdomain>.workers.dev/websocket"
);

ws.onopen = () => console.log("connected");
ws.onmessage = (event) => console.log("received:", event.data);
ws.onerror = (event) => console.log("error:", event);
```

接続後、次のように送信します。

```javascript
ws.send("hello");
```

ブラウザを2つ開いてそれぞれ接続し、一方から送ったメッセージが両方のブラウザに届くことを確認しました。

## 9. 現時点で未実装の項目

以下は今回の最小構成には含めていません。

- 教員・学生の認証や役割分け
- メッセージのJSON形式・型定義
- ルームの分割や個別配信
- 切断時のアプリケーション側の処理
- 接続状態や発表状態の永続化
- Next.jsフロントエンドからの接続

必要になった段階で追加します。
