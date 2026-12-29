export function ConnectionNotice({ connected }: { connected: boolean }) {
  if (connected) return null;
  return (
    <p
      role="status"
      className="bg-ink px-4 py-1.5 text-center text-xs text-white"
    >
      サーバーに接続しています…
    </p>
  );
}
