import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import { CabinClass } from '../data/seats';
import { A320SeatStudio, HoverInfo } from '../three/A320SeatStudio';

export interface SeatViewportHandle {
  enterCabinMode: (cabin: CabinClass) => void;
  exitToExteriorMode: () => void;
  zoomCamera: (factor: number) => void;
  focusSeat: (seatId: string) => void;
}

interface SeatViewportProps {
  selectedSeatId: string | null;
  onSeatSelect: (seatId: string) => void;
  onSeatHover: (info: HoverInfo | null) => void;
}

export const SeatViewport = forwardRef<SeatViewportHandle, SeatViewportProps>(
  function SeatViewport({ selectedSeatId, onSeatSelect, onSeatHover }, ref) {
    const containerRef = useRef<HTMLDivElement>(null);
    const canvasRef = useRef<HTMLCanvasElement>(null);
    const studioRef = useRef<A320SeatStudio | null>(null);
    const [webglFailed, setWebglFailed] = useState(false);

    const callbacksRef = useRef({ onSeatSelect, onSeatHover });
    callbacksRef.current = { onSeatSelect, onSeatHover };

    useEffect(() => {
      const container = containerRef.current;
      const canvas = canvasRef.current;
      if (!container || !canvas) return;

      let studio: A320SeatStudio | null = null;
      try {
        studio = new A320SeatStudio(container, canvas, {
          onSeatSelect: (seatId) => callbacksRef.current.onSeatSelect(seatId),
          onSeatHover: (info) => callbacksRef.current.onSeatHover(info),
          onWebGLUnsupported: () => setWebglFailed(true),
        });
        studioRef.current = studio;
      } catch {
        setWebglFailed(true);
      }

      return () => {
        studio?.dispose();
        studioRef.current = null;
      };
    }, []);

    useEffect(() => {
      studioRef.current?.setSelectedSeatId(selectedSeatId);
    }, [selectedSeatId]);

    useImperativeHandle(
      ref,
      () => ({
        enterCabinMode: (cabin: CabinClass) => {
          studioRef.current?.enterCabinMode(cabin);
        },
        exitToExteriorMode: () => {
          studioRef.current?.exitToExteriorMode();
        },
        zoomCamera: (factor: number) => {
          studioRef.current?.zoomCamera(factor);
        },
        focusSeat: (seatId: string) => {
          studioRef.current?.focusSeat(seatId);
        },
      }),
      [],
    );

    return (
      <div ref={containerRef} id="canvas-container" className="absolute inset-0 w-full h-full">
        {webglFailed ? (
          <div className="w-full h-full flex flex-col items-center justify-center px-6 text-center">
            <div className="max-w-md rounded-lg bg-light-surface-container-lowest/95 border border-light-outline-variant p-6 shadow-md">
              <p className="font-headline text-headline-md text-light-on-surface mb-2">
                3D Cabin Preview Unavailable
              </p>
              <p className="font-body text-body-md text-light-on-surface-variant">
                WebGL rendering is not available in this browser context. Use the Seat list control to browse and select seats.
              </p>
            </div>
          </div>
        ) : (
          <canvas
            ref={canvasRef}
            id="viewport-canvas"
            className="block w-full h-full touch-none"
          />
        )}
      </div>
    );
  },
);
