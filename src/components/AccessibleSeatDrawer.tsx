import { CabinClass, SEAT_DATA, SeatInfo } from '../data/seats';

interface AccessibleSeatDrawerProps {
  open: boolean;
  selectedSeatId: string | null;
  onSelectSeat: (seat: SeatInfo) => void;
  onClose: () => void;
}

const CABINS: CabinClass[] = ['Business', 'Economy'];

export function AccessibleSeatDrawer({
  open,
  selectedSeatId,
  onSelectSeat,
  onClose,
}: AccessibleSeatDrawerProps) {
  if (!open) return null;

  return (
    <section
      id="accessible-seat-drawer"
      aria-label="Keyboard accessible seat list"
      className="absolute left-gutter-md top-24 bottom-20 z-30 w-80 max-w-[calc(100vw-2rem)] bg-light-surface-container-lowest border border-light-outline-variant rounded-md shadow-lg flex flex-col overflow-hidden"
    >
      <header className="flex items-center justify-between gap-gutter-sm px-gutter-md py-3 border-b border-light-outline-variant bg-light-surface-container-low">
        <div>
          <h2 className="font-title text-title-md text-light-on-surface">Cabin seats</h2>
          <p className="font-body text-body-sm text-light-on-surface-variant">
            Illustrative demo layout
          </p>
        </div>
        <button
          id="btn-close-list"
          type="button"
          onClick={onClose}
          aria-label="Close seat list"
          className="inline-flex items-center justify-center w-8 h-8 rounded-full hover:bg-light-surface-container text-light-on-surface transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
        >
          <span className="material-symbols-outlined text-[18px]">close</span>
        </button>
      </header>

      <div id="accessible-seat-list-body" className="flex-1 overflow-y-auto seat-scroll p-gutter-sm space-y-1">
        {CABINS.map((cabinName) => {
          const cabinSeats = SEAT_DATA.filter((s) => s.cabin === cabinName);
          return (
            <div key={cabinName} className="space-y-1">
              <div className="px-2 pt-2 pb-1 text-body-sm font-body text-light-primary uppercase tracking-wider">
                {cabinName}
              </div>
              {cabinSeats.map((seat) => {
                const isSelected = selectedSeatId === seat.id;
                return (
                  <button
                    key={seat.id}
                    type="button"
                    disabled={seat.occupied}
                    onClick={() => onSelectSeat(seat)}
                    aria-label={`Seat ${seat.id}, ${seat.cabin}, ${seat.position}, ${seat.occupied ? 'Occupied' : seat.feeLabel}`}
                    className={
                      seat.occupied
                        ? 'w-full flex items-center justify-between px-3 py-2 rounded text-body-sm text-light-on-surface-variant/60 bg-light-surface-container-low cursor-not-allowed'
                        : isSelected
                          ? 'w-full flex items-center justify-between px-3 py-2 rounded text-body-sm bg-light-primary text-light-on-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent transition-colors'
                          : 'w-full flex items-center justify-between px-3 py-2 rounded text-body-sm text-light-on-surface hover:bg-light-surface-container-low focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent transition-colors'
                    }
                  >
                    <span className="font-mono tabular-nums">
                      {seat.id} · {seat.position}
                    </span>
                    <span className="font-mono tabular-nums">
                      {seat.occupied ? 'Occupied' : seat.feeLabel}
                    </span>
                  </button>
                );
              })}
            </div>
          );
        })}
      </div>
    </section>
  );
}
