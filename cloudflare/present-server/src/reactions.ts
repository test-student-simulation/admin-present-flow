import type { LikeKind, ReceivedReactions } from "./protocol.ts";

/** 教員を表す ID。学生の clientId とは形が違うので重ならない。 */
export const TEACHER = "teacher";

export const NO_REACTIONS: ReceivedReactions = {
	likes: [],
	appOpenPeople: 0,
	appOpenTimes: 0,
};

/**
 * いいねと、アプリを開いた記録。
 *
 * 発表者は clientId で覚える。発表順を作り直しても、反応が消えないようにするため。
 */
export class ReactionStore {
	readonly #sql: SqlStorage;

	constructor(sql: SqlStorage) {
		this.#sql = sql;
		// 主キーにより、1つの発表には種類ごとに1回しか押せない。
		sql.exec(`
			CREATE TABLE IF NOT EXISTS likes (
				presenter TEXT NOT NULL,
				voter TEXT NOT NULL,
				kind TEXT NOT NULL,
				PRIMARY KEY (presenter, voter, kind)
			);
			CREATE TABLE IF NOT EXISTS app_opens (
				seq INTEGER PRIMARY KEY AUTOINCREMENT,
				presenter TEXT NOT NULL,
				viewer TEXT NOT NULL
			);
		`);
	}

	/** 状態が変わったときだけ true を返す。 */
	setLike(presenter: string, voter: string, kind: LikeKind, on: boolean): boolean {
		const query = on
			? "INSERT OR IGNORE INTO likes (presenter, voter, kind) VALUES (?, ?, ?)"
			: "DELETE FROM likes WHERE presenter = ? AND voter = ? AND kind = ?";
		return this.#sql.exec(query, presenter, voter, kind).rowsWritten > 0;
	}

	addAppOpen(presenter: string, viewer: string): void {
		this.#sql.exec("INSERT INTO app_opens (presenter, viewer) VALUES (?, ?)", presenter, viewer);
	}

	likesBy(voter: string): Array<{ presenter: string; kind: string }> {
		return this.#sql
			.exec<{ presenter: string; kind: string }>(
				"SELECT presenter, kind FROM likes WHERE voter = ?",
				voter,
			)
			.toArray();
	}

	allLikes(): Array<{ presenter: string; voter: string; kind: string }> {
		return this.#sql
			.exec<{ presenter: string; voter: string; kind: string }>(
				"SELECT presenter, voter, kind FROM likes",
			)
			.toArray();
	}

	received(presenter: string): ReceivedReactions {
		return this.receivedByPresenter().get(presenter) ?? NO_REACTIONS;
	}

	/** 反応が1つもない発表者は含まない。 */
	receivedByPresenter(): Map<string, ReceivedReactions> {
		const result = new Map<string, ReceivedReactions>();
		const opens = this.#sql.exec<{ presenter: string; people: number; times: number }>(
			`SELECT presenter, COUNT(DISTINCT viewer) AS people, COUNT(*) AS times
			FROM app_opens GROUP BY presenter`,
		);
		for (const { presenter, people, times } of opens) {
			result.set(presenter, { likes: [], appOpenPeople: people, appOpenTimes: times });
		}
		const likes = this.#sql.exec<{ presenter: string; kind: string; count: number }>(
			"SELECT presenter, kind, COUNT(*) AS count FROM likes GROUP BY presenter, kind",
		);
		for (const { presenter, kind, count } of likes) {
			const received = result.get(presenter) ?? NO_REACTIONS;
			result.set(presenter, { ...received, likes: [...received.likes, { kind, count }] });
		}
		return result;
	}

	clear(): void {
		this.#sql.exec("DELETE FROM likes; DELETE FROM app_opens;");
	}
}
