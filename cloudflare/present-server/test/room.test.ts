import { evictDurableObject, reset } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { afterEach, expect, it } from "vite-plus/test";
import type { ClientMessage, ServerMessage } from "../src/protocol.ts";

const ORIGIN = "https://admin-present-flow.vercel.app";
const PASSWORD = "test-password";

afterEach(async () => {
	await reset();
});

function connect(origin: string | null) {
	const headers = new Headers({ Upgrade: "websocket" });
	if (origin) {
		headers.set("Origin", origin);
	}
	return exports.default.fetch("https://example.com/websocket", { headers });
}

class Client {
	readonly received: Array<ServerMessage> = [];
	readonly #ws: WebSocket;

	private constructor(ws: WebSocket) {
		this.#ws = ws;
		ws.addEventListener("message", (event) => {
			this.received.push(JSON.parse(String(event.data)));
		});
		ws.accept();
	}

	static async open() {
		const { webSocket } = await connect(ORIGIN);
		if (!webSocket) {
			throw new Error("WebSocketに接続できません");
		}
		return new Client(webSocket);
	}

	static async student() {
		const client = await Client.open();
		const clientId = crypto.randomUUID();
		await client.request({ type: "student.join", clientId });
		return { client, clientId };
	}

	static async admin() {
		const client = await Client.open();
		await client.request({ type: "admin.login", password: PASSWORD });
		return client;
	}

	/** 送信し、応答が届くまで待つ。 */
	async request(message: ClientMessage) {
		this.received.length = 0;
		this.#ws.send(JSON.stringify(message));
		await expect.poll(() => this.received.length).toBeGreaterThan(0);
		await settle();
		return [...this.received];
	}

	last<T extends ServerMessage["type"]>(type: T) {
		return this.received.findLast(
			(message): message is Extract<ServerMessage, { type: T }> => message.type === type,
		);
	}
}

const settle = () => scheduler.wait(30);

const select = (seat: number, studentId: string) => ({
	type: "student.selectSeat" as const,
	seat,
	studentId,
	name: "山田 太郎",
	title: "発表タイトル",
	consent: true,
});

it("許可したサイト以外からの接続を拒否する", async () => {
	expect((await connect(ORIGIN)).status).toBe(101);
	expect((await connect("https://example.com")).status).toBe(403);
	expect((await connect("http://localhost:3000")).status).toBe(403);
	expect((await connect(null)).status).toBe(403);
});

it("席を選ぶと全員に座席と学籍番号だけが届く", async () => {
	const { client: a } = await Client.student();
	const { client: b } = await Client.student();
	b.received.length = 0;

	await a.request(select(10, "25im0001"));

	expect(a.last("me")).toMatchObject({
		seat: 10,
		profile: { studentId: "25IM0001", consent: true },
	});
	expect(b.received).toEqual([
		{
			type: "room",
			mode: "seating",
			seats: [{ seat: 10, studentId: "25IM0001" }],
		},
	]);
});

it("同じ席と同じ学籍番号の二重登録を拒否する", async () => {
	const { client: a } = await Client.student();
	const { client: b } = await Client.student();
	await a.request(select(10, "25IM0001"));

	await b.request(select(10, "25IM0002"));
	expect(b.last("error")?.code).toBe("seat-taken");
	await b.request(select(11, "25im0001"));
	expect(b.last("error")?.code).toBe("student-id-in-use");
	await a.request(select(12, "25IM0001"));
	expect(a.last("error")?.code).toBe("already-seated");
});

it("入力の形式と文字数を確認する", async () => {
	const { client } = await Client.student();
	const valid = select(0, "25IM0001");
	for (const bad of [
		{ ...valid, studentId: "12345" },
		{ ...valid, name: "  " },
		{ ...valid, title: "あ".repeat(61) },
		{ ...valid, seat: 63 },
	]) {
		await client.request(bad);
		expect(client.last("error")?.code).toBe("bad-request");
	}
	await client.request({ ...valid, title: "あ".repeat(60) });
	expect(client.last("me")?.seat).toBe(0);
});

it("席を選び直しても入力内容が残る", async () => {
	const { client } = await Client.student();
	await client.request(select(10, "25IM0001"));
	await client.request({ type: "student.releaseSeat" });
	expect(client.last("me")).toMatchObject({
		seat: null,
		profile: { studentId: "25IM0001", name: "山田 太郎" },
	});
	expect(client.last("room")?.seats).toEqual([]);
});

it("Workerが再起動しても席と接続が復元される", async () => {
	const { client, clientId } = await Client.student();
	await client.request(select(10, "25IM0001"));
	await evictDurableObject(exports.WebSocketRoom.getByName("main"));

	const reloaded = await Client.open();
	await reloaded.request({ type: "student.join", clientId });
	expect(reloaded.last("me")?.seat).toBe(10);

	await client.request({ type: "student.releaseSeat" });
	expect(client.last("me")?.seat).toBeNull();
});

it("教員の操作にはログインが必要", async () => {
	const { client } = await Client.student();
	for (const message of [
		{ type: "admin.setMode", mode: "schedule" },
		{ type: "admin.setStartCorner", corner: "front-left" },
		{ type: "admin.releaseSeat", seat: 0 },
		{ type: "admin.resume", token: "wrong" },
	] satisfies Array<ClientMessage>) {
		await client.request(message);
		expect(client.last("error")?.code).toBe("login-required");
	}
	await client.request({ type: "admin.login", password: "wrong" });
	expect(client.last("error")?.code).toBe("login-failed");
});

it("再読み込み後はトークンで教員に戻れる", async () => {
	const admin = await Client.admin();
	const token = admin.last("admin.session")?.token ?? "";
	const reloaded = await Client.open();
	await reloaded.request({ type: "admin.resume", token });
	expect(reloaded.last("admin.settings")).toEqual({
		type: "admin.settings",
		startCorner: null,
	});
});

it("スタート位置を決めるまでモードを切り替えられない", async () => {
	const admin = await Client.admin();
	const { client: student } = await Client.student();

	await admin.request({ type: "admin.setMode", mode: "schedule" });
	expect(admin.last("error")?.code).toBe("start-corner-required");

	await admin.request({ type: "admin.setStartCorner", corner: "front-right" });
	await admin.request({ type: "admin.setMode", mode: "schedule" });
	expect(student.last("room")?.mode).toBe("schedule");

	await student.request(select(0, "25IM0001"));
	expect(student.last("error")?.code).toBe("seating-closed");
});

it("教員が学生の席を解除できる", async () => {
	const { client: student } = await Client.student();
	await student.request(select(10, "25IM0001"));
	const admin = await Client.admin();
	await admin.request({ type: "admin.releaseSeat", seat: 10 });
	expect(student.last("me")?.seat).toBeNull();
	expect(admin.last("room")?.seats).toEqual([]);
	// すでに空いている席でも応答が返る
	await admin.request({ type: "admin.releaseSeat", seat: 10 });
	expect(admin.last("room")?.seats).toEqual([]);
});
