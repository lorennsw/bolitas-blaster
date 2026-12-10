# Bolitas Blaster 🎯

Juego de arena multijugador para el navegador (2 a 10 jugadores). Cada jugador es una bolita con cañón: dispara, usa el impulso para esquivar y recoge potenciadores. Gana quien llegue primero al objetivo de bajas, o quien tenga más cuando se acabe el tiempo.

## Controles
- **WASD / flechas**: moverse
- **Ratón**: apuntar · **clic**: disparar
- **Espacio / Shift / clic derecho**: impulso (dash)
- **Tab**: tabla de puntos
- **Móvil**: joystick izquierdo para moverse, derecho para apuntar y disparar, botón ⚡ para el impulso

Potenciadores: disparo triple, disparo rápido, escudo, curación y velocidad.
El anfitrión puede añadir **bots** para probar el juego solo o completar la partida.

## Jugar en WiFi local
Hace falta [Node.js](https://nodejs.org) 18 o superior.
```bash
npm install
npm start
```
La consola muestra algo como `http://192.168.1.50:3000`. Tú entras en `http://localhost:3000`, creas una sala, y tus amigos (conectados a la misma WiFi) abren esa dirección y escriben el código de sala.
Si no pueden conectarse, permite Node.js en el firewall de Windows (red privada).

## Publicarlo en Render (para jugar por internet)
1. Sube esta carpeta a un repositorio de GitHub.
2. En render.com: **New → Web Service** y elige el repositorio
   (o **New → Blueprint**, que usa `render.yaml`).
3. Build command: `npm install` · Start command: `npm start`.
4. Comparte la URL `https://tu-juego.onrender.com` y el código de sala.

En el plan gratuito, el servicio se duerme tras 15 minutos sin uso: la primera visita tarda unos 30-60 s en despertarlo.

## Estructura
- `server.js`: servidor autoritativo (física, balas, bots, salas) con Socket.IO
- `public/index.html`, `style.css`: menús y HUD
- `public/game.js`: renderizado en canvas, predicción del movimiento propio, interpolación, partículas y sonidos sintetizados
