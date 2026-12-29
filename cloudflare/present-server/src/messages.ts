import {
	CORNERS,
	countCharacters,
	NAME_MAX_LENGTH,
	normalizeStudentId,
	SEAT_COUNT,
	TITLE_MAX_LENGTH,
} from "./protocol.ts";
import type { ClientMessage } from "./protocol.ts";

const MAX_MESSAGE_LENGTH = 4096;
const CLIENT_ID_PATTERN = /^[0-9a-f-]{36}$/;

type ParseResult = { ok: true; message: ClientMessage } | { ok: false; reason: string };

const invalid = (reason: string): ParseResult => ({ ok: false, reason });

const isSeat = (value: unknown): value is number =>
	Number.isInteger(value) && Number(value) >= 0 && Number(value) < SEAT_COUNT;

/** 検証前のデータ。どの項目も、あるかどうかも型も分からない。 */
interface UntrustedMessage {
	type?: unknown;
	clientId?: unknown;
	seat?: unknown;
	studentId?: unknown;
	name?: unknown;
	title?: unknown;
	consent?: unknown;
	password?: unknown;
	token?: unknown;
	corner?: unknown;
	mode?: unknown;
}

function isObject(value: unknown): value is UntrustedMessage {
	return typeof value === "object" && value !== null;
}

/** ブラウザから届いた文字列を検証する。通ったものだけを処理に渡す。 */
export function parseClientMessage(raw: string | ArrayBuffer): ParseResult {
	const malformed = invalid("メッセージの形式が正しくありません。");
	if (typeof raw !== "string" || raw.length > MAX_MESSAGE_LENGTH) {
		return malformed;
	}

	let data: unknown;
	try {
		data = JSON.parse(raw);
	} catch {
		return malformed;
	}
	if (!isObject(data)) {
		return malformed;
	}

	switch (data.type) {
		case "student.join":
			if (typeof data.clientId !== "string" || !CLIENT_ID_PATTERN.test(data.clientId)) {
				return malformed;
			}
			return {
				ok: true,
				message: { type: "student.join", clientId: data.clientId },
			};

		case "student.selectSeat":
			return parseSelectSeat(data);

		case "student.releaseSeat":
			return { ok: true, message: { type: "student.releaseSeat" } };

		case "admin.login":
			if (typeof data.password !== "string") {
				return malformed;
			}
			return {
				ok: true,
				message: { type: "admin.login", password: data.password },
			};

		case "admin.resume":
			if (typeof data.token !== "string") {
				return malformed;
			}
			return { ok: true, message: { type: "admin.resume", token: data.token } };

		case "admin.setStartCorner": {
			const corner = CORNERS.find((item) => item === data.corner);
			if (!corner) {
				return malformed;
			}
			return { ok: true, message: { type: "admin.setStartCorner", corner } };
		}

		case "admin.setMode":
			if (data.mode !== "seating" && data.mode !== "schedule") {
				return malformed;
			}
			return { ok: true, message: { type: "admin.setMode", mode: data.mode } };

		case "admin.releaseSeat":
			if (!isSeat(data.seat)) {
				return malformed;
			}
			return {
				ok: true,
				message: { type: "admin.releaseSeat", seat: data.seat },
			};

		default:
			return malformed;
	}
}

function parseSelectSeat(data: UntrustedMessage): ParseResult {
	const { seat, studentId, name, title, consent } = data;
	if (
		!isSeat(seat) ||
		typeof studentId !== "string" ||
		typeof name !== "string" ||
		typeof title !== "string" ||
		typeof consent !== "boolean"
	) {
		return invalid("メッセージの形式が正しくありません。");
	}

	const normalizedId = normalizeStudentId(studentId);
	if (!normalizedId) {
		return invalid("学籍番号は「25IM0000」の形式で入力してください。");
	}
	const trimmedName = name.trim();
	if (!trimmedName || countCharacters(trimmedName) > NAME_MAX_LENGTH) {
		return invalid(`氏名は1〜${NAME_MAX_LENGTH}文字で入力してください。`);
	}
	const trimmedTitle = title.trim();
	if (!trimmedTitle || countCharacters(trimmedTitle) > TITLE_MAX_LENGTH) {
		return invalid(`発表タイトルは1〜${TITLE_MAX_LENGTH}文字で入力してください。`);
	}

	return {
		ok: true,
		message: {
			type: "student.selectSeat",
			seat,
			studentId: normalizedId,
			name: trimmedName,
			title: trimmedTitle,
			consent,
		},
	};
}
