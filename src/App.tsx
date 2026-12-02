import { useCallback, useRef, useState } from 'react';
import { AccessibleSeatDrawer } from './components/AccessibleSeatDrawer';
import { SeatDetailsPanel } from './components/SeatDetailsPanel';
import { SeatViewport, SeatViewportHandle } from './components/SeatViewport';
import { CabinClass, SEAT_BY_ID, SeatInfo } from './data/seats';
import { HoverInfo, StudioMode } from './three/A320SeatStudio';

export default function App() {
  const viewportRef = useRef<SeatViewportHandle>(null);

  const [mode, setMode] = useState<StudioMode>('exterior');
  const [activeCabin, setActiveCabin] = useState<CabinClass>('Economy');
  const [selectedSeatId, setSelectedSeatId] = useState<string | null>(null);
  const [confirmedSeatId, setConfirmedSeatId] = useState<string | null>(null);
  const [hoverInfo, setHoverInfo] = useState<HoverInfo | null>(null);
  const [listOpen, setListOpen] = useState(false);

  const selectedSeat = selectedSeatId ? SEAT_BY_ID[selectedSeatId] ?? null : null;

  const enterCabinMode = useCallback((cabin: CabinClass = 'Economy') => {
    setMode('cabin');
    setActiveCabin(cabin);
    viewportRef.current?.enterCabinMode(cabin);
  }, []);

  const exitToExteriorMode = useCallback(() => {
    setMode('exterior');
    setListOpen(false);
    setHoverInfo(null);
    viewportRef.current?.exitToExteriorMode();
  }, []);

  const handleSeatSelectFrom3D = useCallback((seatId: string) => {
    const seat = SEAT_BY_ID[seatId];
    if (!seat || seat.occupied) return;
    setSelectedSeatId(seatId);
    setActiveCabin(seat.cabin);
    if (window.innerWidth < 1024) {
      viewportRef.current?.focusSeat(seatId);
    }
  }, []);

  const handleSeatSelectFromList = useCallback(
    (seat: SeatInfo) => {
      if (seat.occupied) return;
      if (mode === 'exterior') {
        setMode('cabin');
        viewportRef.current?.enterCabinMode(seat.cabin);
      }
      setSelectedSeatId(seat.id);
      setActiveCabin(seat.cabin);
      viewportRef.current?.focusSeat(seat.id);
    },
    [mode],
  );

  const handleClearSeat = useCallback(() => {
    setSelectedSeatId(null);
  }, []);

  const handleConfirmSeat = useCallback((seatId: string) => {
    setConfirmedSeatId(seatId);
  }, []);

  return (
    <div
      id="app-root"
      className="relative min-h-screen w-full overflow-hidden hangar-backdrop flex flex-col lg:flex-row text-light-on-surface font-body antialiased selection:bg-light-primary selection:text-light-on-primary"
    >
      {/* Main 3D Stage */}
      <main
        className="relative flex-1 min-h-screen w-full flex flex-col justify-between overflow-hidden"
        aria-label="Interactive 3D Airbus A320neo"
      >
        {/* 3D WebGL Canvas (fills stage) */}
        <SeatViewport
          ref={viewportRef}
          selectedSeatId={selectedSeatId}
          onSeatSelect={handleSeatSelectFrom3D}
          onSeatHover={setHoverInfo}
        />

        {/* Quiet Top Bar */}
        <header className="relative z-20 pointer-events-none flex items-center justify-between gap-gutter-md px-gutter-md pt-gutter-md lg:px-gutter-xl lg:pt-gutter-lg">
          <div className="pointer-events-auto flex flex-col gap-0.5">
            <div className="inline-flex items-center gap-2">
              <span
                className="w-2 h-2 rounded-full bg-light-primary ring-2 ring-accent/40"
                aria-hidden="true"
              />
              <span className="font-body text-body-sm text-light-on-surface-variant tracking-wider uppercase">
                Air India · A320neo
              </span>
            </div>
            <h1
              id="main-heading"
              className="font-headline text-headline-lg-mobile lg:text-headline-lg text-light-on-surface text-balance"
            >
              Choose your seat
            </h1>
          </div>

          {/* Compact Cabin Controls (visible only in cabin mode) */}
          {mode === 'cabin' && (
            <div
              id="cabin-controls"
              className="pointer-events-auto flex flex-wrap items-center justify-end gap-gutter-xs sm:gap-gutter-sm"
            >
              <div
                className="inline-flex items-center bg-light-surface-container-lowest/95 border border-light-outline-variant rounded-full p-1 shadow-sm"
                role="group"
                aria-label="Cabin section"
              >
                <button
                  id="btn-cabin-business"
                  type="button"
                  aria-pressed={activeCabin === 'Business'}
                  onClick={() => enterCabinMode('Business')}
                  className={
                    activeCabin === 'Business'
                      ? 'px-3 py-1.5 rounded-full bg-light-primary text-light-on-primary border border-accent/40 transition-colors duration-state-change whitespace-nowrap shrink-0'
                      : 'px-3 py-1.5 rounded-full text-light-on-surface hover:bg-light-surface-container-low transition-colors duration-state-change whitespace-nowrap shrink-0'
                  }
                >
                  <span className="font-body text-body-sm">Business</span>
                </button>
                <button
                  id="btn-cabin-economy"
                  type="button"
                  aria-pressed={activeCabin === 'Economy'}
                  onClick={() => enterCabinMode('Economy')}
                  className={
                    activeCabin === 'Economy'
                      ? 'px-3 py-1.5 rounded-full bg-light-primary text-light-on-primary border border-accent/40 transition-colors duration-state-change whitespace-nowrap shrink-0'
                      : 'px-3 py-1.5 rounded-full text-light-on-surface hover:bg-light-surface-container-low transition-colors duration-state-change whitespace-nowrap shrink-0'
                  }
                >
                  <span className="font-body text-body-sm">Economy</span>
                </button>
              </div>

              <div className="inline-flex items-center gap-1 bg-light-surface-container-lowest/95 border border-light-outline-variant rounded-full p-1 shadow-sm">
                <button
                  id="btn-zoom-in"
                  type="button"
                  aria-label="Zoom in"
                  onClick={() => viewportRef.current?.zoomCamera(0.76)}
                  className="inline-flex items-center justify-center w-8 h-8 rounded-full text-light-on-surface hover:bg-light-surface-container-low transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  <span className="material-symbols-outlined text-[18px]">add</span>
                </button>
                <button
                  id="btn-zoom-out"
                  type="button"
                  aria-label="Zoom out"
                  onClick={() => viewportRef.current?.zoomCamera(1.3)}
                  className="inline-flex items-center justify-center w-8 h-8 rounded-full text-light-on-surface hover:bg-light-surface-container-low transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  <span className="material-symbols-outlined text-[18px]">remove</span>
                </button>
              </div>

              <button
                id="btn-full-aircraft"
                type="button"
                onClick={exitToExteriorMode}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-light-surface-container-lowest/95 text-light-on-surface border border-light-outline-variant hover:border-accent shadow-sm transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                  flight
                </span>
                <span className="font-body text-body-sm">Full aircraft</span>
              </button>

              <button
                id="btn-toggle-list"
                type="button"
                aria-expanded={listOpen}
                aria-controls="accessible-seat-drawer"
                onClick={() => setListOpen((prev) => !prev)}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-full bg-light-surface-container-lowest/95 text-light-on-surface border border-light-outline-variant hover:border-accent shadow-sm transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <span className="material-symbols-outlined text-[16px]" aria-hidden="true">
                  view_list
                </span>
                <span className="font-body text-body-sm">Seat list</span>
              </button>
            </div>
          )}
        </header>

        {/* Reserved Bottom Area for Quiet Exterior Action */}
        {mode === 'exterior' && (
          <footer
            id="exterior-overlay"
            className="relative z-20 pointer-events-none px-gutter-md pb-gutter-lg lg:px-gutter-xl lg:pb-gutter-xl flex flex-col sm:flex-row items-center sm:items-end justify-between gap-gutter-md"
          >
            <p className="pointer-events-auto font-body text-body-sm text-light-on-surface-variant">
              Drag to orbit · Scroll or pinch to zoom · Illustrative demo
            </p>

            <button
              id="btn-explore-cabin"
              type="button"
              onClick={() => enterCabinMode('Economy')}
              className="pointer-events-auto w-full sm:w-auto inline-flex items-center justify-center gap-gutter-sm px-gutter-xl py-3.5 rounded-full bg-light-primary text-light-on-primary border border-accent/40 shadow-md hover:bg-crimson-brand focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 active:scale-[0.99] transition-all duration-state-change ease-state-change whitespace-nowrap shrink-0"
            >
              <span className="font-label text-label-lg">Explore cabin</span>
            </button>
          </footer>
        )}

        {/* Cabin Legend (bottom-left in cabin mode) */}
        {mode === 'cabin' && (
          <div
            id="cabin-legend"
            className="pointer-events-none absolute left-gutter-md bottom-gutter-md lg:left-gutter-xl lg:bottom-gutter-lg z-10"
          >
            <div className="pointer-events-auto inline-flex flex-wrap items-center gap-gutter-md bg-light-surface-container-lowest/95 border border-light-outline-variant rounded-full px-gutter-md py-2 shadow-sm">
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="w-3 h-3 rounded-sm bg-light-primary border border-accent/40"
                  aria-hidden="true"
                />
                <span className="font-body text-body-sm text-light-on-surface">Available</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  className="w-3 h-3 rounded-sm bg-crimson-brand ring-2 ring-light-primary"
                  aria-hidden="true"
                />
                <span className="font-body text-body-sm text-light-on-surface">Selected</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-3 h-3 rounded-sm bg-light-surface-dim" aria-hidden="true" />
                <span className="font-body text-body-sm text-light-on-surface-variant">
                  Occupied
                </span>
              </span>
            </div>
          </div>
        )}

        {/* Desktop Hover Tooltip */}
        {hoverInfo && (
          <div
            id="seat-tooltip"
            role="tooltip"
            style={{ left: `${hoverInfo.x}px`, top: `${hoverInfo.y}px` }}
            className="pointer-events-none fixed z-40 px-3 py-1.5 rounded-full bg-light-inverse-surface text-light-inverse-on-surface border border-accent/50 shadow-md whitespace-nowrap"
          >
            <span id="seat-tooltip-text" className="font-body text-body-sm">
              {hoverInfo.label}
            </span>
          </div>
        )}

        {/* Keyboard-Accessible Seat List Drawer */}
        <AccessibleSeatDrawer
          open={listOpen}
          selectedSeatId={selectedSeatId}
          onSelectSeat={handleSeatSelectFromList}
          onClose={() => setListOpen(false)}
        />
      </main>

      {/* Single Compact Seat Details Panel (Desktop Side Panel / Mobile Bottom Sheet) */}
      <SeatDetailsPanel
        seat={selectedSeat}
        confirmedSeatId={confirmedSeatId}
        onConfirm={handleConfirmSeat}
        onClear={handleClearSeat}
      />
    </div>
  );
}
