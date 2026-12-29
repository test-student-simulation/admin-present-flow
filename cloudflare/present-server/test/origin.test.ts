import { expect, it } from "vite-plus/test";
import { isAllowedOrigin, LOCAL_DEVELOPMENT } from "../src/origin.ts";

const PRODUCTION = "https://admin-present-flow.vercel.app";

it("本番では、決められたサイトだけを許可する", () => {
	const worker = new URL("https://present-server.example.workers.dev/websocket");
	expect(isAllowedOrigin(PRODUCTION, worker, PRODUCTION)).toBe(true);
	for (const origin of [null, "http://localhost:3000", "http://192.168.1.5:3000"]) {
		expect(isAllowedOrigin(origin, worker, PRODUCTION)).toBe(false);
	}
});

it("手元では、Workerと同じパソコンのNext.jsだけを許可する", () => {
	const local = new URL("http://localhost:5173/websocket");
	const lan = new URL("http://192.168.1.5:5173/websocket");
	expect(isAllowedOrigin("http://localhost:3000", local, LOCAL_DEVELOPMENT)).toBe(true);
	expect(isAllowedOrigin("http://192.168.1.5:3000", lan, LOCAL_DEVELOPMENT)).toBe(true);
	for (const origin of [null, "https://example.com", "http://192.168.1.6:3000"]) {
		expect(isAllowedOrigin(origin, lan, LOCAL_DEVELOPMENT)).toBe(false);
	}
});
