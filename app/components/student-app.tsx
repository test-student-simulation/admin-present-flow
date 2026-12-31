"use client";

import { useState } from "react";
import type { Seat } from "../lib/protocol";
import { useRoom } from "../lib/use-room";
import { ConnectionNotice } from "./connection-notice";
import { ConfirmDialog } from "./dialog";
import { ProfileDialog } from "./profile-dialog";
import { ReactionsCard } from "./reactions-card";
import { ScheduleList } from "./schedule-list";
import { SeatMap } from "./seat-map";

export function StudentApp() {
  const { state, client } = useRoom("student");
  const { send, clearError } = client;
  const [selectedSeat, setSelectedSeat] = useState<Seat | null>(null);
  const [confirmingRelease, setConfirmingRelease] = useState(false);

  const { room, me, connected, pending, error } = state;
  if (!room || !me) {
    return (
      <main className="grid flex-1 place-items-center p-8 text-sm text-muted">
        <p role="status">教室の情報を読み込んでいます…</p>
      </main>
    );
  }

  const seated = me.seat !== null;
  // 登録後に先生が席を解除しても、前の入力画面が開き直さないようにする。
  if (seated && selectedSeat !== null) setSelectedSeat(null);

  const closeProfile = () => {
    setSelectedSeat(null);
    clearError();
  };

  const isSchedule = room.mode === "schedule";
  if (isSchedule && me.presenterId) {
    return (
      <>
        <ConnectionNotice connected={connected} />
        <main className="mx-auto w-full max-w-3xl flex-1 px-3 pt-4 pb-8 sm:px-6">
          <h1 className="mb-3 px-1 text-xl font-bold">発表スケジュール</h1>
          {state.reactions.received && (
            <ReactionsCard
              reactions={state.reactions.received}
              hasApp={Boolean(me.profile?.appUrl)}
            />
          )}
          <ScheduleList
            presenters={state.presenters ?? []}
            myId={me.presenterId}
            myLikes={state.reactions.mine}
            client={client}
            connected={connected}
          />
        </main>
      </>
    );
  }

  return (
    <>
      <ConnectionNotice connected={connected} />
      <main className="mx-auto w-full max-w-3xl flex-1 px-2.5 pt-4 pb-8 sm:px-6">
        <header className="mb-4 flex min-h-11 items-center justify-between gap-3 px-1">
          <h1 className="text-base leading-snug font-bold sm:text-xl">
            {seated
              ? "発表が始まるまで、この画面のままお待ちください"
              : "今いる席をタップして、発表者情報を登録してください"}
            {isSchedule && (
              <span className="mt-0.5 block text-sm font-normal text-muted">
                発表が始まっています。席を登録すると、発表順に追加されます。
              </span>
            )}
          </h1>
          {seated && (
            <button
              type="button"
              className="button-secondary shrink-0"
              disabled={!connected || pending}
              onClick={() => setConfirmingRelease(true)}
            >
              席を選び直す
            </button>
          )}
        </header>

        <SeatMap
          taken={room.seats}
          mySeat={me.seat}
          canPress={(_, isTaken) => connected && !seated && !isTaken}
          onPress={(seat) => {
            clearError();
            setSelectedSeat(seat);
          }}
        />

        {error && selectedSeat === null && (
          <p role="alert" className="mt-4 px-1 text-sm text-danger">
            {error.message}
          </p>
        )}
      </main>

      {selectedSeat !== null && !seated && (
        <ProfileDialog
          seat={selectedSeat}
          initial={me.profile}
          busy={!connected || pending}
          serverError={error?.message}
          onSubmit={(profile) =>
            send({ type: "student.selectSeat", seat: selectedSeat, ...profile })
          }
          onClose={closeProfile}
        />
      )}
      {confirmingRelease && seated && (
        <ConfirmDialog
          title="席を選び直しますか？"
          confirmLabel="選び直す"
          onConfirm={() => {
            setSelectedSeat(null);
            send({ type: "student.releaseSeat" });
          }}
          onClose={() => setConfirmingRelease(false)}
        >
          今の席の選択を解除します。入力した学籍番号・氏名・発表タイトルは残ります。
        </ConfirmDialog>
      )}
    </>
  );
}
