# CabinVista

Explore an Air India–inspired aircraft in 3D, glide into the cabin, and choose your seat.

**Live website:** https://cabinvista.vercel.app/

## The experience

- **Explore the aircraft.** Drag to rotate the red-and-white aircraft and pinch or scroll to zoom.
- **Step inside.** Click the aircraft to reveal the cabin, then explore Business or Economy by row.
- **Choose your seat.** Tap a seat to see its number, position, and example fee. Grey seats are occupied, and a gold outline highlights your choice.
- **Save your choice.** Confirm your seat and revisit it when you return using the same browser.

## Built with

HTML, CSS, and vanilla JavaScript. A custom Canvas renderer draws the aircraft and detects seat selections. Browser localStorage remembers the confirmed seat.

## Run locally

From the project root, run:

```sh
python -m http.server 8000 --directory dist
```

Open http://localhost:8000 in your browser.

CabinVista is an independent design concept. Seat layouts and fees are illustrative, and confirmations are saved locally.<img width="1917" height="982" alt="image" src="https://github.com/user-attachments/assets/e49a05fc-9a0c-421c-a0bb-7e854964a0b8" />
