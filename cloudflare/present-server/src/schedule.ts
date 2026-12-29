import { seatOrder } from "./protocol.ts";
import type { Corner, Presenter, Seat } from "./protocol.ts";

/** moved は、パスで最後に回された人なら 1。席の順番とは関係なく並ぶ。 */
type Row = {
	id: string;
	client_id: string;
	position: number;
	done: number;
	passed: number;
	moved: number;
	seat: number | null;
};

type HistoryRow = {
	seq: number;
	kind: "next" | "pass";
	presentation_id: string;
	position: number;
	passed: number;
	moved: number;
};

/**
 * 発表の順番と進み具合。
 *
 * position の小さい順に並び、終わっていない先頭の人が現在の発表者になる。
 * 間に人を入れられるように、position には小数も使う。
 */
export class ScheduleStore {
	readonly #sql: SqlStorage;

	constructor(sql: SqlStorage) {
		this.#sql = sql;
		sql.exec(`
			CREATE TABLE IF NOT EXISTS presentations (
				id TEXT PRIMARY KEY,
				client_id TEXT NOT NULL UNIQUE,
				position REAL NOT NULL,
				done INTEGER NOT NULL DEFAULT 0,
				passed INTEGER NOT NULL DEFAULT 0,
				moved INTEGER NOT NULL DEFAULT 0
			);
			CREATE TABLE IF NOT EXISTS schedule_history (
				seq INTEGER PRIMARY KEY AUTOINCREMENT,
				kind TEXT NOT NULL,
				presentation_id TEXT NOT NULL,
				position REAL NOT NULL,
				passed INTEGER NOT NULL,
				moved INTEGER NOT NULL
			);
		`);
	}

	/** 「次」か「パス」が一度でも押されているか。 */
	get started(): boolean {
		return this.#lastHistory() !== null;
	}

	/** clientId は本人の証明になるので、ブラウザには送らないこと。 */
	presenters(): Array<Presenter & { studentId: string; clientId: string }> {
		const rows = this.#sql
			.exec<{
				id: string;
				client_id: string;
				done: number;
				passed: number;
				student_id: string;
				name: string;
				title: string;
				app_url: string;
			}>(
				`SELECT p.id, p.client_id, p.done, p.passed, s.student_id, s.name, s.title, s.app_url
				FROM presentations p JOIN students s ON s.client_id = p.client_id
				ORDER BY p.position`,
			)
			.toArray();
		const current = rows.find((row) => row.done === 0);
		return rows.map((row) => ({
			id: row.id,
			clientId: row.client_id,
			studentId: row.student_id,
			name: row.name,
			title: row.title,
			appUrl: row.app_url,
			status: row.done === 1 ? "done" : row === current ? "current" : "waiting",
			passed: row.passed === 1,
		}));
	}

	/** 現在の発表者の clientId */
	get currentClientId(): string | null {
		return this.#rows().find((row) => row.done === 0)?.client_id ?? null;
	}

	/** 発表中か終了済みなら、いいねを受け付ける。 */
	find(id: string): { clientId: string; hasStarted: boolean } | null {
		const rows = this.#rows();
		const row = rows.find((item) => item.id === id);
		if (!row) {
			return null;
		}
		const isCurrent = rows.find((item) => item.done === 0) === row;
		return { clientId: row.client_id, hasStarted: row.done === 1 || isCurrent };
	}

	clear(): void {
		this.#sql.exec("DELETE FROM presentations; DELETE FROM schedule_history;");
	}

	presentationId(clientId: string): string | null {
		const [row] = this.#sql
			.exec<{ id: string }>("SELECT id FROM presentations WHERE client_id = ?", clientId)
			.toArray();
		return row?.id ?? null;
	}

	/**
	 * スケジュールモードに入るときに、着席している人から発表順を作る。
	 * 発表の途中で席選択モードに戻っていた場合は、進み具合と順番を保つ。
	 */
	prepare(start: Corner): void {
		if (this.started) {
			this.#sql.exec(
				`DELETE FROM presentations WHERE done = 0 AND client_id NOT IN
				(SELECT client_id FROM students WHERE seat IS NOT NULL)`,
			);
		} else {
			this.#sql.exec("DELETE FROM presentations");
		}

		const rank = seatRanks(start);
		const added = this.#sql
			.exec<{ client_id: string; seat: number }>(
				`SELECT client_id, seat FROM students WHERE seat IS NOT NULL
				AND client_id NOT IN (SELECT client_id FROM presentations)`,
			)
			.toArray()
			.toSorted((a, b) => rankOf(rank, a.seat) - rankOf(rank, b.seat));
		for (const { client_id: clientId, seat } of added) {
			this.add(clientId, seat, start);
		}
	}

	/** 席の順番がまだ来ていなければその位置に、過ぎていればパスしたものとして入れる。 */
	add(clientId: string, seat: Seat, start: Corner): void {
		const rows = this.#rows();
		const rank = seatRanks(start);
		const mine = rankOf(rank, seat);
		const last = rows.at(-1)?.position ?? 0;
		const current = rows.find((row) => row.done === 0);

		const isPast =
			rows.length > 0 && (!current || current.moved === 1 || mine < rankOf(rank, current.seat));
		if (isPast) {
			this.#insert(clientId, last + 1, { passed: true });
			return;
		}

		const nextIndex = rows.findIndex(
			(row) => row.done === 0 && (row.moved === 1 || rankOf(rank, row.seat) > mine),
		);
		if (nextIndex === -1) {
			this.#insert(clientId, last + 1);
			return;
		}
		const after = rows[nextIndex].position;
		// 現在の発表者より後ろに入るので、手前には必ず誰かがいる。
		const before = rows[nextIndex - 1].position;
		this.#insert(clientId, (before + after) / 2);
	}

	/** 現在の発表者を終了にして、次の人へ進む。 */
	next(id: string): void {
		const current = this.#current(id);
		if (!current) {
			return;
		}
		this.#record("next", current);
		this.#sql.exec("UPDATE presentations SET done = 1 WHERE id = ?", current.id);
	}

	/** 現在の発表者を最後に回す。ほかに待っている人がいなければ false。 */
	pass(id: string): boolean {
		const current = this.#current(id);
		if (!current) {
			return true;
		}
		const rows = this.#rows();
		if (rows.filter((row) => row.done === 0).length < 2) {
			return false;
		}
		this.#record("pass", current);
		this.#sql.exec(
			"UPDATE presentations SET position = ?, passed = 1, moved = 1 WHERE id = ?",
			(rows.at(-1)?.position ?? 0) + 1,
			current.id,
		);
		return true;
	}

	/** 直前の「次」か「パス」を取り消す。 */
	back(id: string | null): void {
		const history = this.#lastHistory();
		const current = this.#rows().find((row) => row.done === 0);
		if (!history || (current?.id ?? null) !== id) {
			return;
		}
		this.#sql.exec(
			"UPDATE presentations SET done = 0, position = ?, passed = ?, moved = ? WHERE id = ?",
			history.position,
			history.passed,
			history.moved,
			history.presentation_id,
		);
		this.#sql.exec("DELETE FROM schedule_history WHERE seq = ?", history.seq);
	}

	#rows(): Array<Row> {
		return this.#sql
			.exec<Row>(
				`SELECT p.id, p.client_id, p.position, p.done, p.passed, p.moved, s.seat
				FROM presentations p JOIN students s ON s.client_id = p.client_id
				ORDER BY p.position`,
			)
			.toArray();
	}

	/** 教員が見ていた発表者と違えば、二重に押された操作とみなして何もしない。 */
	#current(id: string): Row | null {
		const current = this.#rows().find((row) => row.done === 0);
		return current?.id === id ? current : null;
	}

	#insert(clientId: string, position: number, { passed = false } = {}): void {
		this.#sql.exec(
			"INSERT INTO presentations (id, client_id, position, passed, moved) VALUES (?, ?, ?, ?, ?)",
			crypto.randomUUID(),
			clientId,
			position,
			passed ? 1 : 0,
			passed ? 1 : 0,
		);
	}

	#lastHistory(): HistoryRow | null {
		const [row] = this.#sql
			.exec<HistoryRow>("SELECT * FROM schedule_history ORDER BY seq DESC LIMIT 1")
			.toArray();
		return row ?? null;
	}

	#record(kind: HistoryRow["kind"], row: Row): void {
		this.#sql.exec(
			`INSERT INTO schedule_history (kind, presentation_id, position, passed, moved)
			VALUES (?, ?, ?, ?, ?)`,
			kind,
			row.id,
			row.position,
			row.passed,
			row.moved,
		);
	}
}

const seatRanks = (start: Corner) => new Map(seatOrder(start).map((seat, index) => [seat, index]));

const rankOf = (ranks: Map<Seat, number>, seat: Seat | null) =>
	seat === null ? -1 : (ranks.get(seat) ?? -1);
