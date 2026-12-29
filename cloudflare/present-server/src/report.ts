import type { Action, EventRow, ViewingRow } from "./log.ts";
import type { ExportFile, Presenter, Profile, Seat } from "./protocol.ts";
import { LIKE_KINDS, SEATS_PER_ROW, VIEWING_UPLOAD_MS } from "./protocol.ts";
import { TEACHER } from "./reactions.ts";

export interface ReportStudent {
	clientId: string;
	seat: Seat | null;
	profile: Profile;
	/** 研究用データで学籍番号の代わりに使う記号 */
	code: string;
	/** 発表順。スケジュールに入っていなければ null */
	order: number | null;
	status: Presenter["status"] | null;
	passed: boolean;
}

export interface ReportSource {
	students: Array<ReportStudent>;
	events: Array<EventRow>;
	viewing: Array<ViewingRow>;
	likes: Array<{ presenter: string; voter: string; kind: string }>;
}

type ViewingState = "viewing" | "presenter-app" | "away";

interface TimelineItem {
	state: ViewingState;
	presenter: string | null;
	startedAt: number;
	endedAt: number;
}

type Cell = string | number | null;

const STATE_LABELS: Record<ViewingState, string> = {
	viewing: "見ている",
	"presenter-app": "発表者のアプリを開いた",
	away: "見ていない",
};

const STATUS_LABELS: Record<Presenter["status"], string> = {
	done: "終了",
	current: "発表中",
	waiting: "未発表",
};

const ACTION_LABELS: Record<Action, string> = {
	register: "席を登録",
	release: "席を解除",
	"mode-seating": "席選択モードに切替",
	"mode-schedule": "発表スケジュールモードに切替",
	next: "次",
	pass: "パス",
	back: "戻る",
	like: "いいね",
	unlike: "いいねを取り消し",
	"open-app": "発表者のアプリを開いた",
};

/** 最後の記録からこの時間内なら、次の記録がまだ届いていないだけかもしれない。 */
const PENDING_MS = VIEWING_UPLOAD_MS + 5000;

const NO_CONSENT = "（同意なし）";

/**
 * 届いた区間を、すき間も重なりもない時間の並びに直す。
 *
 * 画面を閉じた・消えた・別のアプリに移った間は何も届かないので、すき間は「見ていない」とする。
 * ただし最後のすき間が短いときは、次の記録がまだ届いていないだけとみなして数えない。
 * 複数のタブなどで重なった時間は、「見ている」を優先する。
 */
export function buildTimeline(segments: Array<ViewingRow>, end: number): Array<TimelineItem> {
	const [first] = segments.toSorted((a, b) => a.started_at - b.started_at);
	if (!first) {
		return [];
	}
	const times = [...new Set([...segments.flatMap((s) => [s.started_at, s.ended_at]), end])]
		.filter((time) => time <= end)
		.toSorted((a, b) => a - b);

	const timeline: Array<TimelineItem> = [];
	for (let i = 1; i < times.length; i += 1) {
		const [startedAt, endedAt] = [times[i - 1], times[i]];
		const active = segments.filter((s) => s.started_at <= startedAt && s.ended_at >= endedAt);
		const chosen = active.find((s) => s.kind === "viewing") ?? active[0];
		const state = chosen?.kind ?? "away";
		const presenter = chosen?.presenter ?? null;
		const previous = timeline.at(-1);
		if (previous && previous.state === state && previous.presenter === presenter) {
			previous.endedAt = endedAt;
		} else {
			timeline.push({ state, presenter, startedAt, endedAt });
		}
	}
	const last = timeline.at(-1);
	if (last?.state === "away" && last.endedAt - last.startedAt <= PENDING_MS) {
		timeline.pop();
	}
	return timeline;
}

/** 学籍番号が同じなら1人とみなす。端末を替えた場合は、着席している方の情報を使う。 */
function groupByStudent(students: Array<ReportStudent>) {
	const groups = new Map<string, { main: ReportStudent; clientIds: Set<string> }>();
	for (const student of students) {
		const group = groups.get(student.profile.studentId);
		if (!group) {
			groups.set(student.profile.studentId, {
				main: student,
				clientIds: new Set([student.clientId]),
			});
			continue;
		}
		group.clientIds.add(student.clientId);
		const isBetter =
			(student.seat !== null && group.main.seat === null) ||
			(student.order !== null && group.main.order === null && group.main.seat === null);
		if (isBetter) {
			group.main = student;
		}
	}
	return [...groups.values()].toSorted(
		(a, b) =>
			(a.main.order ?? Infinity) - (b.main.order ?? Infinity) ||
			a.main.profile.studentId.localeCompare(b.main.profile.studentId),
	);
}

/** ダウンロード用のファイルを作る。named は実名、research は同意した人だけの匿名版。 */
export function buildReport(source: ReportSource): Array<ExportFile> {
	return [
		{ name: "README.txt", text: README },
		...buildFiles(source, "named"),
		...buildFiles(source, "research"),
	];
}

function buildFiles(source: ReportSource, folder: "named" | "research"): Array<ExportFile> {
	const isResearch = folder === "research";
	const groups = groupByStudent(source.students);
	const groupOf = new Map(groups.flatMap((g) => [...g.clientIds].map((id) => [id, g] as const)));
	const isIncluded = (clientId: string) =>
		clientId === TEACHER || !isResearch || groupOf.get(clientId)?.main.profile.consent === true;
	const personOf = (clientId: string | null) => {
		if (clientId === null) {
			return null;
		}
		if (clientId === TEACHER) {
			return "教員";
		}
		const main = groupOf.get(clientId)?.main;
		if (!main) {
			return "（不明）";
		}
		if (!isResearch) {
			return main.profile.studentId;
		}
		return main.profile.consent ? main.code : NO_CONSENT;
	};

	const consenting = groups.filter((group) => group.main.profile.consent);
	const viewing = source.viewing.filter(
		(row) => groupOf.get(row.client_id)?.main.profile.consent === true,
	);
	const end = Math.max(0, ...viewing.map((row) => row.ended_at));
	const timelines = new Map(
		consenting.map((group) => [
			group,
			buildTimeline(
				viewing.filter((row) => group.clientIds.has(row.client_id)),
				end,
			),
		]),
	);

	const events = source.events.filter((event) => isIncluded(event.actor));
	const likes = source.likes.filter((like) => isIncluded(like.voter));

	const people = (isResearch ? consenting : groups).map((group) => {
		const { main, clientIds } = group;
		const { profile, seat } = main;
		const timeline = timelines.get(group);
		const seconds = (state: ViewingState) =>
			timeline && timeline.length > 0
				? toSeconds(
						timeline
							.filter((item) => item.state === state)
							.reduce((sum, item) => sum + item.endedAt - item.startedAt, 0),
					)
				: null;
		const opens = events.filter(
			(event) =>
				event.action === "open-app" &&
				event.target !== null &&
				clientIds.has(event.target) &&
				!clientIds.has(event.actor),
		);
		const identity: Array<Cell> = isResearch
			? [main.code]
			: [
					profile.studentId,
					profile.name,
					profile.title,
					profile.appUrl,
					profile.consent ? "あり" : "なし",
					seat === null ? null : Math.floor(seat / SEATS_PER_ROW) + 1,
					seat === null ? null : (seat % SEATS_PER_ROW) + 1,
				];
		return [
			...identity,
			main.order,
			main.status && STATUS_LABELS[main.status],
			main.passed ? "あり" : "なし",
			...LIKE_KINDS.map(
				(kind) =>
					likes.filter((like) => like.kind === kind.id && clientIds.has(like.presenter)).length,
			),
			new Set(opens.map((event) => personKey(event.actor, groupOf))).size,
			opens.length,
			seconds("viewing"),
			seconds("presenter-app"),
			seconds("away"),
		];
	});

	const identityHeader = isResearch
		? ["参加者"]
		: [
				"学籍番号",
				"氏名",
				"発表タイトル",
				"アプリのURL",
				"研究利用の同意",
				"列（前から）",
				"席（左から）",
			];

	return [
		{
			name: `${folder}/students.csv`,
			text: toCsv([
				[
					...identityHeader,
					"発表順",
					"状態",
					"パス",
					...LIKE_KINDS.map((kind) => `${kind.label}の数`),
					"アプリを開いた人数",
					"アプリを開いた回数",
					"見ている（秒）",
					"発表者のアプリを開いた（秒）",
					"見ていない（秒）",
				],
				...people,
			]),
		},
		{
			name: `${folder}/viewing.csv`,
			text: toCsv([
				["参加者", "開始", "終了", "秒", "状態", "開いたアプリの発表者"],
				...consenting.flatMap((group) =>
					(timelines.get(group) ?? []).map((item) => [
						personOf(group.main.clientId),
						toDateTime(item.startedAt),
						toDateTime(item.endedAt),
						toSeconds(item.endedAt - item.startedAt),
						STATE_LABELS[item.state],
						personOf(item.presenter),
					]),
				),
			]),
		},
		{
			name: `${folder}/events.csv`,
			text: toCsv([
				["日時", "操作した人", "操作", "対象の発表者", "操作後の発表者", "いいねの種類"],
				...events.map((event) => {
					const isLike = event.action === "like" || event.action === "unlike";
					return [
						toDateTime(event.at),
						personOf(event.actor),
						ACTION_LABELS[event.action],
						personOf(event.target),
						isLike ? null : personOf(event.detail),
						isLike ? event.detail : null,
					];
				}),
			]),
		},
	];
}

const personKey = (clientId: string, groupOf: Map<string, { main: ReportStudent }>) =>
	groupOf.get(clientId)?.main.profile.studentId ?? clientId;

const toSeconds = (ms: number) => Math.round(ms / 1000);

/** 日本時間の「2026-12-29 19:58:00」。 */
const toDateTime = (ms: number) =>
	new Date(ms + 9 * 60 * 60 * 1000).toISOString().slice(0, 19).replace("T", " ");

/** Excel で文字化けしないように、先頭に BOM を付ける。 */
const toCsv = (rows: Array<Array<Cell>>) =>
	`\uFEFF${rows.map((row) => row.map(toCell).join(",")).join("\r\n")}\r\n`;

function toCell(value: Cell): string {
	if (value === null) {
		return "";
	}
	if (typeof value === "number") {
		return String(value);
	}
	// 学生が入力した「=…」などを、Excel が数式として実行しないようにする。
	const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
	return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe;
}

const README = `\uFEFF発表進行アプリの記録

named/     実名の記録です。学籍番号と氏名を含むので、取り扱いに注意してください。
research/  研究用の記録です。研究利用に同意した人だけを、学籍番号の代わりに記号で表しています。
           氏名・発表タイトル・アプリのURL・席は含みません。
           同意していない発表者は「${NO_CONSENT}」と表示します。

students.csv  参加者ごとの集計
viewing.csv   画面を見ていた時間の記録（同意した人だけ）
events.csv    教員と学生の操作の記録

「見ている」          このアプリの画面が表示されていた時間
「発表者のアプリを開いた」  一覧の「アプリを開く」を押してから、このアプリに戻るまでの時間
「見ていない」         それ以外の時間（別のアプリやページ、画面の消灯、自動ロックなど）

見ていない時間は、その人の最初の記録から、全員の中で最後の記録までの間で数えています。
「発表者のアプリを開いた」時間には、そこからさらに別のアプリへ移った時間も含まれます。
日時は日本時間です。
`.replaceAll("\n", "\r\n");
