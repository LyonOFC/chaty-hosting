# Chaty Host

Hosting para bots de Chaty. Dos partes:
- **Panel** (esta carpeta, para Vercel): cuentas, servidores (máx. 5 por cuenta), consola, Startup (instala desde GitHub) y archivos.
- **Runner** (`runner/`): el motor que de verdad ejecuta los bots. Vercel no puede dejar procesos encendidos, así que corre en una máquina siempre encendida (VPS, PC o Termux). Ver `runner/README.md`.

Es un proyecto independiente de **Chaty Baileys** y de la app **Chaty**. Se conecta con ellos solo por direcciones y claves.

## Cómo se registra un usuario
1. Escribe su número → el panel lo busca en Chaty y muestra su nombre.
2. Toca **Crear cuenta** → Chaty le manda un código de 6 dígitos desde la cuenta oficial **Chaty**.
3. Lo escribe → círculo **Verificado** → entra. Sin contraseñas (el código evita que alguien use el número de otra persona).

## Subir a Vercel
1. Sube esta carpeta a GitHub (repositorio `chaty-hosting`) e impórtalo en Vercel. No hay que cambiar el Root Directory.
2. Las claves ya están en `config.js`; no hace falta poner variables en Vercel (si las pones, tienen prioridad).
3. Deploy. En `https://TU-PANEL.vercel.app/health` debe salir `"ready":true`.

## Reglas
- Solo repositorios públicos de GitHub; se rechaza todo bot que no use chaty-bails (o que traiga la Baileys original).
- Comandos de inicio permitidos: `npm start`, `npm run nombre`, `node archivo.js`.
- `public/index.html` es la página; `node build-ui.js` la convierte en `lib/ui.js` (solo si la editas).
