export type CabinClass = 'Business' | 'Economy';
export type SeatPosition = 'Window' | 'Middle' | 'Aisle';

export interface SeatInfo {
  id: string;
  row: number;
  letter: string;
  cabin: CabinClass;
  position: SeatPosition;
  fee: number;
  feeLabel: string;
  occupied: boolean;
  x: number;
  z: number;
}

export const BUSINESS_ROWS = [1, 2, 3] as const;
export const ECONOMY_ROWS = [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16] as const;

export const OCCUPIED_SET = new Set<string>([
  '1A', '1F', '2C', '3D',
  '4B', '4C', '5A', '5E', '6D', '6F', '7B', '8C', '8D',
  '9A', '9F', '10B', '10E', '11C', '12B', '12D', '13A', '13F',
  '14C', '14E', '15B', '16D',
]);

export function computeRowZ(row: number): number {
  if (row <= 3) {
    return -11.8 + (row - 1) * 2.6;
  }
  return -3.4 + (row - 4) * 1.56;
}

const buildSeats = (): { seats: SeatInfo[]; byId: Record<string, SeatInfo> } => {
  const seats: SeatInfo[] = [];
  const byId: Record<string, SeatInfo> = {};

  const bizCols: Array<{ letter: string; x: number; pos: SeatPosition }> = [
    { letter: 'A', x: -1.58, pos: 'Window' },
    { letter: 'C', x: -0.74, pos: 'Aisle' },
    { letter: 'D', x: 0.74, pos: 'Aisle' },
    { letter: 'F', x: 1.58, pos: 'Window' },
  ];

  BUSINESS_ROWS.forEach((row) => {
    const z = computeRowZ(row);
    bizCols.forEach((col) => {
      const id = `${row}${col.letter}`;
      const seat: SeatInfo = {
        id,
        row,
        letter: col.letter,
        cabin: 'Business',
        position: col.pos,
        fee: col.pos === 'Window' ? 4500 : 3800,
        feeLabel: col.pos === 'Window' ? '₹4,500' : '₹3,800',
        occupied: OCCUPIED_SET.has(id),
        x: col.x,
        z,
      };
      seats.push(seat);
      byId[id] = seat;
    });
  });

  const ecoCols: Array<{ letter: string; x: number; pos: SeatPosition }> = [
    { letter: 'A', x: -1.72, pos: 'Window' },
    { letter: 'B', x: -1.18, pos: 'Middle' },
    { letter: 'C', x: -0.64, pos: 'Aisle' },
    { letter: 'D', x: 0.64, pos: 'Aisle' },
    { letter: 'E', x: 1.18, pos: 'Middle' },
    { letter: 'F', x: 1.72, pos: 'Window' },
  ];

  ECONOMY_ROWS.forEach((row) => {
    const z = computeRowZ(row);
    ecoCols.forEach((col) => {
      const id = `${row}${col.letter}`;
      let fee = 0;
      let feeLabel = 'Complimentary';
      if (col.pos === 'Window') {
        fee = row <= 6 ? 1600 : 1200;
        feeLabel = row <= 6 ? '₹1,600' : '₹1,200';
      } else if (col.pos === 'Aisle') {
        fee = row <= 6 ? 1200 : 600;
        feeLabel = row <= 6 ? '₹1,200' : '₹600';
      }
      const seat: SeatInfo = {
        id,
        row,
        letter: col.letter,
        cabin: 'Economy',
        position: col.pos,
        fee,
        feeLabel,
        occupied: OCCUPIED_SET.has(id),
        x: col.x,
        z,
      };
      seats.push(seat);
      byId[id] = seat;
    });
  });

  return { seats, byId };
};

const generated = buildSeats();
export const SEAT_DATA: SeatInfo[] = generated.seats;
export const SEAT_BY_ID: Record<string, SeatInfo> = generated.byId;
