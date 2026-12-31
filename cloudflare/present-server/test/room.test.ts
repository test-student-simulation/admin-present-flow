import { evictDurableObject, reset, runInDurableObject } from "cloudflare:test";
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

	post(message: ClientMessage) {
		this.#ws.send(JSON.stringify(message));
	}

	/** 送信し、応答が届くまで待つ。 */
	async request(message: ClientMessage) {
		this.received.length = 0;
		this.post(message);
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
	appUrl: "",
	consent: true,
});

it("許可したサイト以外からの接続を拒否する", async () => {
	expect((await connect(ORIGIN)).status).toBe(101);
	expect((await connect("https://example.com")).status).toBe(403);
	expect((await connect("http://localhost:3000")).status).toBe(101);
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
		{ ...valid, title: "あ".repeat(41) },
		{ ...valid, seat: 63 },
		{ ...valid, appUrl: "javascript:alert(1)" },
	]) {
		await client.request(bad);
		expect(client.last("error")?.code).toBe("bad-request");
	}
	await client.request({ ...valid, title: "あ".repeat(40) });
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

it("アプリのURLは本人にだけ届く", async () => {
	const { client: a } = await Client.student();
	const { client: b } = await Client.student();
	await a.request({ ...select(10, "25IM0001"), appUrl: "app.example.com" });
	expect(a.last("me")?.profile?.appUrl).toBe("https://app.example.com/");
	expect(JSON.stringify(b.received)).not.toContain("example.com");
});

it("URL欄がなかった頃のデータも引き継ぐ", async () => {
	const { client, clientId } = await Client.student();
	await client.request(select(10, "25IM0001"));
	const stub = exports.WebSocketRoom.getByName("main");
	await runInDurableObject(stub, (_, state) => {
		state.storage.sql.exec("ALTER TABLE students DROP COLUMN app_url");
	});
	await evictDurableObject(stub);

	const reloaded = await Client.open();
	await reloaded.request({ type: "student.join", clientId });
	expect(reloaded.last("me")).toMatchObject({
		seat: 10,
		profile: { studentId: "25IM0001", appUrl: "" },
	});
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
		started: false,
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

/** 席順に n 人を着席させ、右前スタートで発表スケジュールモードにする。 */
async function startSchedule(seats: Array<number>) {
	const students = [];
	for (const [index, seat] of seats.entries()) {
		const { client } = await Client.student();
		await client.request({ ...select(seat, `25IM000${index + 1}`), name: `${index + 1}` });
		students.push(client);
	}
	const admin = await Client.admin();
	await admin.request({ type: "admin.setStartCorner", corner: "front-right" });
	await admin.request({ type: "admin.setMode", mode: "schedule" });
	return { students, admin };
}

const MARKS = { done: "済", current: "→", waiting: "" };

/** 「済1 →2 3」のような文字列で、発表順と状態を表す。 */
const summary = (client: Client) =>
	client
		.last("schedule")
		?.presenters.map((item) => `${MARKS[item.status]}${item.name}${item.passed ? "P" : ""}`)
		.join(" ");

const currentId = (client: Client) =>
	client.last("schedule")?.presenters.find((item) => item.status === "current")?.id ?? null;

async function press(admin: Client, action: "next" | "pass" | "back") {
	const id = currentId(admin);
	if (action === "back") {
		await admin.request({ type: "admin.back", currentId: id });
	} else {
		await admin.request({ type: `admin.${action}`, currentId: id ?? "" });
	}
}

it("席順に発表が進み、パスした人は最後に回る", async () => {
	// 右前から 8 → 7 → 6 → 15 の順
	const { students, admin } = await startSchedule([8, 15, 7]);
	expect(summary(admin)).toBe("→1 3 2");

	await press(admin, "next");
	expect(summary(admin)).toBe("済1 →3 2");
	await press(admin, "pass");
	expect(summary(admin)).toBe("済1 →2 3P");
	expect(summary(students[0])).toBe("済1 →2 3P");
	await press(admin, "next");
	await press(admin, "pass");
	expect(admin.last("error")?.code).toBe("nobody-waiting");
});

it("最後まで進み、「戻る」で次とパスを順に取り消せる", async () => {
	const { admin } = await startSchedule([8, 7]);
	await press(admin, "pass");
	await press(admin, "next");
	await press(admin, "next");
	expect(summary(admin)).toBe("済2 済1P");

	await press(admin, "back");
	expect(summary(admin)).toBe("済2 →1P");
	await press(admin, "back");
	await press(admin, "back");
	expect(summary(admin)).toBe("→1 2");
	expect(admin.last("admin.settings")?.started).toBe(false);
});

it("同じ画面から二重に押しても1人しか進まない", async () => {
	const { admin } = await startSchedule([8, 7, 6]);
	const id = currentId(admin) ?? "";
	await admin.request({ type: "admin.next", currentId: id });
	await admin.request({ type: "admin.next", currentId: id });
	expect(summary(admin)).toBe("済1 →2 3");
});

async function joinLate(seat: number, number: number) {
	const { client } = await Client.student();
	await client.request({ ...select(seat, `25IM010${number}`), name: `遅${number}` });
	return client;
}

it("遅刻者は、順番が前なら間に、過ぎていればパス扱いになる", async () => {
	const { admin } = await startSchedule([8, 7, 15]);
	await press(admin, "next");
	await press(admin, "pass");
	expect(summary(admin)).toBe("済1 →3 2P");

	// 16 は現在の 15 の次、6 はすでに過ぎた席
	const late = await joinLate(16, 1);
	await joinLate(6, 2);
	expect(summary(admin)).toBe("済1 →3 遅1 2P 遅2P");
	expect(late.last("schedule")?.presenters[2].id).toBe(late.last("me")?.presenterId);
});

it("発表中の人より前の席に遅刻者が来ても、発表中の人は変わらない", async () => {
	const { admin } = await startSchedule([7, 6]);
	const { client } = await Client.student();
	await client.request({ ...select(8, "25IM0101"), name: "遅" });
	expect(summary(admin)).toBe("→1 2 遅P");
});

it("学生には、ほかの人の学籍番号を発表一覧で送らない", async () => {
	const { students, admin } = await startSchedule([8, 7]);
	expect(admin.last("schedule")?.presenters[0].studentId).toBe("25IM0001");
	expect(JSON.stringify(students[0].last("schedule"))).not.toContain("25IM");
});

it("席選択モードに戻っても、発表の進み具合を保つ", async () => {
	const { admin } = await startSchedule([8, 7, 6]);
	await press(admin, "next");
	await admin.request({ type: "admin.setMode", mode: "seating" });
	await admin.request({ type: "admin.setStartCorner", corner: "front-left" });
	expect(admin.last("error")?.code).toBe("schedule-started");
	await admin.request({ type: "admin.releaseSeat", seat: 7 });
	const { client } = await Client.student();
	await client.request({ ...select(15, "25IM0101"), name: "追加" });
	await admin.request({ type: "admin.setMode", mode: "schedule" });
	expect(summary(admin)).toBe("済1 →3 追加");
});

it("発表中は席を解除できない", async () => {
	const { students, admin } = await startSchedule([8]);
	await students[0].request({ type: "student.releaseSeat" });
	expect(students[0].last("error")?.code).toBe("seating-closed");
	await admin.request({ type: "admin.releaseSeat", seat: 8 });
	expect(admin.last("error")?.code).toBe("seating-closed");
});

const presenterIdAt = (client: Client, index: number) =>
	client.last("schedule")?.presenters[index].id ?? "";

const like = (presenterId: string, on = true) =>
	({ type: "like", presenterId, kind: "like", on }) as const;

it("いいねは1人1回で、件数は発表者本人と教員にだけ届く", async () => {
	const { students, admin } = await startSchedule([8, 7, 6]);
	const [presenter, a, b] = students;
	const id = presenterIdAt(a, 0);
	await a.request(like(id));
	await a.request(like(id));
	expect(a.last("reactions")?.mine).toEqual([{ presenterId: id, kind: "like" }]);
	expect(a.last("reactions")?.received?.likes).toEqual([]);

	b.received.length = 0;
	await admin.request(like(id));
	expect(presenter.last("reactions")?.received?.likes).toEqual([{ kind: "like", count: 2 }]);
	expect(admin.last("admin.received")).toMatchObject({
		presenterId: id,
		received: { likes: [{ kind: "like", count: 2 }] },
	});
	expect(a.last("admin.received")).toBeUndefined();
	expect(b.received).toEqual([]);

	await a.request(like(id, false));
	expect(presenter.last("reactions")?.received?.likes).toEqual([{ kind: "like", count: 1 }]);
});

it("自分と、発表前の人にはいいねを押せない", async () => {
	const { students, admin } = await startSchedule([8, 7]);
	await students[0].request(like(presenterIdAt(admin, 0)));
	expect(students[0].last("error")?.code).toBe("like-not-allowed");
	await students[0].request(like(presenterIdAt(admin, 1)));
	expect(students[0].last("error")?.code).toBe("like-not-allowed");

	// 終了した人には押せる
	await press(admin, "next");
	await students[1].request(like(presenterIdAt(admin, 0)));
	expect(students[1].last("reactions")?.mine).toHaveLength(1);
});

it("アプリを開いた人数と回数が本人に届き、自分で開いた分は数えない", async () => {
	const { students, admin } = await startSchedule([8, 7]);
	const [presenter, viewer] = students;
	const id = presenterIdAt(admin, 0);
	viewer.post({ type: "openApp", presenterId: id });
	viewer.post({ type: "openApp", presenterId: id });
	admin.post({ type: "openApp", presenterId: id });
	presenter.post({ type: "openApp", presenterId: id });
	await expect
		.poll(() => presenter.last("reactions")?.received)
		.toMatchObject({ appOpenPeople: 2, appOpenTimes: 3 });

	// 後から開いた教員画面にも、それまでの数が出る。学生の一覧には含めない
	const reopened = await Client.admin();
	expect(reopened.last("schedule")?.presenters[0].received).toEqual({
		likes: [],
		appOpenPeople: 2,
		appOpenTimes: 3,
	});
	await press(admin, "next");
	expect(viewer.last("schedule")?.presenters[0]).not.toHaveProperty("received");
	for (const client of [reopened, viewer]) {
		expect(JSON.stringify(client.last("schedule"))).not.toContain("clientId");
	}
});

const viewing = (presenterId: string | null = null): ClientMessage => {
	const sentAt = Date.now() + 3_600_000; // 端末の時計が1時間進んでいる場合
	return {
		type: "student.viewing",
		sentAt,
		segments: [
			{
				id: crypto.randomUUID(),
				kind: presenterId ? "presenter-app" : "viewing",
				presenterId,
				startedAt: sentAt - 10_000,
				endedAt: sentAt,
			},
		],
	};
};

const fileOf = (client: Client, name: string) =>
	client.last("export")?.files.find((file) => file.name === name)?.text ?? "";

it("実名版と研究用の記録を分けて書き出す", async () => {
	const { students, admin } = await startSchedule([8, 7]);
	const { client: refused } = await Client.student();
	await refused.request({ ...select(6, "25IM0999"), name: "拒否", consent: false });
	await students[0].request(viewing());
	await students[1].request(viewing(presenterIdAt(admin, 0)));
	await refused.request(viewing());
	await refused.request(like(presenterIdAt(admin, 0)));
	await admin.request({ type: "admin.export" });

	const named = fileOf(admin, "named/viewing.csv");
	expect(named).toContain("25IM0001");
	expect(named).toContain(",10,発表者のアプリを開いた,25IM0001");
	expect(named).not.toContain("25IM0999");
	expect(fileOf(admin, "named/students.csv")).toContain("25IM0999");
	expect(fileOf(admin, "named/events.csv")).toContain("25IM0999,いいね,25IM0001,,like");

	const research = (admin.last("export")?.files ?? [])
		.filter((file) => file.name.startsWith("research/"))
		.map((file) => file.text)
		.join("");
	expect(research).toMatch(/P-[0-9a-f]{8}/);
	expect(research).not.toMatch(/25IM|発表タイトル|拒否/);
	expect(fileOf(admin, "research/events.csv")).not.toContain("いいね,");
});

it("リセットすると、教員のログイン以外がすべて消える", async () => {
	const { students, admin } = await startSchedule([8, 7]);
	await students[1].request(like(presenterIdAt(admin, 0)));
	await students[0].request(viewing());
	await students[0].request({ type: "admin.reset" });
	expect(students[0].last("error")?.code).toBe("login-required");

	await admin.request({ type: "admin.reset" });
	expect(admin.last("room")).toEqual({ type: "room", mode: "seating", seats: [] });
	expect(admin.last("admin.settings")).toMatchObject({ startCorner: null, started: false });
	expect(students[0].last("me")).toMatchObject({ seat: null, profile: null, presenterId: null });

	// リセット後に届いた記録は保存しない
	await students[0].request(viewing());
	await admin.request({ type: "admin.export" });
	for (const file of admin.last("export")?.files ?? []) {
		if (file.name.endsWith(".csv")) {
			expect(file.text.trim().split("\r\n")).toHaveLength(1);
		}
	}
});
