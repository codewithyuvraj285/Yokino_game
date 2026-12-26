# JETSTRIKE — 3D Jet Fighter

Single player, 2 player (co-op) aur phone remote. Koi build step nahi: files jaisi hain waisi hi chalti hain.

## GitHub par chalana
1. Is folder ke **andar ki saari files** repo ke root mein upload karo (`index.html` sabse upar dikhna chahiye).
2. Settings → Pages → Source: **Deploy from a branch** → `main` / `(root)` → Save.
3. 1–2 minute baad Pages wala link kholo.

## Controls
- WASD / Arrows: udana, Space: gun, M: missile, F: flare
- Shift: boost, G: gear, C: camera, Q/E: barrel roll

## Takeoff aur landing
- **Takeoff:** jet runway se speed pakadta hai; UP dabao aur udo.
- **Landing:** aakhri 700 m mein dushman hat jaate hain. **Gear down** (G / wheel button) karo, jet runway par utar kar rukega. Bina gear ke utre to crash.

## Phone remote
Single player ke liye game load hote hi QR dikhta hai (ya menu mein **Connect phone**). Scan karo.

- Menu: joystick se option chuno, **FIRE** = OK, **MISSILE** = back
- **▼** button: game start / pause

## Physics
Paani ya pahad se takkar par armor ghatta hai aur jet upar uchhalta hai. `PULL UP!` dikhe to upar udo.

## 2 player
Dono ye hi link kholein. Ek CREATE ROOM kare, doosra code daal kar JOIN kare, phir host LAUNCH dabaye.

## Files
| Path | Kaam |
| --- | --- |
| `index.html`, `src/main.js` | Game, menu, 2 player |
| `remote.html`, `src/remote.js`, `src/assets/` | Phone remote |
| `src/game.js` | Game rules |
| `src/render.js`, `src/gfx/`, `src/models.js`, `src/world.js`, `src/scatter.js` | Graphics |
