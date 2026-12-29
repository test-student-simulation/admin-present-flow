import { expect, it } from "vite-plus/test";
import {
	CORNERS,
	normalizeAppUrl,
	normalizeStudentId,
	SEAT_COUNT,
	SEATS_PER_ROW,
	seatOrder,
} from "../src/protocol.ts";

it("学籍番号を大文字・半角にそろえる", () => {
	expect(normalizeStudentId("25im0001")).toBe("25IM0001");
	expect(normalizeStudentId(" ２５ＩＭ０００１ ")).toBe("25IM0001");
	for (const bad of ["", "25im001", "25im00011", "25ab0001", "im250001"]) {
		expect(normalizeStudentId(bad)).toBeNull();
	}
});

it("アプリのURLは http(s) だけを受け付け、省略された https:// を補う", () => {
	expect(normalizeAppUrl("  ")).toBe("");
	expect(normalizeAppUrl("my-app.vercel.app")).toBe("https://my-app.vercel.app/");
	expect(normalizeAppUrl("http://example.com/a?b=1")).toBe("http://example.com/a?b=1");
	for (const bad of [
		"javascript:alert(1)",
		"data:text/html,a",
		"http://localhost:3000",
		"アプリ",
		`https://example.com/${"a".repeat(500)}`,
	]) {
		expect(normalizeAppUrl(bad)).toBeNull();
	}
});

it.each(CORNERS)("%s から、隣か前後の席だけを通って全席を回る", (corner) => {
	const order = seatOrder(corner);
	expect(new Set(order).size).toBe(SEAT_COUNT);
	for (let i = 1; i < order.length; i++) {
		const [a, b] = [order[i - 1], order[i]];
		const rows = Math.abs(Math.floor(a / SEATS_PER_ROW) - Math.floor(b / SEATS_PER_ROW));
		const columns = Math.abs((a % SEATS_PER_ROW) - (b % SEATS_PER_ROW));
		expect(rows + columns).toBe(1);
	}
});

it("右前から始めると左後ろで終わる", () => {
	const order = seatOrder("front-right");
	expect(order.slice(0, 4)).toEqual([8, 7, 6, 15]);
	// 右の机の列の最後（7列目）から、中央の机の列へ移る
	expect(order.slice(20, 22)).toEqual([60, 59]);
	expect(order.at(-1)).toBe(54);
});

it("四隅それぞれが先頭になる", () => {
	expect(CORNERS.map((corner) => seatOrder(corner)[0])).toEqual([0, 8, 54, 62]);
});
