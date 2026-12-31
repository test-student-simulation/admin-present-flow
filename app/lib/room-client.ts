import {
  PING,
  PONG,
  type ClientMessage,
  type Corner,
  type ErrorCode,
  type ExportFile,
  type LikeKind,
  type Mode,
  type Presenter,
  type Profile,
  type ReceivedReactions,
  type Seat,
  type ServerMessage,
  type TakenSeat,
} from "./protocol";
import { createRandomId } from "./random-id";
import { ViewingTracker } from "./viewing-tracker";

/** 手元の `npm run dev` でも、本番の Worker につなぐ。データは本番と共通になる。 */
const getWebSocketUrl = () => {
  // 手元の Worker につなぐときは、次の3行のコメントを外す（本番のビルドには影響しない）。
  // if (process.env.NODE_ENV !== "production") {
  //   return `ws://${window.location.hostname}:5173/websocket`;
  // }
  return "wss://present-server.nakada-toyohisa.workers.dev/websocket";
};

const PING_INTERVAL_MS = 25_000;
const PONG_TIMEOUT_MS = 5_000;
const MAX_RETRY_DELAY_MS = 10_000;

const CLIENT_ID_KEY = "present-flow:client-id";
const ADMIN_TOKEN_KEY = "present-flow:admin-token";

export type RoomState = {
  connected: boolean;
  /** 送信した操作の応答を待っている間は true */
  pending: boolean;
  room: { mode: Mode; seats: TakenSeat[] } | null;
  me: {
    seat: Seat | null;
    profile: Profile | null;
    presenterId: string | null;
  } | null;
  /** 発表順。席選択モードの間は null */
  presenters: Presenter[] | null;
  reactions: {
    /** 自分が押したいいね */
    mine: { presenterId: string; kind: string }[];
    /** 自分の発表への反応。発表者でなければ null */
    received: ReceivedReactions | null;
  };
  /** null は確認中 */
  loggedIn: boolean | null;
  startCorner: Corner | null;
  /** 発表が1人でも進んでいるか */
  started: boolean;
  error: { code: ErrorCode; message: string } | null;
};

const INITIAL_STATE: RoomState = {
  connected: false,
  pending: false,
  room: null,
  me: null,
  presenters: null,
  reactions: { mine: [], received: null },
  loggedIn: null,
  startCorner: null,
  started: false,
  error: null,
};

/** Worker との接続を保ち、届いた内容を画面用の状態にまとめる。 */
export class RoomClient {
  #state = INITIAL_STATE;
  #listeners = new Set<() => void>();
  #socket: WebSocket | null = null;
  #running = false;
  #retryCount = 0;
  #retryTimer: ReturnType<typeof setTimeout> | undefined;
  #pingTimer: ReturnType<typeof setInterval> | undefined;
  #pongTimer: ReturnType<typeof setTimeout> | undefined;

  #unsentOpens: string[] = [];
  #pendingExport: {
    resolve: (files: ExportFile[]) => void;
    reject: (reason: Error) => void;
  } | null = null;
  readonly #tracker = new ViewingTracker((sentAt, segments) =>
    this.#post({ type: "student.viewing", sentAt, segments }),
  );

  constructor(private readonly role: "student" | "admin") {}

  readonly subscribe = (listener: () => void) => {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  };

  readonly getState = () => this.#state;
  readonly getServerState = () => INITIAL_STATE;

  /** 接続を始める。戻り値の関数を呼ぶと終了する。 */
  readonly start = () => {
    this.#running = true;
    this.#connect();
    document.addEventListener("visibilitychange", this.#onVisibilityChange);
    window.addEventListener("online", this.#checkConnection);

    return () => {
      this.#running = false;
      document.removeEventListener("visibilitychange", this.#onVisibilityChange);
      window.removeEventListener("online", this.#checkConnection);
      this.#tracker.stop();
      this.#disconnect();
    };
  };

  /** 応答が届くまで、ほかの操作を止める送信 */
  readonly send = (message: ClientMessage) => {
    if (this.#post(message)) this.#update({ pending: true, error: null });
  };

  readonly setLike = (presenterId: string, kind: LikeKind, on: boolean) => {
    this.#post({ type: "like", presenterId, kind, on });
  };

  /** 発表者のアプリへのリンクが押されたときに呼ぶ。切断中なら、つながってから送る。 */
  readonly openApp = (presenterId: string) => {
    this.#tracker.openedApp(presenterId);
    if (!this.#post({ type: "openApp", presenterId })) {
      this.#unsentOpens.push(presenterId);
    }
  };

  readonly requestExport = () =>
    new Promise<ExportFile[]>((resolve, reject) => {
      if (this.#post({ type: "admin.export" })) {
        this.#pendingExport = { resolve, reject };
      } else {
        reject(new Error("not connected"));
      }
    });

  #post(message: ClientMessage): boolean {
    if (this.#socket?.readyState !== WebSocket.OPEN) return false;
    this.#socket.send(JSON.stringify(message));
    return true;
  }

  readonly clearError = () => {
    if (this.#state.error) this.#update({ error: null });
  };

  #update(patch: Partial<RoomState>) {
    this.#state = { ...this.#state, ...patch };
    for (const listener of this.#listeners) listener();
  }

  #connect() {
    this.#disconnect();
    const socket = new WebSocket(getWebSocketUrl());
    this.#socket = socket;

    // 古い接続のイベントが、つなぎ直した後の状態を壊さないようにする。
    const isCurrent = () => this.#socket === socket;

    socket.onopen = () => {
      if (!isCurrent()) return;
      this.#retryCount = 0;
      this.#pingTimer = setInterval(this.#ping, PING_INTERVAL_MS);
      this.#update({ connected: true, pending: false });
      this.#introduce();
    };
    socket.onmessage = (event) => {
      if (!isCurrent()) return;
      clearTimeout(this.#pongTimer);
      if (event.data !== PONG) this.#receive(JSON.parse(event.data));
    };
    socket.onclose = () => {
      if (isCurrent()) this.#reconnectLater();
    };
  }

  #disconnect() {
    clearTimeout(this.#retryTimer);
    clearTimeout(this.#pongTimer);
    clearInterval(this.#pingTimer);
    this.#pendingExport?.reject(new Error("disconnected"));
    this.#pendingExport = null;
    const socket = this.#socket;
    this.#socket = null;
    socket?.close();
  }

  /** 全員が一斉につなぎ直さないように、待ち時間をばらつかせる。 */
  #reconnectLater() {
    this.#disconnect();
    this.#update({ connected: false, pending: false });
    if (!this.#running) return;
    const delay = Math.min(1000 * 2 ** this.#retryCount, MAX_RETRY_DELAY_MS);
    this.#retryCount += 1;
    this.#retryTimer = setTimeout(
      () => this.#connect(),
      delay * (0.5 + Math.random() / 2),
    );
  }

  readonly #ping = () => {
    if (this.#socket?.readyState !== WebSocket.OPEN) return;
    this.#socket.send(PING);
    clearTimeout(this.#pongTimer);
    this.#pongTimer = setTimeout(() => this.#reconnectLater(), PONG_TIMEOUT_MS);
  };

  /** スマホの復帰直後は切断に気づいていないことがあるため、すぐに確かめる。 */
  readonly #checkConnection = () => {
    if (this.#socket?.readyState === WebSocket.OPEN) this.#ping();
    else if (this.#socket?.readyState !== WebSocket.CONNECTING) this.#connect();
  };

  readonly #onVisibilityChange = () => {
    if (document.visibilityState === "visible") this.#checkConnection();
  };

  #introduce() {
    if (this.role === "student") {
      this.send({ type: "student.join", clientId: getClientId() });
      return;
    }
    const token = readStorage("sessionStorage", ADMIN_TOKEN_KEY);
    if (token) this.send({ type: "admin.resume", token });
    else this.#update({ loggedIn: false });
  }

  #receive(message: ServerMessage) {
    switch (message.type) {
      case "room":
        this.#update({
          room: { mode: message.mode, seats: message.seats },
          ...(message.mode === "seating" && { presenters: null }),
          // 教員の操作の多くは、この配信が応答になる。
          ...(this.role === "admin" && { pending: false }),
        });
        return;
      case "me":
        this.#update({
          me: {
            seat: message.seat,
            profile: message.profile,
            presenterId: message.presenterId,
          },
          pending: false,
          error: null,
        });
        // 同意した学生だけ、画面を見ていた時間を記録する。
        if (message.profile?.consent) this.#tracker.start();
        else this.#tracker.discard();
        for (const presenterId of this.#unsentOpens.splice(0)) {
          this.#post({ type: "openApp", presenterId });
        }
        return;
      case "reactions":
        this.#update({
          reactions: { mine: message.mine, received: message.received },
        });
        return;
      case "admin.received":
        this.#update({
          presenters:
            this.#state.presenters?.map((item) =>
              item.id === message.presenterId
                ? { ...item, received: message.received }
                : item,
            ) ?? null,
        });
        return;
      case "viewing.saved":
        this.#tracker.confirm(message.ids);
        return;
      case "export":
        this.#pendingExport?.resolve(message.files);
        this.#pendingExport = null;
        return;
      case "schedule":
        this.#update({ presenters: message.presenters });
        return;
      case "admin.session":
        writeStorage("sessionStorage", ADMIN_TOKEN_KEY, message.token);
        this.#update({ loggedIn: true, pending: false });
        return;
      case "admin.settings":
        this.#update({
          startCorner: message.startCorner,
          started: message.started,
          pending: false,
        });
        return;
      case "error":
        if (message.code === "login-required") {
          writeStorage("sessionStorage", ADMIN_TOKEN_KEY, null);
          this.#update({ loggedIn: false });
        }
        this.#update({
          error: { code: message.code, message: message.message },
          pending: false,
        });
    }
  }
}

let fallbackClientId: string | undefined;

/** 端末ごとのID。再読み込みしても同じ人だと分かるように保存しておく。 */
function getClientId(): string {
  const saved = readStorage("localStorage", CLIENT_ID_KEY);
  if (saved) return saved;
  fallbackClientId ??= createRandomId();
  writeStorage("localStorage", CLIENT_ID_KEY, fallbackClientId);
  return fallbackClientId;
}

type StorageName = "localStorage" | "sessionStorage";

// 保存が禁止されたブラウザでは例外になる。その場合は保存せずに続ける。
function readStorage(storage: StorageName, key: string): string | null {
  try {
    return window[storage].getItem(key);
  } catch {
    return null;
  }
}

function writeStorage(storage: StorageName, key: string, value: string | null) {
  try {
    if (value === null) window[storage].removeItem(key);
    else window[storage].setItem(key, value);
  } catch {}
}
