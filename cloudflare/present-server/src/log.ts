import type { ViewingSegment } from "./protocol.ts";

export type Action =
	| "register"
	| "release"
	| "mode-seating"
	| "mode-schedule"
	| "next"
	| "pass"
	| "back"
	| "like"
	| "unlike"
	| "open-app";

export type EventRow = {
	at: number;
	/** 操作した人の clientId。教員は TEACHER */
	actor: string;
	action: Action;
	/** 対象になった発表者の clientId */
	target: string | null;
	/** 操作のあとの発表者（next / pass / back / mode-schedule）、またはいいねの種類 */
	detail: string | null;
};

export type ViewingRow = {
	client_id: string;
	kind: ViewingSegment["kind"];
	presenter: string | null;
	started_at: number;
	ended_at: number;
};

const MAX_BACKLOG_MS = 12 * 60 * 60 * 1000;

/** 研究用の記録。時刻はすべて Worker の時計にそろえる。 */
export class LogStore {
	readonly #sql: SqlStorage;

	constructor(sql: SqlStorage) {
		this.#sql = sql;
		sql.exec(`
			CREATE TABLE IF NOT EXISTS events (
				seq INTEGER PRIMARY KEY AUTOINCREMENT,
				at INTEGER NOT NULL,
				actor TEXT NOT NULL,
				action TEXT NOT NULL,
				target TEXT,
				detail TEXT
			);
			CREATE TABLE IF NOT EXISTS viewing (
				client_id TEXT NOT NULL,
				id TEXT NOT NULL,
				kind TEXT NOT NULL,
				presenter TEXT,
				started_at INTEGER NOT NULL,
				ended_at INTEGER NOT NULL,
				PRIMARY KEY (client_id, id)
			);
			CREATE TABLE IF NOT EXISTS research_codes (
				student_id TEXT PRIMARY KEY,
				code TEXT NOT NULL UNIQUE
			);
		`);
	}

	add(
		actor: string,
		action: Action,
		target: string | null = null,
		detail: string | null = null,
	): void {
		this.#sql.exec(
			"INSERT INTO events (at, actor, action, target, detail) VALUES (?, ?, ?, ?, ?)",
			Date.now(),
			actor,
			action,
			target,
			detail,
		);
	}

	/**
	 * 画面を見ていた区間を保存する。続いている区間は、届くたびに終わりを延ばす。
	 * 端末の時計はずれていることがあるため、送信時刻との差で補正する。
	 */
	saveViewing(
		clientId: string,
		sentAt: number,
		segment: ViewingSegment,
		presenter: string | null,
	): void {
		const now = Date.now();
		const toServerTime = (time: number) =>
			Math.round(Math.min(now, Math.max(now - MAX_BACKLOG_MS, time + now - sentAt)));
		const startedAt = toServerTime(segment.startedAt);
		this.#sql.exec(
			`INSERT INTO viewing (client_id, id, kind, presenter, started_at, ended_at)
			VALUES (?, ?, ?, ?, ?, ?)
			ON CONFLICT (client_id, id) DO UPDATE SET
				ended_at = MAX(ended_at, excluded.ended_at)`,
			clientId,
			segment.id,
			segment.kind,
			presenter,
			startedAt,
			Math.max(startedAt, toServerTime(segment.endedAt)),
		);
	}

	/** 同意を取り消した学生の閲覧記録を消す。 */
	deleteViewing(clientId: string): void {
		this.#sql.exec("DELETE FROM viewing WHERE client_id = ?", clientId);
	}

	events(): Array<EventRow> {
		return this.#sql
			.exec<EventRow>("SELECT at, actor, action, target, detail FROM events ORDER BY seq")
			.toArray();
	}

	viewing(): Array<ViewingRow> {
		return this.#sql
			.exec<ViewingRow>(
				"SELECT client_id, kind, presenter, started_at, ended_at FROM viewing ORDER BY started_at",
			)
			.toArray();
	}

	/** 学籍番号の代わりに使う記号。何度ダウンロードしても同じになる。 */
	researchCode(studentId: string): string {
		this.#sql.exec(
			"INSERT OR IGNORE INTO research_codes (student_id, code) VALUES (?, ?)",
			studentId,
			`P-${crypto.randomUUID().slice(0, 8)}`,
		);
		return this.#sql
			.exec<{ code: string }>("SELECT code FROM research_codes WHERE student_id = ?", studentId)
			.one().code;
	}

	clear(): void {
		this.#sql.exec("DELETE FROM events; DELETE FROM viewing; DELETE FROM research_codes;");
	}
}
