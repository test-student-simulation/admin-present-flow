// Worker と Next.js の両方から読み込む、通信の取り決め。
// Next.js 側からも import されるため、このファイルでは何も import しないこと。

/** 教室は「7列 × 机3台 × 椅子3脚」。画面の上が教卓。 */
export const ROW_COUNT = 7;
export const DESKS_PER_ROW = 3;
export const SEATS_PER_DESK = 3;
export const SEATS_PER_ROW = DESKS_PER_ROW * SEATS_PER_DESK;
export const SEAT_COUNT = ROW_COUNT * SEATS_PER_ROW;

export const NAME_MAX_LENGTH = 40;
export const TITLE_MAX_LENGTH = 60;
export const APP_URL_MAX_LENGTH = 500;

/** 席番号。左前が0で、右へ1ずつ、後ろの列へ9ずつ増える。 */
export type Seat = number;

export type Mode = "seating" | "schedule";

/** 発表のスタート位置。左右は、画面（教卓に向かって座った状態）で見た向き。 */
export type Corner = "front-left" | "front-right" | "back-left" | "back-right";

export const CORNERS: ReadonlyArray<Corner> = [
	"front-left",
	"front-right",
	"back-left",
	"back-right",
];

/** いいねの種類。1行足すと、ボタンと集計が増える。id は保存されるので後から変えないこと。 */
export const LIKE_KINDS = [{ id: "like", emoji: "👍", label: "いいね" }] as const;

export type LikeKind = (typeof LIKE_KINDS)[number]["id"];

/** 発表者本人と教員にだけ届く反応 */
export interface ReceivedReactions {
	likes: Array<{ kind: string; count: number }>;
	/** アプリを開いた人数。同じ人が何回開いても1人 */
	appOpenPeople: number;
	/** アプリを開いた回数 */
	appOpenTimes: number;
}

/** 見ていた区間を送る間隔 */
export const VIEWING_UPLOAD_MS = 30_000;

/** 1回の送信に入れる区間の上限 */
export const MAX_VIEWING_SEGMENTS = 15;

/**
 * 画面を見ていた（または発表者のアプリを開いていた）ひと続きの区間。
 * 時刻は端末の時計。見ていない間は何も送らない。
 */
export interface ViewingSegment {
	id: string;
	kind: "viewing" | "presenter-app";
	/** presenter-app のとき、開いたアプリの発表者 */
	presenterId: string | null;
	startedAt: number;
	endedAt: number;
}

export interface ExportFile {
	name: string;
	text: string;
}

export interface Profile {
	/** 正規化済みの学籍番号（例: 25IM0000） */
	studentId: string;
	name: string;
	title: string;
	/** 学生が作ったアプリのURL。任意なので、未入力なら空文字。 */
	appUrl: string;
	/** 使用履歴の保存と研究利用への同意 */
	consent: boolean;
}

export interface TakenSeat {
	seat: Seat;
	studentId: string;
}

/** 発表スケジュールの1行。並び順がそのまま発表順になる。 */
export interface Presenter {
	id: string;
	name: string;
	title: string;
	appUrl: string;
	status: "done" | "current" | "waiting";
	/** パスして最後に回された人。順番に間に合わなかった遅刻者も含む。 */
	passed: boolean;
	/** 教員にだけ届く */
	studentId?: string;
	/** 教員にだけ届く */
	received?: ReceivedReactions;
}

export type ClientMessage =
	| { type: "student.join"; clientId: string }
	| ({ type: "student.selectSeat"; seat: Seat } & Profile)
	| { type: "student.releaseSeat" }
	| { type: "student.viewing"; sentAt: number; segments: Array<ViewingSegment> }
	// 学生と教員のどちらも送る
	| { type: "like"; presenterId: string; kind: LikeKind; on: boolean }
	| { type: "openApp"; presenterId: string }
	| { type: "admin.login"; password: string }
	| { type: "admin.resume"; token: string }
	| { type: "admin.setStartCorner"; corner: Corner }
	| { type: "admin.setMode"; mode: Mode }
	| { type: "admin.releaseSeat"; seat: Seat }
	// currentId は、押したときに画面に出ていた発表者。二重押しで進みすぎるのを防ぐ。
	| { type: "admin.next"; currentId: string }
	| { type: "admin.pass"; currentId: string }
	| { type: "admin.back"; currentId: string | null }
	| { type: "admin.export" }
	| { type: "admin.reset" };

export type ErrorCode =
	| "bad-request"
	| "already-seated"
	| "seat-taken"
	| "student-id-in-use"
	| "seating-closed"
	| "start-corner-required"
	| "schedule-started"
	| "nobody-waiting"
	| "like-not-allowed"
	| "login-failed"
	| "login-required";

export type ServerMessage =
	/** 全員に届く。氏名と発表タイトルは含めない。 */
	| { type: "room"; mode: Mode; seats: Array<TakenSeat> }
	/** 本人だけに届く。席を解除しても profile は残る。 */
	| {
			type: "me";
			seat: Seat | null;
			profile: Profile | null;
			/** 発表スケジュールでの自分の行。未登録なら null。 */
			presenterId: string | null;
	  }
	/** 発表スケジュールモードの間、全員に届く。 */
	| { type: "schedule"; presenters: Array<Presenter> }
	/** 自分が押したいいねと、自分の発表への反応。本人だけに届く。 */
	| {
			type: "reactions";
			mine: Array<{ presenterId: string; kind: string }>;
			received: ReceivedReactions | null;
	  }
	| { type: "viewing.saved"; ids: Array<string> }
	/** ログイン済みの教員だけに届く。 */
	| { type: "admin.session"; token: string }
	| { type: "admin.settings"; startCorner: Corner | null; started: boolean }
	/** 反応が増減した発表者の、最新の数 */
	| { type: "admin.received"; presenterId: string; received: ReceivedReactions }
	| { type: "export"; files: Array<ExportFile> }
	| { type: "error"; code: ErrorCode; message: string };

/** 接続確認。Worker は休止したまま PONG を返す。 */
export const PING = "ping";
export const PONG = "pong";

/** 全角・小文字の入力も受け付け、`25IM0000` の形にそろえる。形式が違えば null。 */
export function normalizeStudentId(input: string): string | null {
	const value = input.normalize("NFKC").trim().toUpperCase();
	return /^\d{2}IM\d{4}$/.test(value) ? value : null;
}

/**
 * 未入力なら空文字、URLとして使えなければ null を返す。
 *
 * ほかの人が開くリンクになるため、`javascript:` などは受け付けず http(s) に限る。
 * `https://` を省いた入力は補う。
 */
export function normalizeAppUrl(input: string): string | null {
	const value = input.trim();
	if (!value) {
		return "";
	}
	const hasScheme = /^[a-z][a-z\d+.-]*:/i.test(value);
	let url: URL;
	try {
		url = new URL(hasScheme ? value : `https://${value}`);
	} catch {
		return null;
	}
	const isWeb = url.protocol === "https:" || url.protocol === "http:";
	const isPublicHost = url.hostname.includes(".");
	if (!isWeb || !isPublicHost || url.href.length > APP_URL_MAX_LENGTH) {
		return null;
	}
	return url.href;
}

/** 絵文字なども1文字として数える。 */
export function countCharacters(text: string): number {
	return Array.from(text).length;
}

/**
 * マイクを回す順に、全席の席番号を並べて返す。
 *
 * 机の列（縦7台）を端から端まで進み、突き当たりで隣の机の列へ移って折り返す。
 * 机の中では1列ごとに左右の向きを変えるので、次の席は必ず隣か前後になる。
 */
export function seatOrder(start: Corner): Array<Seat> {
	const fromFront = start.startsWith("front");
	const fromLeft = start.endsWith("left");
	const order: Array<Seat> = [];

	for (let desk = 0; desk < DESKS_PER_ROW; desk++) {
		for (let step = 0; step < ROW_COUNT; step++) {
			const depth = desk % 2 === 0 ? step : ROW_COUNT - 1 - step;
			for (let i = 0; i < SEATS_PER_DESK; i++) {
				const across = step % 2 === 0 ? i : SEATS_PER_DESK - 1 - i;
				const fromEdge = desk * SEATS_PER_DESK + across;
				const row = fromFront ? depth : ROW_COUNT - 1 - depth;
				const column = fromLeft ? fromEdge : SEATS_PER_ROW - 1 - fromEdge;
				order.push(row * SEATS_PER_ROW + column);
			}
		}
	}
	return order;
}
