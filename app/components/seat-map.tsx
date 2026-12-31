import {
  DESKS_PER_ROW,
  ROW_COUNT,
  SEATS_PER_DESK,
  SEATS_PER_ROW,
  type Seat,
  type TakenSeat,
} from "../lib/protocol";

const range = (length: number) => Array.from({ length }, (_, i) => i);

export function seatLabel(seat: Seat) {
  const row = Math.floor(seat / SEATS_PER_ROW) + 1;
  const column = (seat % SEATS_PER_ROW) + 1;
  return `前から${row}列目・左から${column}番目`;
}

export function SeatMap({
  taken,
  mySeat = null,
  order,
  canPress,
  onPress,
}: {
  taken: TakenSeat[];
  mySeat?: Seat | null;
  /** 席番号ごとの発表順。教員画面でだけ渡す。 */
  order?: Map<Seat, number>;
  canPress: (seat: Seat, isTaken: boolean) => boolean;
  onPress: (seat: Seat) => void;
}) {
  const studentIds = new Map(taken.map((item) => [item.seat, item.studentId]));

  return (
    <div>
      <div className="ml-6 sm:ml-14">
        <div className="mx-auto mb-4 w-1/2 border-2 border-desk py-1.5 text-center text-xs tracking-[0.5em] text-muted">
          <span className="-mr-[0.5em]">教卓</span>
        </div>
      </div>
      <div className="space-y-2.5 sm:space-y-4">
        {range(ROW_COUNT).map((row) => (
          <div
            key={row}
            className="grid grid-cols-[1.25rem_repeat(3,minmax(0,1fr))] items-center gap-x-2 sm:grid-cols-[2rem_repeat(3,minmax(0,1fr))] sm:gap-x-6"
          >
            {/* 席の読み上げに「前から○列目」が入るので、ここは読み上げない。 */}
            <span
              aria-hidden
              className="-mr-1 pt-2 text-center text-xs whitespace-nowrap text-muted tabular-nums sm:mr-0 sm:text-sm"
            >
              {row + 1}列
            </span>
            {range(DESKS_PER_ROW).map((desk) => (
              <div key={desk}>
                <div className="h-1.5 rounded-sm bg-desk sm:h-2.5" />
                <div className="mt-0.5 grid grid-cols-3 gap-0.5 sm:mt-1 sm:gap-1">
                  {range(SEATS_PER_DESK).map((position) => {
                    const seat =
                      row * SEATS_PER_ROW + desk * SEATS_PER_DESK + position;
                    return (
                      <SeatButton
                        key={seat}
                        seat={seat}
                        studentId={studentIds.get(seat)}
                        isMine={seat === mySeat}
                        order={order?.get(seat)}
                        disabled={!canPress(seat, studentIds.has(seat))}
                        onPress={onPress}
                      />
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

function SeatButton({
  seat,
  studentId,
  isMine,
  order,
  disabled,
  onPress,
}: {
  seat: Seat;
  studentId?: string;
  isMine: boolean;
  order?: number;
  disabled: boolean;
  onPress: (seat: Seat) => void;
}) {
  const status = isMine
    ? "あなたの席"
    : studentId
      ? `選択済み ${studentId}`
      : "空席";
  const look = isMine
    ? "border-mine-edge bg-mine font-bold text-ink"
    : studentId
      ? "border-taken bg-taken text-ink"
      : "border-seat-edge bg-surface enabled:hover:border-board enabled:active:bg-board/10";

  return (
    <button
      type="button"
      disabled={disabled}
      aria-label={`${seatLabel(seat)} ${status}${order ? ` 発表順${order}` : ""}`}
      onClick={() => onPress(seat)}
      className={`relative flex h-11 flex-col items-center justify-center rounded-b-lg rounded-t-sm border text-[10px] leading-[1.15] tabular-nums sm:h-14 sm:text-xs ${look}`}
    >
      {studentId && (
        <>
          <span>{studentId.slice(0, 4)}</span>
          <span>{studentId.slice(4)}</span>
        </>
      )}
      {isMine && <span className="text-[9px] sm:text-[11px]">自分</span>}
      {order !== undefined && (
        <span className="mt-0.5 rounded-full bg-board px-1.5 text-[10px] font-bold text-white">
          {order}
        </span>
      )}
    </button>
  );
}
