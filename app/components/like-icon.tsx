import type { LikeKind } from "../lib/protocol";

/** いいねの種類ごとのアイコンの形。種類を増やしたら、ここにも足す。 */
const ICON_PATHS: Record<LikeKind, string> = {
  like: "M7 11v8a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1h3a4 4 0 0 0 4-4V6a2 2 0 0 1 4 0v5h3a2 2 0 0 1 2 2l-1 5a2 3 0 0 1-2 2h-7a3 3 0 0 1-3-3",
};

export function LikeIcon({
  kind,
  className,
}: {
  kind: LikeKind;
  className?: string;
}) {
  return (
    <svg
      aria-hidden
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      className={className}
    >
      <path d={ICON_PATHS[kind]} />
    </svg>
  );
}
