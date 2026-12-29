import {
	CORNERS,
	countCharacters,
	LIKE_KINDS,
	MAX_VIEWING_SEGMENTS,
	normalizeAppUrl,
	NAME_MAX_LENGTH,
	normalizeStudentId,
	SEAT_COUNT,
	TITLE_MAX_LENGTH,
} from "./protocol.ts";
import type { ClientMessage, ViewingSegment } from "./protocol.ts";

const MAX_MESSAGE_LENGTH = 4096;
const CLIENT_ID_PATTERN = /^[0-9a-f-]{36}$/;

type ParseResult = { ok: true; message: ClientMessage } | { ok: false; reason: string };

const invalid = (reason: string): ParseResult => ({ ok: false, reason });

const isTime = (value: unknown): value is number =>
	typeof value === "number" && Number.isFinite(value);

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
	appUrl?: unknown;
	consent?: unknown;
	password?: unknown;
	token?: unknown;
	corner?: unknown;
	mode?: unknown;
	presenterId?: unknown;
	kind?: unknown;
	on?: unknown;
	sentAt?: unknown;
	segments?: unknown;
	id?: unknown;
	startedAt?: unknown;
	endedAt?: unknown;
	currentId?: unknown;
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

		case "student.viewing":
			return parseViewing(data) ?? malformed;

		case "like": {
			const kind = LIKE_KINDS.find((item) => item.id === data.kind)?.id;
			if (typeof data.presenterId !== "string" || typeof data.on !== "boolean" || !kind) {
				return malformed;
			}
			return {
				ok: true,
				message: { type: "like", presenterId: data.presenterId, kind, on: data.on },
			};
		}

		case "openApp":
			if (typeof data.presenterId !== "string") {
				return malformed;
			}
			return { ok: true, message: { type: "openApp", presenterId: data.presenterId } };

		case "admin.export":
		case "admin.reset":
			return { ok: true, message: { type: data.type } };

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

		case "admin.next":
		case "admin.pass":
			if (typeof data.currentId !== "string") {
				return malformed;
			}
			return { ok: true, message: { type: data.type, currentId: data.currentId } };

		case "admin.back":
			if (data.currentId !== null && typeof data.currentId !== "string") {
				return malformed;
			}
			return { ok: true, message: { type: "admin.back", currentId: data.currentId } };

		default:
			return malformed;
	}
}

function parseViewing(data: UntrustedMessage): ParseResult | null {
	const { sentAt, segments } = data;
	if (!isTime(sentAt) || !Array.isArray(segments) || segments.length > MAX_VIEWING_SEGMENTS) {
		return null;
	}
	const parsed = segments.map((item: unknown) => parseSegment(item));
	const valid = parsed.filter((item) => item !== null);
	return valid.length === parsed.length
		? { ok: true, message: { type: "student.viewing", sentAt, segments: valid } }
		: null;
}

function parseSegment(item: unknown): ViewingSegment | null {
	if (!isObject(item)) {
		return null;
	}
	const { id, kind, presenterId, startedAt, endedAt } = item;
	const isValid =
		typeof id === "string" &&
		CLIENT_ID_PATTERN.test(id) &&
		(kind === "viewing" || kind === "presenter-app") &&
		(presenterId === null || typeof presenterId === "string") &&
		isTime(startedAt) &&
		isTime(endedAt);
	return isValid ? { id, kind, presenterId, startedAt, endedAt } : null;
}

function parseSelectSeat(data: UntrustedMessage): ParseResult {
	const { seat, studentId, name, title, appUrl, consent } = data;
	if (
		!isSeat(seat) ||
		typeof studentId !== "string" ||
		typeof name !== "string" ||
		typeof title !== "string" ||
		typeof appUrl !== "string" ||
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
	const normalizedUrl = normalizeAppUrl(appUrl);
	if (normalizedUrl === null) {
		return invalid("アプリのURLを確認してください。");
	}

	return {
		ok: true,
		message: {
			type: "student.selectSeat",
			seat,
			studentId: normalizedId,
			name: trimmedName,
			title: trimmedTitle,
			appUrl: normalizedUrl,
			consent,
		},
	};
}
