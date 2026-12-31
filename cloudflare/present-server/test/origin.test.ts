import { expect, it } from "vite-plus/test";
import { isAllowedOrigin, LOCAL_DEVELOPMENT } from "../src/origin.ts";

const PRODUCTION = "https://admin-present-flow.vercel.app";

const worker = new URL("https://present-server.example.workers.dev/websocket");

const LOCAL_NEXT = [
	"http://localhost:3000",
	"http://192.168.1.5:3000",
	"http://172.20.10.2:3000",
	"http://10.0.0.8:3000",
];

it("本番では、本番の画面だけを許可する", () => {
	expect(isAllowedOrigin(PRODUCTION, worker, PRODUCTION, false)).toBe(true);
	for (const origin of [null, "https://example.com", ...LOCAL_NEXT]) {
		expect(isAllowedOrigin(origin, worker, PRODUCTION, false)).toBe(false);
	}
});

it("手元のNext.jsを許可しても、ほかのサイトは拒否する", () => {
	for (const origin of [PRODUCTION, ...LOCAL_NEXT]) {
		expect(isAllowedOrigin(origin, worker, PRODUCTION, true)).toBe(true);
	}
	for (const origin of [
		null,
		"https://example.com",
		"http://localhost:8080",
		"http://localhost.example.com:3000",
		"http://192.168.1.5.example.com:3000",
		"http://172.32.0.1:3000",
		"http://8.8.8.8:3000",
	]) {
		expect(isAllowedOrigin(origin, worker, PRODUCTION, true)).toBe(false);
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
