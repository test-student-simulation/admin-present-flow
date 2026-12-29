import { expect, it } from "vite-plus/test";
import type { ViewingRow } from "../src/log.ts";
import { buildReport, buildTimeline } from "../src/report.ts";

const segment = (
	startedAt: number,
	endedAt: number,
	kind: ViewingRow["kind"] = "viewing",
): ViewingRow => ({
	client_id: "a",
	kind,
	presenter: kind === "viewing" ? null : "b",
	started_at: startedAt,
	ended_at: endedAt,
});

const summary = (segments: Array<ViewingRow>, end: number) =>
	buildTimeline(segments, end).map((item) => [item.state, item.startedAt, item.endedAt]);

it("記録のすき間と、最後の記録より後を「見ていない」にする", () => {
	expect(summary([segment(0, 10), segment(30, 40)], 60_040)).toEqual([
		["viewing", 0, 10],
		["away", 10, 30],
		["viewing", 30, 40],
		["away", 40, 60_040],
	]);
});

it("最後の記録から35秒以内は、未着とみなして数えない", () => {
	expect(summary([segment(0, 10)], 35_010)).toEqual([["viewing", 0, 10]]);
});

it("つながった区間はまとめ、重なった時間は「見ている」を優先する", () => {
	expect(summary([segment(0, 10), segment(10, 20)], 20)).toEqual([["viewing", 0, 20]]);
	expect(summary([segment(0, 30, "presenter-app"), segment(10, 20)], 30)).toEqual([
		["presenter-app", 0, 10],
		["viewing", 10, 20],
		["presenter-app", 20, 30],
	]);
	expect(summary([], 10)).toEqual([]);
});

it("Excelで数式として実行される入力を無害にする", () => {
	const files = buildReport({
		students: [
			{
				clientId: "a",
				seat: 0,
				profile: {
					studentId: "25IM0001",
					name: '=HYPERLINK("x")',
					title: "a,b",
					appUrl: "",
					consent: true,
				},
				code: "P-1",
				order: null,
				status: null,
				passed: false,
			},
		],
		events: [],
		viewing: [],
		likes: [],
	});
	const text = files.find((file) => file.name === "named/students.csv")?.text;
	expect(text).toContain(`25IM0001,"'=HYPERLINK(""x"")","a,b",`);
});
