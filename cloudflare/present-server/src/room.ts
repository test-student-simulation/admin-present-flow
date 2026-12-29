import { DurableObject } from "cloudflare:workers";
import { parseClientMessage } from "./messages.ts";
import { PING, PONG } from "./protocol.ts";
import type { ClientMessage, ErrorCode, ServerMessage } from "./protocol.ts";
import { RoomStore } from "./store.ts";

const MAX_LOGIN_FAILURES = 5;

/** 接続ごとの情報。Durable Object が休止しても WebSocket に残る。 */
type Session =
	| { role: "guest"; loginFailures: number }
	| { role: "student"; clientId: string }
	| { role: "admin" };

type AdminMessage = Extract<
	ClientMessage,
	{ type: "admin.setStartCorner" | "admin.setMode" | "admin.releaseSeat" }
>;

export class WebSocketRoom extends DurableObject<Env> {
	readonly #store: RoomStore;

	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
		this.#store = new RoomStore(ctx.storage.sql);
		ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair(PING, PONG));
	}

	async fetch(_request: Request): Promise<Response> {
		const { 0: client, 1: server } = new WebSocketPair();
		this.ctx.acceptWebSocket(server);
		setSession(server, { role: "guest", loginFailures: 0 });
		return new Response(null, { status: 101, webSocket: client });
	}

	async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
		const parsed = parseClientMessage(raw);
		if (!parsed.ok) {
			sendError(ws, "bad-request", parsed.reason);
			return;
		}

		const { message } = parsed;
		switch (message.type) {
			case "student.join":
				setSession(ws, { role: "student", clientId: message.clientId });
				send(ws, this.#roomMessage());
				this.#sendMe(ws, message.clientId);
				return;
			case "student.selectSeat":
				this.#selectSeat(ws, message);
				return;
			case "student.releaseSeat":
				this.#releaseOwnSeat(ws);
				return;
			case "admin.login":
				await this.#login(ws, message.password);
				return;
			case "admin.resume":
				if (this.#store.isAdminSession(message.token)) {
					this.#startAdmin(ws, message.token);
				} else {
					sendError(ws, "login-required", "もう一度ログインしてください。");
				}
				return;
			default:
				this.#handleAdmin(ws, message);
		}
	}

	#selectSeat(ws: WebSocket, message: Extract<ClientMessage, { type: "student.selectSeat" }>) {
		const session = getSession(ws);
		if (session.role !== "student") {
			sendError(ws, "bad-request", "ページを再読み込みしてください。");
			return;
		}
		if (this.#store.mode !== "seating") {
			sendError(ws, "seating-closed", "席の選択は締め切られました。");
			return;
		}
		const current = this.#store.student(session.clientId);
		if (current !== null && current.seat !== null) {
			sendError(ws, "already-seated", "すでに席を選択済みです。「席を選び直す」を押してください。");
			return;
		}
		if (this.#store.clientIdAt(message.seat)) {
			sendError(ws, "seat-taken", "この席はほかの人が選択しました。別の席を選んでください。");
			return;
		}
		if (this.#store.isStudentIdSeated(message.studentId)) {
			sendError(
				ws,
				"student-id-in-use",
				"この学籍番号はすでに席を登録しています。番号に間違いがなければ、先生に席の解除を依頼してください。",
			);
			return;
		}

		const { seat, studentId, name, title, consent } = message;
		this.#store.saveStudent(session.clientId, seat, {
			studentId,
			name,
			title,
			consent,
		});
		this.#sendMeToAll(session.clientId);
		this.#broadcastRoom();
	}

	#releaseOwnSeat(ws: WebSocket) {
		const session = getSession(ws);
		if (session.role !== "student") {
			sendError(ws, "bad-request", "ページを再読み込みしてください。");
			return;
		}
		if (this.#store.mode !== "seating") {
			sendError(ws, "seating-closed", "席の選択は締め切られました。");
			return;
		}
		this.#release(session.clientId);
	}

	#release(clientId: string) {
		this.#store.releaseSeat(clientId);
		this.#sendMeToAll(clientId);
		this.#broadcastRoom();
	}

	async #login(ws: WebSocket, password: string) {
		const session = getSession(ws);
		if (await isSamePassword(password, this.env.ADMIN_PASSWORD)) {
			this.#startAdmin(ws, this.#store.createAdminSession());
			return;
		}

		const loginFailures = (session.role === "guest" ? session.loginFailures : 0) + 1;
		setSession(ws, { role: "guest", loginFailures });
		sendError(ws, "login-failed", "パスワードが違います。");
		if (loginFailures >= MAX_LOGIN_FAILURES) {
			ws.close(1008, "too many login failures");
		}
	}

	#startAdmin(ws: WebSocket, token: string) {
		setSession(ws, { role: "admin" });
		send(ws, { type: "admin.session", token });
		send(ws, this.#settingsMessage());
		send(ws, this.#roomMessage());
	}

	#handleAdmin(ws: WebSocket, message: AdminMessage) {
		if (getSession(ws).role !== "admin") {
			sendError(ws, "login-required", "もう一度ログインしてください。");
			return;
		}

		switch (message.type) {
			case "admin.setStartCorner":
				if (this.#store.mode !== "seating") {
					sendError(ws, "seating-closed", "スタート位置は席選択モードで変更してください。");
					return;
				}
				this.#store.startCorner = message.corner;
				this.#sendToAdmins(this.#settingsMessage());
				return;

			case "admin.setMode":
				if (message.mode === "schedule" && !this.#store.startCorner) {
					sendError(
						ws,
						"start-corner-required",
						"発表のスタート位置を決めてから、モードを切り替えてください。",
					);
					return;
				}
				this.#store.mode = message.mode;
				this.#broadcastRoom();
				return;

			case "admin.releaseSeat": {
				const clientId = this.#store.clientIdAt(message.seat);
				if (clientId) {
					this.#release(clientId);
				} else {
					// 直前に空席になっていた。最新の座席を返して画面をそろえる。
					send(ws, this.#roomMessage());
				}
			}
		}
	}

	#roomMessage(): ServerMessage {
		return {
			type: "room",
			mode: this.#store.mode,
			seats: this.#store.takenSeats(),
		};
	}

	#settingsMessage(): ServerMessage {
		return { type: "admin.settings", startCorner: this.#store.startCorner };
	}

	#sendMe(ws: WebSocket, clientId: string) {
		const student = this.#store.student(clientId);
		send(ws, {
			type: "me",
			seat: student?.seat ?? null,
			profile: student?.profile ?? null,
		});
	}

	/** 同じ端末で複数のタブを開いている場合も、すべてのタブに知らせる。 */
	#sendMeToAll(clientId: string) {
		for (const ws of this.ctx.getWebSockets()) {
			const session = getSession(ws);
			if (session.role === "student" && session.clientId === clientId) {
				this.#sendMe(ws, clientId);
			}
		}
	}

	#sendToAdmins(message: ServerMessage) {
		for (const ws of this.ctx.getWebSockets()) {
			if (getSession(ws).role === "admin") {
				send(ws, message);
			}
		}
	}

	/** 参加手続きを済ませた学生と教員に、最新の座席とモードを配信する。 */
	#broadcastRoom() {
		const message = this.#roomMessage();
		for (const ws of this.ctx.getWebSockets()) {
			if (getSession(ws).role !== "guest") {
				send(ws, message);
			}
		}
	}
}

function getSession(ws: WebSocket): Session {
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- setSession で保存した値だけが入る
	const session = ws.deserializeAttachment() as Session | null;
	return session ?? { role: "guest", loginFailures: 0 };
}

function setSession(ws: WebSocket, session: Session) {
	ws.serializeAttachment(session);
}

function send(ws: WebSocket, message: ServerMessage) {
	try {
		ws.send(JSON.stringify(message));
	} catch {
		// 切断直後の接続には送れない。ほかの人への配信を止めないように無視する。
	}
}

function sendError(ws: WebSocket, code: ErrorCode, message: string) {
	send(ws, { type: "error", code, message });
}

/** 一致した文字数が応答時間から推測されないように、ハッシュ同士を比べる。 */
async function isSamePassword(input: string, expected: string) {
	if (!expected) {
		return false;
	}
	const encoder = new TextEncoder();
	const [a, b] = await Promise.all([
		crypto.subtle.digest("SHA-256", encoder.encode(input)),
		crypto.subtle.digest("SHA-256", encoder.encode(expected)),
	]);
	return crypto.subtle.timingSafeEqual(a, b);
}
