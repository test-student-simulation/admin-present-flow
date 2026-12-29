import {
  MAX_VIEWING_SEGMENTS,
  VIEWING_UPLOAD_MS,
  type ViewingSegment,
} from "./protocol";
import { createRandomId } from "./random-id";

const TICK_MS = 5_000;
/** これより長くタイマーが止まっていたら、その間は画面が消えていたとみなす。 */
const SLEEP_MS = 15_000;
/** リンクを押してからこの時間内に画面が隠れたら、発表者のアプリへ移ったとみなす。 */
const APP_OPEN_MS = 3_000;

/**
 * この画面を見ていた区間を記録し、定期的に送る。
 *
 * 見ていない間は何も送らない。画面が突然消えても、記録は最後に動いていた時刻で
 * 止まり、続きは Worker 側で「見ていない」として扱われる。
 */
export class ViewingTracker {
  /** まだ保存が確認できていない区間 */
  #segments = new Map<string, ViewingSegment>();
  #open: ViewingSegment | null = null;
  #lastTick = 0;
  #lastUpload = 0;
  #openedApp: { presenterId: string; at: number } | null = null;
  #timer: ReturnType<typeof setInterval> | undefined;

  constructor(
    private readonly upload: (
      sentAt: number,
      segments: ViewingSegment[],
    ) => void,
  ) {}

  start() {
    if (this.#timer !== undefined) return;
    this.#timer = setInterval(() => this.#tick(), TICK_MS);
    document.addEventListener("visibilitychange", this.#onVisibilityChange);
    if (document.visibilityState === "visible") this.#begin("viewing");
    this.flush();
  }

  stop() {
    if (this.#timer === undefined) return;
    this.#tick();
    this.#open = null;
    this.flush();
    clearInterval(this.#timer);
    this.#timer = undefined;
    document.removeEventListener("visibilitychange", this.#onVisibilityChange);
  }

  /** 同意がなくなったときやリセットのときは、未送信の分も捨てる。 */
  discard() {
    this.#open = null;
    this.stop();
    this.#segments.clear();
  }

  openedApp(presenterId: string) {
    this.#openedApp = { presenterId, at: Date.now() };
  }

  /** 保存が確認できた区間を消す。続いている区間は、次も送るので残す。 */
  confirm(ids: string[]) {
    for (const id of ids) {
      if (id !== this.#open?.id) this.#segments.delete(id);
    }
  }

  flush() {
    this.#lastUpload = Date.now();
    const segments = [...this.#segments.values()];
    for (let i = 0; i < segments.length; i += MAX_VIEWING_SEGMENTS) {
      this.upload(Date.now(), segments.slice(i, i + MAX_VIEWING_SEGMENTS));
    }
  }

  #begin(kind: ViewingSegment["kind"], presenterId: string | null = null) {
    const now = Date.now();
    this.#open = {
      id: createRandomId(),
      kind,
      presenterId,
      startedAt: now,
      endedAt: now,
    };
    this.#segments.set(this.#open.id, this.#open);
    this.#lastTick = now;
  }

  #tick() {
    const now = Date.now();
    if (this.#open?.kind === "viewing" && now - this.#lastTick > SLEEP_MS) {
      this.#open = null;
      if (document.visibilityState === "visible") this.#begin("viewing");
    }
    if (this.#open) this.#open.endedAt = now;
    this.#lastTick = now;
    if (now - this.#lastUpload >= VIEWING_UPLOAD_MS) this.flush();
  }

  readonly #onVisibilityChange = () => {
    this.#tick();
    this.#open = null;
    if (document.visibilityState === "visible") {
      this.#begin("viewing");
    } else if (
      this.#openedApp &&
      Date.now() - this.#openedApp.at < APP_OPEN_MS
    ) {
      this.#begin("presenter-app", this.#openedApp.presenterId);
    }
    this.#openedApp = null;
    this.flush();
  };
}
