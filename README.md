# admin-present-flow

大学の授業における発表進行を管理するWebアプリケーションです。

## 全体像

Next.jsで構築するフロントエンドと、Cloudflare Workers上で動作するリアルタイム通信サーバーで構成します。

```text
admin-present-flow/
├── src/                         # Next.jsアプリケーション
└── cloudflare/
    └── present-server/          # Cloudflare Workerプロジェクト
```

### 各部分の役割

- **Next.js (`src/`)**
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

現段階では、同じルームに接続している全クライアントへメッセージを一斉配信する最小構成です。教員・学生の区別、認証、メッセージ形式、個別配信などは今後必要に応じて追加します。

## Cloudflare環境の構築

Cloudflare Workerのプロジェクト作成、設定、ローカル確認、デプロイ、WebSocketの動作確認については、次の説明を参照してください。

- [Cloudflare Worker環境構築](cloudflare/README.md)

## 現在の状態

- [x] Cloudflare Workerをデプロイ
- [x] HTTPエンドポイントで応答を確認
- [x] WebSocket接続を確認
- [x] 2つのブラウザ間でメッセージを送受信
- [ ] Next.jsからWorkerへのWebSocket接続
- [ ] 発表進行に必要なメッセージ仕様・画面の実装
