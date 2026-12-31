import { LIKE_KINDS, type ReceivedReactions } from "../lib/protocol";
import { LikeIcon } from "./like-icon";

/** 自分の発表への反応。本人の画面にだけ出す。 */
export function ReactionsCard({
  reactions,
  hasApp,
}: {
  reactions: ReceivedReactions;
  hasApp: boolean;
}) {
  return (
    <section
      aria-label="自分の発表への反応"
      className="mb-4 rounded-lg border border-mine-edge bg-mine/20 px-4 py-3"
    >
      <h2 className="text-xs font-bold">
        あなたの発表への反応（あなただけに表示）
      </h2>
      <dl className="mt-1 flex flex-wrap gap-x-6 gap-y-1">
        {LIKE_KINDS.map((kind) => (
          <div key={kind.id} className="flex items-baseline gap-1.5">
            <dt className="flex items-center gap-1 text-sm">
              <LikeIcon kind={kind.id} className="size-4" />
              {kind.label}
            </dt>
            <dd className="text-xl font-bold tabular-nums">
              {reactions.likes.find((item) => item.kind === kind.id)?.count ??
                0}
            </dd>
          </div>
        ))}
        {hasApp && (
          <div className="flex items-baseline gap-1.5">
            <dt className="text-sm">アプリを開いた</dt>
            <dd className="font-bold tabular-nums">
              <span className="text-xl">{reactions.appOpenPeople}</span>人・
              <span className="text-xl">{reactions.appOpenTimes}</span>回
            </dd>
          </div>
        )}
      </dl>
    </section>
  );
}
