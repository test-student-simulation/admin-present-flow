"use client";

import { useState, type FormEvent } from "react";
import {
  seatOrder,
  type Corner,
  type Seat,
  type TakenSeat,
} from "../lib/protocol";
import { useRoom } from "../lib/use-room";
import { ConnectionNotice } from "./connection-notice";
import { ConfirmDialog } from "./dialog";
import { seatLabel, SeatMap } from "./seat-map";

const CORNER_LABELS: Record<Corner, string> = {
  "front-left": "左前",
  "front-right": "右前",
  "back-left": "左後ろ",
  "back-right": "右後ろ",
};

/** 空席を飛ばして、着席している人に1から順番を振る。 */
function numberSeats(corner: Corner | null, taken: TakenSeat[]) {
  const order = new Map<Seat, number>();
  if (!corner) return order;
  const occupied = new Set(taken.map((item) => item.seat));
  for (const seat of seatOrder(corner)) {
    if (occupied.has(seat)) order.set(seat, order.size + 1);
  }
  return order;
}

export function AdminApp() {
  const { state, send } = useRoom("admin");
  const [releasing, setReleasing] = useState<TakenSeat | null>(null);
  const { room, loggedIn, connected, pending, startCorner, error } = state;

  if (loggedIn === false) {
    return (
      <LoginForm
        busy={!connected || pending}
        error={error?.message}
        onSubmit={(password) => send({ type: "admin.login", password })}
      />
    );
  }
  if (!room) {
    return (
      <main className="grid flex-1 place-items-center p-8 text-sm text-muted">
        <p role="status">サーバーに接続しています…</p>
      </main>
    );
  }

  const isSchedule = room.mode === "schedule";
  const busy = !connected || pending;
  const cornerButton = (corner: Corner) => (
    <button
      type="button"
      aria-pressed={startCorner === corner}
      disabled={busy}
      onClick={() => send({ type: "admin.setStartCorner", corner })}
      className="corner-button"
    >
      {CORNER_LABELS[corner]}
      {startCorner === corner ? "からスタート" : ""}
    </button>
  );

  return (
    <>
      <ConnectionNotice connected={connected} />
      <section
        aria-label="管理コンソール"
        className="sticky top-0 z-10 border-b border-seat-edge bg-surface"
      >
        <div className="mx-auto flex max-w-3xl flex-wrap items-center justify-between gap-x-6 gap-y-2 px-6 py-3">
          <div className="flex items-center gap-3 text-sm">
            <span className={isSchedule ? "text-muted" : "font-bold"}>
              席選択
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={isSchedule}
              aria-label="発表スケジュールモード"
              disabled={busy}
              onClick={() =>
                send({
                  type: "admin.setMode",
                  mode: isSchedule ? "seating" : "schedule",
                })
              }
              className="mode-switch"
            />
            <span className={isSchedule ? "font-bold" : "text-muted"}>
              発表スケジュール
            </span>
          </div>
          <p className="text-sm">
            着席{" "}
            <strong className="text-lg tabular-nums">{room.seats.length}</strong>{" "}
            人
          </p>
          {error && (
            <p role="alert" className="w-full text-sm font-bold text-danger">
              {error.message}
            </p>
          )}
        </div>
      </section>

      {isSchedule ? (
        <main className="grid flex-1 place-items-center p-8 text-center">
          <div>
            <h1 className="text-lg font-bold">発表スケジュール</h1>
            <p className="mt-2 text-sm text-muted">この画面は準備中です。</p>
          </div>
        </main>
      ) : (
        <main className="mx-auto w-full max-w-3xl flex-1 px-6 pt-5 pb-10">
          <h1 className="text-xl font-bold">座席</h1>
          <p className="mt-1 mb-4 text-sm text-muted">
            四隅のボタンでスタート位置を選ぶと、席に発表順が出ます。選択済みの席は、押すと解除できます。
          </p>
          <div className="mb-3 flex justify-between">
            {cornerButton("front-left")}
            {cornerButton("front-right")}
          </div>
          <SeatMap
            taken={room.seats}
            order={numberSeats(startCorner, room.seats)}
            canPress={(_, isTaken) => !busy && isTaken}
            onPress={(seat) =>
              setReleasing(
                room.seats.find((item) => item.seat === seat) ?? null,
              )
            }
          />
          <div className="mt-4 flex justify-between">
            {cornerButton("back-left")}
            {cornerButton("back-right")}
          </div>
        </main>
      )}

      {releasing && (
        <ConfirmDialog
          title={`${releasing.studentId} の席を解除しますか？`}
          confirmLabel="解除する"
          onConfirm={() =>
            send({ type: "admin.releaseSeat", seat: releasing.seat })
          }
          onClose={() => setReleasing(null)}
        >
          {seatLabel(releasing.seat)}
          の席が空き、この学生は席を選び直せるようになります。
        </ConfirmDialog>
      )}
    </>
  );
}

function LoginForm({
  busy,
  error,
  onSubmit,
}: {
  busy: boolean;
  error?: string;
  onSubmit: (password: string) => void;
}) {
  const [password, setPassword] = useState("");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (password) onSubmit(password);
  };

  return (
    <main className="grid flex-1 place-items-center p-6">
      <form
        onSubmit={submit}
        className="w-full max-w-sm rounded-2xl bg-surface p-6"
      >
        <h1 className="text-lg font-bold">教員用ログイン</h1>
        <label htmlFor="password" className="mt-4 block text-sm font-bold">
          パスワード
        </label>
        <input
          id="password"
          type="password"
          value={password}
          autoComplete="current-password"
          onChange={(event) => setPassword(event.target.value)}
          className="text-field mt-1"
        />
        {error && (
          <p role="alert" className="mt-2 text-sm text-danger">
            {error}
          </p>
        )}
        <button
          type="submit"
          disabled={busy}
          className="button-primary mt-5 w-full"
        >
          ログイン
        </button>
      </form>
    </main>
  );
}
