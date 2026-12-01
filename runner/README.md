# Chaty Host — runner (el motor)

Ejecuta los bots de verdad: descarga el repositorio, `npm install`, enciende/apaga/reinicia, manda la consola al panel y maneja los archivos. Se conecta **hacia** el panel, así que no abre puertos ni necesita IP pública.

Necesita una máquina **siempre encendida** con `node` (18+), `npm` y `git`: un VPS, una PC, o tu teléfono con Termux.

## Termux
```bash
pkg install nodejs git -y
cd ~/chaty-hosting/runner
cp config.example.json config.json
nano config.json        # pon HOST_URL (tu panel) y RUNNER_KEY
termux-wake-lock
node runner.js
```
Cuando veas `Conectado al panel ✔`, en el panel el Motor sale **En línea**. Al reiniciar el runner, vuelve a encender solo los bots que estaban encendidos.

## Seguridad (importante)
- Los bots son código de otras personas: **no lo corras en una máquina con cosas tuyas importantes**. Mejor un VPS aparte o un contenedor.
- Cada bot recibe un entorno limpio (no ve `RUNNER_KEY` ni tus variables) y 256 MB de memoria de Node.
- Las órdenes del panel van firmadas con `RUNNER_KEY`; el runner ignora las que no lo estén.
- Archivos: solo puede ver/borrar dentro de la carpeta del bot.
