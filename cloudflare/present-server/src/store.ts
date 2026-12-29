import { CORNERS } from "./protocol.ts";
import type { Corner, Mode, Profile, Seat, TakenSeat } from "./protocol.ts";

const ADMIN_SESSION_MS = 12 * 60 * 60 * 1000;

type StudentRow = {
	student_id: string;
	name: string;
	title: string;
	consent: number;
	seat: number | null;
};

/** Durable Object の SQLite の読み書きをまとめたもの。 */
export class RoomStore {
	readonly #sql: SqlStorage;

	constructor(sql: SqlStorage) {
		this.#sql = sql;
		// seat は UNIQUE なので、同じ席に2人が登録されることはない。
		sql.exec(`
			CREATE TABLE IF NOT EXISTS settings (
				key TEXT PRIMARY KEY,
				value TEXT NOT NULL
			);
			CREATE TABLE IF NOT EXISTS students (
				client_id TEXT PRIMARY KEY,
				student_id TEXT NOT NULL,
				name TEXT NOT NULL,
				title TEXT NOT NULL,
				consent INTEGER NOT NULL,
				seat INTEGER UNIQUE,
				updated_at INTEGER NOT NULL
			);
			CREATE TABLE IF NOT EXISTS admin_sessions (
				token TEXT PRIMARY KEY,
				expires_at INTEGER NOT NULL
			);
		`);
	}

	get mode(): Mode {
		return this.#getSetting("mode") === "schedule" ? "schedule" : "seating";
	}

	set mode(mode: Mode) {
		this.#setSetting("mode", mode);
	}

	get startCorner(): Corner | null {
		const value = this.#getSetting("start_corner");
		return CORNERS.find((corner) => corner === value) ?? null;
	}

	set startCorner(corner: Corner) {
		this.#setSetting("start_corner", corner);
	}

	takenSeats(): Array<TakenSeat> {
		return this.#sql
			.exec<{ seat: number; student_id: string }>(
				"SELECT seat, student_id FROM students WHERE seat IS NOT NULL ORDER BY seat",
			)
			.toArray()
			.map((row) => ({ seat: row.seat, studentId: row.student_id }));
	}

	student(clientId: string): { seat: Seat | null; profile: Profile } | null {
		const [row] = this.#sql
			.exec<StudentRow>(
				"SELECT student_id, name, title, consent, seat FROM students WHERE client_id = ?",
				clientId,
			)
			.toArray();
		if (!row) {
			return null;
		}
		return {
			seat: row.seat,
			profile: {
				studentId: row.student_id,
				name: row.name,
				title: row.title,
				consent: row.consent === 1,
			},
		};
	}

	clientIdAt(seat: Seat): string | null {
		const [row] = this.#sql
			.exec<{ client_id: string }>("SELECT client_id FROM students WHERE seat = ?", seat)
			.toArray();
		return row?.client_id ?? null;
	}

	isStudentIdSeated(studentId: string): boolean {
		return (
			this.#sql
				.exec("SELECT 1 FROM students WHERE student_id = ? AND seat IS NOT NULL", studentId)
				.toArray().length > 0
		);
	}

	saveStudent(clientId: string, seat: Seat, profile: Profile): void {
		this.#sql.exec(
			`INSERT INTO students (client_id, student_id, name, title, consent, seat, updated_at)
			VALUES (?, ?, ?, ?, ?, ?, ?)
			ON CONFLICT (client_id) DO UPDATE SET
				student_id = excluded.student_id,
				name = excluded.name,
				title = excluded.title,
				consent = excluded.consent,
				seat = excluded.seat,
				updated_at = excluded.updated_at`,
			clientId,
			profile.studentId,
			profile.name,
			profile.title,
			profile.consent ? 1 : 0,
			seat,
			Date.now(),
		);
	}

	/** 席だけを空ける。入力内容は、選び直すときのために残す。 */
	releaseSeat(clientId: string): void {
		this.#sql.exec(
			"UPDATE students SET seat = NULL, updated_at = ? WHERE client_id = ?",
			Date.now(),
			clientId,
		);
	}

	createAdminSession(): string {
		const token = crypto.randomUUID();
		this.#sql.exec("DELETE FROM admin_sessions WHERE expires_at <= ?", Date.now());
		this.#sql.exec(
			"INSERT INTO admin_sessions (token, expires_at) VALUES (?, ?)",
			token,
			Date.now() + ADMIN_SESSION_MS,
		);
		return token;
	}

	isAdminSession(token: string): boolean {
		return (
			this.#sql
				.exec("SELECT 1 FROM admin_sessions WHERE token = ? AND expires_at > ?", token, Date.now())
				.toArray().length > 0
		);
	}

	#getSetting(key: string): string | null {
		const [row] = this.#sql
			.exec<{ value: string }>("SELECT value FROM settings WHERE key = ?", key)
			.toArray();
		return row?.value ?? null;
	}

	#setSetting(key: string, value: string): void {
		this.#sql.exec(
			"INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value",
			key,
			value,
		);
	}
}
