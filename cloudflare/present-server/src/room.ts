import { DurableObject } from "cloudflare:workers";
import { parseClientMessage } from "./messages.ts";
import { PING, PONG } from "./protocol.ts";
import type { ClientMessage, ErrorCode, Mode, ServerMessage } from "./protocol.ts";
import { LogStore } from "./log.ts";
import type { Action } from "./log.ts";
import { NO_REACTIONS, ReactionStore, TEACHER } from "./reactions.ts";
import { buildReport } from "./report.ts";
import { ScheduleStore } from "./schedule.ts";
import { RoomStore } from "./store.ts";

const MAX_LOGIN_FAILURES = 5;

/** 接続ごとの情報。Durable Object が休止しても WebSocket に残る。 */
type Session =
	| { role: "guest"; loginFailures: number }
	| { role: "student"; clientId: string }
	| { role: "admin" };

type AdminMessage = Exclude<
	Extract<ClientMessage, { type: `admin.${string}` }>,
	{ type: "admin.login" | "admin.resume" }
>;

export class WebSocketRoom extends DurableObject<Env> {
	readonly #store: RoomStore;
	readonly #schedule: ScheduleStore;
	readonly #reactions: ReactionStore;
	readonly #log: LogStore;

	constructor(ctx: DurableObjectState, env: Env) {
		super(ctx, env);
		this.#store = new RoomStore(ctx.storage.sql);
		this.#schedule = new ScheduleStore(ctx.storage.sql);
		this.#reactions = new ReactionStore(ctx.storage.sql);
		this.#log = new LogStore(ctx.storage.sql);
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
				this.#sendSchedule(ws);
				return;
			case "student.selectSeat":
				this.#selectSeat(ws, message);
				return;
			case "student.releaseSeat":
				this.#releaseOwnSeat(ws);
				return;
			case "student.viewing":
				this.#saveViewing(ws, message);
				return;
			case "like":
				this.#setLike(ws, message);
				return;
			case "openApp":
				this.#openApp(ws, message.presenterId);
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

		const { seat, studentId, name, title, appUrl, consent } = message;
		this.#store.saveStudent(session.clientId, seat, {
			studentId,
			name,
			title,
			appUrl,
			consent,
		});
		this.#log.add(session.clientId, "register");
		if (!consent) {
			this.#log.deleteViewing(session.clientId);
		}
		const { startCorner } = this.#store;
		const isLate = this.#store.mode === "schedule" && startCorner !== null;
		if (isLate && !this.#schedule.presentationId(session.clientId)) {
			this.#schedule.add(session.clientId, seat, startCorner);
		}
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
		this.#release(session.clientId, session.clientId);
	}

	/** 同意した学生の閲覧記録だけを保存する。同意がなくても、端末に溜まらないように応答は返す。 */
	#saveViewing(ws: WebSocket, message: Extract<ClientMessage, { type: "student.viewing" }>) {
		const session = getSession(ws);
		if (session.role !== "student") {
			return;
		}
		const { sentAt, segments } = message;
		if (this.#store.student(session.clientId)?.profile.consent) {
			for (const segment of segments) {
				const presenter = segment.presenterId && this.#schedule.find(segment.presenterId);
				this.#log.saveViewing(
					session.clientId,
					sentAt,
					segment,
					presenter ? presenter.clientId : null,
				);
			}
		}
		send(ws, { type: "viewing.saved", ids: segments.map((segment) => segment.id) });
	}

	#setLike(ws: WebSocket, message: Extract<ClientMessage, { type: "like" }>) {
		const voter = getPerson(ws);
		const presenter = this.#schedule.find(message.presenterId);
		const isAllowed =
			voter !== null &&
			this.#store.mode === "schedule" &&
			presenter?.hasStarted === true &&
			presenter.clientId !== voter;
		if (!isAllowed) {
			sendError(ws, "like-not-allowed", "この発表には、いいねを押せません。");
			return;
		}
		const { kind, on } = message;
		if (this.#reactions.setLike(presenter.clientId, voter, kind, on)) {
			this.#log.add(voter, on ? "like" : "unlike", presenter.clientId, kind);
		}
		this.#sendReactions({ id: message.presenterId, clientId: presenter.clientId }, voter);
	}

	/** 自分のアプリを開いたときは、数に含めない。 */
	#openApp(ws: WebSocket, presenterId: string) {
		const viewer = getPerson(ws);
		const presenter = this.#schedule.find(presenterId);
		if (viewer === null || !presenter || presenter.clientId === viewer) {
			return;
		}
		this.#reactions.addAppOpen(presenter.clientId, viewer);
		this.#log.add(viewer, "open-app", presenter.clientId);
		this.#sendReactions({ id: presenterId, clientId: presenter.clientId });
	}

	#release(clientId: string, actor: string) {
		this.#log.add(actor, "release", clientId);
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
		this.#sendSchedule(ws);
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
				if (this.#schedule.started) {
					sendError(
						ws,
						"schedule-started",
						"発表が進んでいるため、スタート位置は変更できません。変更するときは、発表スケジュールで最初の発表者まで戻してください。",
					);
					return;
				}
				this.#store.startCorner = message.corner;
				this.#sendToAdmins(this.#settingsMessage());
				return;

			case "admin.setMode":
				this.#setMode(ws, message.mode);
				return;

			case "admin.next":
				this.#moveSchedule("next", () => this.#schedule.next(message.currentId));
				return;

			case "admin.pass":
				this.#moveSchedule("pass", () => {
					if (!this.#schedule.pass(message.currentId)) {
						sendError(ws, "nobody-waiting", "ほかに待っている人がいないため、パスできません。");
					}
				});
				return;

			case "admin.back":
				this.#moveSchedule("back", () => this.#schedule.back(message.currentId));
				return;

			case "admin.export":
				send(ws, { type: "export", files: this.#buildReport() });
				return;

			case "admin.reset":
				this.#reset();
				return;

			case "admin.releaseSeat": {
				if (this.#store.mode !== "seating") {
					sendError(ws, "seating-closed", "席の解除は席選択モードで行ってください。");
					return;
				}
				const clientId = this.#store.clientIdAt(message.seat);
				if (clientId) {
					this.#release(clientId, TEACHER);
				} else {
					// 直前に空席になっていた。最新の座席を返して画面をそろえる。
					send(ws, this.#roomMessage());
				}
			}
		}
	}

	#moveSchedule(action: Action, move: () => void) {
		const before = this.#schedule.currentClientId;
		move();
		const after = this.#schedule.currentClientId;
		if (before !== after) {
			this.#log.add(TEACHER, action, before, after);
		}
		this.#broadcastProgress();
	}

	#buildReport() {
		const presenters = this.#schedule.presenters();
		const students = this.#store.students().map(({ clientId, seat, profile }) => {
			const id = this.#schedule.presentationId(clientId);
			const index = presenters.findIndex((presenter) => presenter.id === id);
			const presenter = index === -1 ? null : presenters[index];
			return {
				clientId,
				seat,
				profile,
				code: this.#log.researchCode(profile.studentId),
				order: presenter && index + 1,
				status: presenter && presenter.status,
				passed: presenter?.passed ?? false,
			};
		});
		return buildReport({
			students,
			events: this.#log.events(),
			viewing: this.#log.viewing(),
			likes: this.#reactions.allLikes(),
		});
	}

	/** 教員のログイン以外の、すべてのデータを消す。 */
	#reset() {
		this.#store.clear();
		this.#schedule.clear();
		this.#reactions.clear();
		this.#log.clear();
		this.#broadcastMe();
		this.#sendToAdmins(this.#settingsMessage());
		this.#broadcastRoom();
	}

	#setMode(ws: WebSocket, mode: Mode) {
		const isChanged = mode !== this.#store.mode;
		if (mode === "schedule" && this.#store.mode !== "schedule") {
			const { startCorner } = this.#store;
			if (!startCorner) {
				sendError(
					ws,
					"start-corner-required",
					"発表のスタート位置を決めてから、モードを切り替えてください。",
				);
				return;
			}
			this.#schedule.prepare(startCorner);
		}
		this.#store.mode = mode;

		if (isChanged) {
			const current = mode === "schedule" ? this.#schedule.currentClientId : null;
			this.#log.add(TEACHER, `mode-${mode}`, null, current);
		}

		// 発表者の行が作り直されるので、学生には自分の行も知らせる。
		this.#broadcastMe();
		this.#broadcastRoom();
	}

	#broadcastMe() {
		for (const ws of this.ctx.getWebSockets()) {
			const session = getSession(ws);
			if (session.role === "student") {
				this.#sendMe(ws, session.clientId);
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
		return {
			type: "admin.settings",
			startCorner: this.#store.startCorner,
			started: this.#schedule.started,
		};
	}

	#sendMe(ws: WebSocket, clientId: string) {
		const student = this.#store.student(clientId);
		send(ws, {
			type: "me",
			seat: student?.seat ?? null,
			profile: student?.profile ?? null,
			presenterId: this.#schedule.presentationId(clientId),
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

	/** 学籍番号と、もらった反応の数は教員にだけ送る。 */
	#sendSchedule(...sockets: Array<WebSocket>) {
		if (this.#store.mode !== "schedule") {
			return;
		}
		const presenters = this.#schedule.presenters();
		const received = this.#reactions.receivedByPresenter();
		const forAdmin: ServerMessage = {
			type: "schedule",
			presenters: presenters.map(({ clientId, ...presenter }) => ({
				...presenter,
				received: received.get(clientId) ?? NO_REACTIONS,
			})),
		};
		const forStudents: ServerMessage = {
			type: "schedule",
			presenters: presenters.map(({ clientId: _, studentId: __, ...presenter }) => presenter),
		};
		for (const ws of sockets) {
			const { role } = getSession(ws);
			if (role !== "guest") {
				send(ws, role === "admin" ? forAdmin : forStudents);
				this.#sendReactionsTo(ws);
			}
		}
	}

	/** 反応が変わったことを、押した人と発表者のすべてのタブ、そして教員に知らせる。 */
	#sendReactions(presenter: { id: string; clientId: string }, ...people: Array<string>) {
		this.#sendToAdmins({
			type: "admin.received",
			presenterId: presenter.id,
			received: this.#reactions.received(presenter.clientId),
		});
		for (const ws of this.ctx.getWebSockets()) {
			const person = getPerson(ws);
			if (person !== null && [presenter.clientId, ...people].includes(person)) {
				this.#sendReactionsTo(ws);
			}
		}
	}

	/** 自分が押したいいねと、自分がもらった反応の数を送る。 */
	#sendReactionsTo(ws: WebSocket) {
		const person = getPerson(ws);
		if (person === null) {
			return;
		}
		const isPresenter = this.#schedule.presentationId(person) !== null;
		send(ws, {
			type: "reactions",
			mine: this.#reactions.likesBy(person).flatMap(({ presenter, kind }) => {
				const presenterId = this.#schedule.presentationId(presenter);
				return presenterId ? [{ presenterId, kind }] : [];
			}),
			received: isPresenter ? this.#reactions.received(person) : null,
		});
	}

	#broadcastProgress() {
		this.#sendToAdmins(this.#settingsMessage());
		this.#sendSchedule(...this.ctx.getWebSockets());
	}

	/** 参加手続きを済ませた学生と教員に、最新の座席・モード・発表順を配信する。 */
	#broadcastRoom() {
		const message = this.#roomMessage();
		for (const ws of this.ctx.getWebSockets()) {
			if (getSession(ws).role !== "guest") {
				send(ws, message);
			}
		}
		this.#sendSchedule(...this.ctx.getWebSockets());
	}
}

function getSession(ws: WebSocket): Session {
	// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- setSession で保存した値だけが入る
	const session = ws.deserializeAttachment() as Session | null;
	return session ?? { role: "guest", loginFailures: 0 };
}

/** 学生なら clientId、教員なら TEACHER。参加前なら null。 */
function getPerson(ws: WebSocket): string | null {
	const session = getSession(ws);
	if (session.role === "student") {
		return session.clientId;
	}
	return session.role === "admin" ? TEACHER : null;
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
