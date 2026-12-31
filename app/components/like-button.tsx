"use client";

import type { LikeKind } from "../lib/protocol";
import { LikeIcon } from "./like-icon";

/** 親指を軽く傾けて跳ねさせる。 */
function playPop(icon: Element | null) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
  icon?.animate(
    [
      { transform: "none" },
      { transform: "scale(1.3) rotate(-14deg)", offset: 0.35 },
      { transform: "scale(0.94) rotate(3deg)", offset: 0.7 },
      { transform: "none" },
    ],
    { duration: 380, easing: "ease-out" },
  );
}

export function LikeButton({
  kind,
  label,
  pressed,
  disabled,
  onToggle,
}: {
  kind: LikeKind;
  label: string;
  pressed: boolean;
  disabled: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      aria-label={label}
      disabled={disabled}
      onClick={(event) => {
        // 取り消すときや、再読み込みで表示されたときは動かさない。
        if (!pressed) playPop(event.currentTarget.querySelector("svg"));
        onToggle();
      }}
      className="like-button"
    >
      <LikeIcon kind={kind} className="size-5" />
    </button>
  );
}
