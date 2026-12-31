"use client";

import { useEffect, useRef } from "react";
import {
  LIKE_KINDS,
  type Presenter,
  type ReceivedReactions,
} from "../lib/protocol";
import { LikeButton } from "./like-button";
import { LikeIcon } from "./like-icon";
import type { RoomClient, RoomState } from "../lib/room-client";

export function ScheduleList({
  presenters,
  myId = null,
  myLikes,
  client,
  connected,
}: {
  presenters: Presenter[];
  myId?: string | null;
  myLikes: RoomState["reactions"]["mine"];
  client: RoomClient;
  connected: boolean;
}) {
  const currentRef = useRef<HTMLLIElement>(null);
  const currentId = presenters.find((item) => item.status === "current")?.id;

  // 人数が多くても見失わないように、発表者が変わったらその行まで動かす。
  useEffect(() => {
    if (currentId) currentRef.current?.scrollIntoView({ block: "center" });
  }, [currentId]);

  if (presenters.length === 0) {
    return (
      <p className="py-10 text-center text-sm text-muted">
        登録された発表者はまだいません。
      </p>
    );
  }

  return (
    <ol className="space-y-1.5">
      {presenters.map((item, index) => (
        <li
          key={item.id}
          ref={item.status === "current" ? currentRef : undefined}
          aria-current={item.status === "current" ? "step" : undefined}
          className={`flex items-start gap-3 rounded-lg border px-3 py-2.5 ${ROW_LOOK[item.status]}`}
        >
          <span className="w-6 shrink-0 pt-0.5 text-right text-sm tabular-nums">
            {index + 1}
          </span>
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-bold">{item.name}</span>
              {item.studentId && (
                <span className="text-sm tabular-nums">{item.studentId}</span>
              )}
              {item.id === myId && (
                <span className="tag bg-mine text-ink">自分</span>
              )}
              {item.passed && item.status !== "done" && (
                <span className="tag border border-current">パス</span>
              )}
            </p>
            <p className="text-sm break-words">{item.title}</p>
            {item.received && (
              <ReceivedCounts
                received={item.received}
                hasApp={Boolean(item.appUrl)}
              />
            )}
            {item.appUrl && (
              <a
                onClick={() => client.openApp(item.id)}
                href={item.appUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-block py-2.5 text-sm font-bold underline underline-offset-2"
              >
                アプリを開く
                <span className="sr-only">（{item.name}、新しいタブ）</span>
              </a>
            )}
          </div>
          <div className="flex shrink-0 flex-col items-end">
            <span className="pt-0.5 text-xs font-bold">
              {STATUS_LABEL[item.status]}
            </span>
            <div className="-mr-2 -mb-1.5 flex">
              {item.status !== "waiting" &&
                item.id !== myId &&
                LIKE_KINDS.map((kind) => {
                  const pressed = myLikes.some(
                    (like) =>
                      like.presenterId === item.id && like.kind === kind.id,
                  );
                  return (
                    <LikeButton
                      key={kind.id}
                      kind={kind.id}
                      label={`${item.name}に${kind.label}`}
                      pressed={pressed}
                      disabled={!connected}
                      onToggle={() =>
                        client.setLike(item.id, kind.id, !pressed)
                      }
                    />
                  );
                })}
            </div>
          </div>
        </li>
      ))}
    </ol>
  );
}

/** もらった反応の数。教員にだけ届くので、学生の画面には出ない。 */
function ReceivedCounts({
  received,
  hasApp,
}: {
  received: ReceivedReactions;
  hasApp: boolean;
}) {
  return (
    <p className="mt-1 flex flex-wrap gap-x-4 text-sm font-bold tabular-nums">
      {LIKE_KINDS.map((kind) => (
        <span key={kind.id} className="flex items-center gap-1">
          <LikeIcon kind={kind.id} className="size-4" />
          <span className="sr-only">{kind.label}</span>
          {received.likes.find((like) => like.kind === kind.id)?.count ?? 0}
        </span>
      ))}
      {hasApp && (
        <span>
          アプリを開いた {received.appOpenPeople}人・{received.appOpenTimes}回
        </span>
      )}
    </p>
  );
}

const ROW_LOOK: Record<Presenter["status"], string> = {
  done: "border-transparent bg-taken/60 text-muted",
  current: "border-board bg-board text-white",
  waiting: "border-seat-edge bg-surface",
};

const STATUS_LABEL: Record<Presenter["status"], string> = {
  done: "✓ 終了",
  current: "発表中",
  waiting: "",
};
