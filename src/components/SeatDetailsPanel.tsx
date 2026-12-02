import { SeatInfo } from '../data/seats';

interface SeatDetailsPanelProps {
  seat: SeatInfo | null;
  confirmedSeatId: string | null;
  onConfirm: (seatId: string) => void;
  onClear: () => void;
}

export function SeatDetailsPanel({
  seat,
  confirmedSeatId,
  onConfirm,
  onClear,
}: SeatDetailsPanelProps) {
  if (!seat) return null;

  const isConfirmed = confirmedSeatId === seat.id;
  const note =
    seat.cabin === 'Business'
      ? `${seat.position} suite with wider cushion and gold-trimmed armrests.`
      : `${seat.position} seat with sculpted upholstery and contoured headrest.`;

  return (
    <aside
      id="seat-panel"
      aria-label="Selected seat details"
      className="fixed inset-x-0 bottom-0 z-30 lg:static lg:inset-auto lg:w-[340px] lg:shrink-0 bg-light-surface-container-lowest border-t lg:border-t-0 lg:border-l border-light-outline-variant rounded-t-xl lg:rounded-none shadow-lg lg:shadow-none flex flex-col justify-between p-gutter-md pb-gutter-lg lg:p-gutter-lg max-h-[38vh] lg:max-h-none overflow-y-auto"
    >
      <div className="w-10 h-1 rounded-full bg-light-outline-variant mx-auto mb-gutter-sm lg:hidden" aria-hidden="true" />

      <div className="flex flex-col gap-gutter-md">
        <div className="flex items-start justify-between gap-gutter-sm">
          <div className="flex flex-col gap-1">
            <span className="font-body text-body-sm text-light-on-surface-variant">
              Illustrative demo data
            </span>
            <h2
              id="panel-seat-summary"
              className="font-headline text-headline-md text-light-on-surface tabular-nums"
            >
              {seat.id} · {seat.position} · {seat.cabin}
            </h2>
          </div>

          <button
            id="btn-close-panel"
            type="button"
            onClick={onClear}
            aria-label="Clear seat selection"
            className="inline-flex items-center justify-center w-9 h-9 rounded-full bg-light-surface-container-low text-light-on-surface border border-light-outline-variant hover:border-accent transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <span className="material-symbols-outlined text-[18px]">close</span>
          </button>
        </div>

        <div className="flex items-center justify-between bg-light-surface-container-low border border-light-outline-variant/70 rounded-md px-gutter-md py-3">
          <span className="font-body text-body-md text-light-on-surface-variant">
            Example seat fee
          </span>
          <span
            id="panel-seat-fee"
            className="font-mono text-mono-md tabular-nums text-light-on-surface"
          >
            {seat.feeLabel}
          </span>
        </div>

        <p id="panel-seat-note" className="font-body text-body-sm text-light-on-surface-variant">
          {note}
        </p>

        {isConfirmed && (
          <div
            id="panel-confirmed-banner"
            role="status"
            aria-live="polite"
            className="flex items-center gap-gutter-sm rounded-md bg-light-tertiary text-light-on-tertiary px-gutter-md py-2.5"
          >
            <span className="material-symbols-outlined text-[18px]" aria-hidden="true">
              check_circle
            </span>
            <span id="panel-confirmed-text" className="font-label text-label-lg">
              Seat {seat.id} confirmed
            </span>
          </div>
        )}
      </div>

      <footer className="pt-gutter-md mt-gutter-md border-t border-light-outline-variant/60">
        <button
          id="btn-confirm-seat"
          type="button"
          onClick={() => onConfirm(seat.id)}
          className="w-full inline-flex items-center justify-center px-gutter-lg py-3 rounded-full bg-light-primary text-light-on-primary border border-accent/40 shadow-sm hover:bg-crimson-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 transition-colors duration-state-change"
        >
          <span id="btn-confirm-label" className="font-label text-label-lg">
            Confirm seat {seat.id}
          </span>
        </button>
      </footer>
    </aside>
  );
}
