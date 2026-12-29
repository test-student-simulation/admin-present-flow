import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vite-plus";

export default defineConfig({
	plugins: [
		cloudflareTest({
			config: true,
			// テスト専用の値。手元の .dev.vars より優先される。
			miniflare: { bindings: { ADMIN_PASSWORD: "test-password" } },
		}),
	],
});
