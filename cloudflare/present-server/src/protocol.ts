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

export interface Profile {
	/** 正規化済みの学籍番号（例: 25IM0000） */
	studentId: string;
	name: string;
	title: string;
	/** 使用履歴の保存と研究利用への同意 */
	consent: boolean;
}

export interface TakenSeat {
	seat: Seat;
	studentId: string;
}

export type ClientMessage =
	| { type: "student.join"; clientId: string }
	| ({ type: "student.selectSeat"; seat: Seat } & Profile)
	| { type: "student.releaseSeat" }
	| { type: "admin.login"; password: string }
	| { type: "admin.resume"; token: string }
	| { type: "admin.setStartCorner"; corner: Corner }
	| { type: "admin.setMode"; mode: Mode }
	| { type: "admin.releaseSeat"; seat: Seat };

export type ErrorCode =
	| "bad-request"
	| "already-seated"
	| "seat-taken"
	| "student-id-in-use"
	| "seating-closed"
	| "start-corner-required"
	| "login-failed"
	| "login-required";

export type ServerMessage =
	/** 全員に届く。氏名と発表タイトルは含めない。 */
	| { type: "room"; mode: Mode; seats: Array<TakenSeat> }
	/** 本人だけに届く。席を解除しても profile は残る。 */
	| { type: "me"; seat: Seat | null; profile: Profile | null }
	/** ログイン済みの教員だけに届く。 */
	| { type: "admin.session"; token: string }
	| { type: "admin.settings"; startCorner: Corner | null }
	| { type: "error"; code: ErrorCode; message: string };

/** 接続確認。Worker は休止したまま PONG を返す。 */
export const PING = "ping";
export const PONG = "pong";

/** 全角・小文字の入力も受け付け、`25IM0000` の形にそろえる。形式が違えば null。 */
export function normalizeStudentId(input: string): string | null {
	const value = input.normalize("NFKC").trim().toUpperCase();
	return /^\d{2}IM\d{4}$/.test(value) ? value : null;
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
