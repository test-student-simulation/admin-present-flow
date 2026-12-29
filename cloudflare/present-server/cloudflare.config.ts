import { bindings, defineConfig, exports } from "cf/config";
import * as entrypoint from "./src/index.ts" with { type: "cf-worker" };

const PRODUCTION_ORIGIN = "https://admin-present-flow.vercel.app";
// src/origin.ts と同じ値。ここで src のファイルを import すると `cf dev` が起動しない。
const LOCAL_DEVELOPMENT = "local-development";

export default defineConfig(({ mode }) => ({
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
			// `cf dev` で動かすときだけ、手元の Next.js からの接続を受け付ける。
			ALLOWED_ORIGIN: bindings.text(mode === "development" ? LOCAL_DEVELOPMENT : PRODUCTION_ORIGIN),
			// 教員画面のパスワード。値はここに書かず、シークレットとして登録する。
			ADMIN_PASSWORD: bindings.secret(),
		},
	},
}));
