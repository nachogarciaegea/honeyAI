# Manual de Tarmaze

[English](MANUAL.md) · Español · [Volver al README](../README.es.md)

Todo lo necesario para instalar, configurar, usar y mantener Tarmaze.

1. [Qué instalar](#qué-instalar)
2. [Prueba en cinco minutos](#prueba-en-cinco-minutos)
3. [Instalar en un servidor Linux](#instalar-en-un-servidor-linux)
4. [Instalar con Docker](#instalar-con-docker)
5. [Panel para varias webs](#panel-para-varias-webs)
6. [Cloudflare](#cloudflare)
7. [App Node](#app-node)
8. [Comprobar que funciona](#comprobar-que-funciona)
9. [Configuración](#configuración)
10. [Cómo decide quién es un atacante](#cómo-decide-quién-es-un-atacante)
11. [Leer el panel](#leer-el-panel)
12. [Alertas y exportación](#alertas-y-exportación)
13. [Mantenimiento](#mantenimiento)
14. [Problemas frecuentes](#problemas-frecuentes)
15. [Seguridad y privacidad](#seguridad-y-privacidad)
16. [Desinstalar](#desinstalar)
17. [Para desarrolladores](#para-desarrolladores)

## Qué instalar

| Tu caso | Usa | ¿Necesita el panel en la nube? |
|---|---|---|
| Una web en un servidor Linux | [Instalador, en modo solo trampas](#instalar-en-un-servidor-linux) | No |
| Una web, con Docker | [Docker](#instalar-con-docker) | No |
| Varias webs | [Panel](#panel-para-varias-webs) y un agente por web | Sí |
| Un dominio que ya está en Cloudflare | [Worker](#cloudflare) | Sí |
| Una app Node que no quieres poner tras un proxy | [Middleware](#app-node) | Sí |

La "nube" es un servicio que alojas tú. Tarmaze no envía datos a ningún servidor del proyecto.

Necesitas Node 22.13 o superior, o Docker. No hay dependencias que instalar.

**Dos modos**

| | Solo trampas (recomendado) | Proxy completo |
|---|---|---|
| Qué pasa por Tarmaze | Solo las rutas trampa | Todo el tráfico |
| Si Tarmaze se para | Tu web no lo nota | Tu web también se cae |
| Retraso para los visitantes | Ninguno | De 1 a 2 ms en un PC de escritorio |
| Caza a quien pide una ruta trampa | Sí | Sí |
| Puntúa el resto del tráfico, finge rutas en los 404 y desvía ataques a páginas reales | No | Sí |

Empieza por el primero. Pasa al proxy completo si quieres detectar más y aceptas el riesgo.

## Prueba en cinco minutos

```bash
git clone -b v0.4.0 https://github.com/nachogarciaegea/tarmaze.git && cd tarmaze
npm run demo
```

Abre `http://127.0.0.1:7340`. A los 8 segundos un atacante simulado ataca una tienda de ejemplo sin proteger (puerto 3000) y luego la misma tienda con Tarmaze (puerto 8080).

| Orden | Qué hace |
|---|---|
| `npm run demo` | Demo con panel local. Usa los puertos 3000, 8080 y 7340 |
| `npm run demo -- --fast` | Sin pausas ni panel abierto; termina sola |
| `npm run demo -- --turns 400` | Ataque más largo |
| `npm run demo:saas` | Panel con dos webs. Usa 3000, 7400, 8080 y 8081; el usuario y la contraseña salen en la consola |

El atacante de la demo sigue reglas fijas, sin LLM. Enseña el mecanismo; no mide la eficacia.

Para probarlo delante de una web tuya:

```bash
node src/index.js http://127.0.0.1:3000
```

Tu web también responde en `http://localhost:8080`, y el panel está en `http://127.0.0.1:7340`. Ojo: por defecto el puerto 8080 escucha en todas las interfaces. Para que solo entre tu equipo, define `HOST=127.0.0.1`.

## Instalar en un servidor Linux

Necesita systemd y Node instalado para todo el sistema (no en `/root` ni en `/home`).

### Solo trampas

```bash
git clone -b v0.4.0 https://github.com/nachogarciaegea/tarmaze.git && cd tarmaze
sudo bash deploy/install.sh --traps
```

El instalador no toca nginx, Caddy ni el DNS. Deja Tarmaze en `127.0.0.1:8080` y escribe dos ficheros: `/etc/tarmaze/nginx.conf` y `/etc/tarmaze/caddy.conf`. Faltan dos pasos.

**1. Añade una línea a tu servidor web y recárgalo.**

nginx, dentro del `server { }` de tu web:

```nginx
include /etc/tarmaze/nginx.conf;
```

```bash
sudo nginx -t && sudo systemctl reload nginx
```

Caddy, dentro del bloque de tu web:

```
tudominio.com {
    import /etc/tarmaze/caddy.conf
    # ...lo que ya tenías
}
```

```bash
sudo systemctl reload caddy
```

Las trampas ganan a reglas como `location ~ /\. { deny all; }`, así que no hace falta quitarlas.

**2. Pon los cebos.** Las primeras líneas de esos ficheros dicen qué añadir a tu `robots.txt` y a tus páginas. Sin ellos funcionan las trampas conocidas, como `/.env`, pero el laberinto cuesta más de encontrar.

Si Tarmaze se para, las trampas dan 404 con nginx y 502 con Caddy, y el resto de tu web sigue igual.

### Proxy completo

```bash
sudo bash deploy/install.sh http://127.0.0.1:3000
```

Cambia `http://127.0.0.1:3000` por la dirección interna de tu web. Al terminar, tu web sigue como antes y Tarmaze espera en `127.0.0.1:8080`.

**Ponlo delante.** Cambia el destino en tu servidor web y recárgalo.

nginx:

```nginx
location / {
    proxy_pass http://127.0.0.1:8080;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection $http_connection;
}
```

Si tu nginx tiene otros `location` que sirven ficheros o bloquean rutas como `/.env` o `/.git`, esas rutas no llegarán a Tarmaze.

Caddy:

```
tudominio.com {
    reverse_proxy 127.0.0.1:8080
}
```

Tarmaze pide el HTML sin comprimir para añadir el enlace oculto. Activa la compresión en nginx o Caddy.

**Cierra la otra puerta.** El puerto original de tu web no debe ser accesible desde internet, o el atacante se saltará Tarmaze.

**Abre el panel** desde tu equipo con un túnel y entra en `http://localhost:7340`:

```bash
ssh -L 7340:127.0.0.1:7340 usuario@tu-servidor
```

| Qué | Dónde |
|---|---|
| Programa | `/opt/tarmaze` |
| Ajustes básicos | `/etc/tarmaze.env` |
| Resto de ajustes | `/opt/tarmaze/config.json` (créalo si lo necesitas) |
| Configuración para nginx y Caddy (solo trampas) | `/etc/tarmaze` |
| Datos y semilla | `/var/lib/tarmaze` |
| Estado | `systemctl status tarmaze` |
| Registro | `journalctl -u tarmaze -f` |
| Reiniciar tras un cambio | `sudo systemctl restart tarmaze` |

Para conectarlo a tu panel, pasa la clave de la web y la dirección al instalar:

```bash
sudo TARMAZE_KEY=tmz_... TARMAZE_CLOUD=https://panel.tudominio.com bash deploy/install.sh --traps
```

Pasar `--traps` o una dirección de web al instalador reescribe `/etc/tarmaze.env` entero. Para actualizar sin perder cambios, ejecútalo sin argumentos.

## Instalar con Docker

La imagen ya está publicada, para Intel/AMD y ARM. No hace falta descargar el código.

```bash
docker run -d --name tarmaze --restart unless-stopped \
  -p 127.0.0.1:8080:8080 -p 127.0.0.1:7340:7340 \
  -v tarmaze-data:/app/data \
  -e TRAPS_ONLY=1 -e TRUST_PROXY=1 \
  -e ADMIN_HOST=0.0.0.0 -e ADMIN_TOKEN='una-contraseña-larga' \
  ghcr.io/nachogarciaegea/tarmaze:0.4.0
```

Genera la configuración para tu servidor web, e inclúyela como en el apartado anterior. Para Caddy, cambia `nginx` por `caddy` en los dos sitios:

```bash
sudo mkdir -p /etc/tarmaze
docker exec tarmaze node src/index.js config nginx | sudo tee /etc/tarmaze/nginx.conf
```

Tarmaze queda en `127.0.0.1:8080` y el panel en `127.0.0.1:7340`. El panel pide usuario y contraseña: el usuario puede ser cualquiera y la contraseña es `ADMIN_TOKEN`.

**Proxy completo:** cambia `TRAPS_ONLY=1` por `UPSTREAM=http://host.docker.internal:3000` y añade `--add-host host.docker.internal:host-gateway`. En Linux, tu web tiene que aceptar conexiones desde la red de Docker. Si solo escucha en `127.0.0.1`, el contenedor no llega y verás un error 502.

Para usar más ajustes, monta tu fichero en `/app/config.json`. Si prefieres construir la imagen tú, usa [`deploy/agent.compose.yml`](../deploy/agent.compose.yml) desde una copia del código.

## Panel para varias webs

Un servidor con Docker y un dominio apuntando a él, con los puertos 80 y 443 libres.

```bash
git clone -b v0.4.0 https://github.com/nachogarciaegea/tarmaze.git && cd tarmaze
```

Crea `deploy/.env`:

```
DOMAIN=panel.tudominio.com
```

```bash
docker compose -f deploy/cloud.compose.yml up -d --build
```

El certificado HTTPS se obtiene solo.

Si ya tienes tu propio HTTPS, puedes usar la imagen `ghcr.io/nachogarciaegea/tarmaze-cloud:0.4.0`: escucha en el puerto 7400, guarda los datos en `/app/data` y necesita `PUBLIC_URL` y `TRUST_PROXY=1`.

1. **Crea tu cuenta nada más arrancar.** La primera cuenta cierra el registro. Hasta entonces, cualquiera que llegue antes puede quedársela.
2. Pulsa **Añadir web** y pon nombre y dominio.
3. **Guarda la clave.** Solo se muestra una vez.
4. En **Instalar**, elige el conector y copia los comandos, que ya llevan la clave.
5. En unos segundos la web aparece como **Protegida**.

| Variable | Por defecto | Para qué |
|---|---|---|
| `DOMAIN` | obligatoria | Dominio del panel (solo con Docker Compose) |
| `SIGNUP` | `first` | `open` deja el registro abierto a cualquiera |
| `PUBLIC_URL` | `http://localhost:7400` | Dirección pública exacta. Si no coincide con la del navegador, el panel rechaza los cambios |
| `PORT`, `HOST` | `7400`, `127.0.0.1` | Dónde escucha |
| `DATA_DIR` | `data/cloud` | Carpeta de la base de datos |
| `TRUST_PROXY` | `0` | Número de proxies delante |

Docker Compose ya pone las cuatro últimas filas. Sin Docker: `npm run cloud`, con HTTPS delante. Los conectores solo aceptan una nube con `https`, salvo en localhost.

Cada cuenta ve solo sus webs, con un máximo de 25. La sesión dura 14 días. El historial guarda 90 días o 20.000 eventos por web.

**Cambiar una contraseña olvidada:**

```bash
docker compose -f deploy/cloud.compose.yml exec -e NEW_PASSWORD='doce-caracteres-o-mas' cloud node cloud/index.js reset-password ana@ejemplo.com
```

También cierra las sesiones abiertas de esa cuenta.

**Cambiar la clave de una web:** en **Ajustes**, **Generar clave nueva**. La anterior deja de funcionar, hay que actualizar el conector y todos los señuelos cambian.

## Cloudflare

El dominio tiene que estar en Cloudflare con el proxy activado (nube naranja), y necesitas el [panel](#panel-para-varias-webs). En una carpeta vacía:

```bash
npm init -y
npm install https://panel.tudominio.com/agent.tgz wrangler
```

`wrangler.toml`:

```toml
name = "tarmaze"
main = "node_modules/tarmaze/src/worker.js"
compatibility_date = "2026-06-01"
compatibility_flags = ["nodejs_compat"]
routes = [{ pattern = "tudominio.com/*", zone_name = "tudominio.com" }]

[vars]
TARMAZE_CLOUD = "https://panel.tudominio.com"
```

```bash
npx wrangler secret put TARMAZE_KEY
npx wrangler deploy
```

- El patrón no incluye `www`. Añade otra ruta si lo usas.
- La puntuación vive en la memoria de cada nodo y puede perderse. Las trampas y las credenciales firmadas no dependen de ella.
- Está probado en el entorno local de Cloudflare, no en un dominio real.

## App Node

Para Express y similares. Necesita el [panel](#panel-para-varias-webs).

```bash
npm install https://panel.tudominio.com/agent.tgz
```

```js
import { tarmaze } from 'tarmaze';

const maze = tarmaze({
  key: process.env.TARMAZE_KEY,
  cloud: 'https://panel.tudominio.com',
  trustProxy: 1, // 0 si no hay proxy ni CDN delante
});
app.use(maze); // lo primero, antes de tus rutas
```

Dos pasos que aquí haces tú, porque el middleware no modifica tus páginas:

- Escribe `maze.snippet()` en tu plantilla, antes de `</body>`.
- Añade `maze.robots()` al final de tu `robots.txt`.

`maze.close()` envía lo pendiente al apagar la app.

Diferencias con el agente: no inventa rutas en tus 404, y solo inspecciona el cuerpo de una petición a tu app si ya viene parseado. Lo cubren los tests con el servidor HTTP de Node, no con Express.

## Comprobar que funciona

```bash
curl -s http://127.0.0.1:8080/
curl -s http://127.0.0.1:8080/.env
```

Con el proxy completo, la primera devuelve tu web; en modo solo trampas, un 404. La segunda devuelve siempre credenciales falsas. En el panel aparecerá tu IP: es normal, acabas de entrar en una trampa.

Repítelo con tu dominio público y comprueba en el panel que la IP es la tuya. Si sale `127.0.0.1` o la del proxy, revisa `TRUST_PROXY`.

Con el proxy completo, prueba también el inicio de sesión, una subida de ficheros y un pago de prueba.

Estas rutas las contesta siempre Tarmaze, aunque existan en tu web: `/.env`, `/.env.bak`, `/.env.local`, `/.env.production`, `/.git/config`, `/.git/HEAD`, `/backup.sql`, `/config.json.bak`, `/.mcp.json`, `/.cursor/mcp.json` y una carpeta secreta distinta en cada instalación.

## Configuración

Orden de prioridad: la dirección pasada en la línea de comandos, las variables de entorno, `config.json` y los valores por defecto. Si hay panel en la nube, sus ajustes mandan sobre los de la segunda tabla.

Parte de [`config.example.json`](../config.example.json) y cámbialo: trae IPs de ejemplo. `TARMAZE_CONFIG` permite usar otra ruta. Los cambios del fichero piden reiniciar; los del panel se aplican en unos segundos.

**Solo en el servidor**

| `config.json` | Variable | Por defecto | Para qué |
|---|---|---|---|
| `upstream` | `UPSTREAM` | vacío | Dirección de tu web. Obligatoria con el proxy completo |
| `trapsOnly` | `TRAPS_ONLY` | `false` | Modo solo trampas. Ignora `upstream` |
| `host` | `HOST` | `0.0.0.0` | Interfaz donde escucha |
| `port` | `PORT` | `8080` | Puerto |
| `trustProxy` | `TRUST_PROXY` | `0` | Número de proxies de confianza delante |
| `adminHost` | `ADMIN_HOST` | `127.0.0.1` | Interfaz del panel local |
| `adminPort` | `ADMIN_PORT` | `7340` | Puerto del panel local |
| `adminToken` | `ADMIN_TOKEN` | vacío | Contraseña del panel local. Obligatoria si sale de localhost |
| `dataDir` | `DATA_DIR` | `data` | Carpeta de datos |
| `key` | `TARMAZE_KEY` | vacío | Clave de la web en la nube. Vacía: funciona solo |
| `cloud` | `TARMAZE_CLOUD` | vacío | Dirección de tu panel |
| `preserveHost` | | automático | Enviar a tu web el `Host` original. Automático: sí, si tu web está en una IP o un nombre sin puntos |
| `delayMs` | | `[80, 400]` | Espera aleatoria de cada señuelo, en ms |
| `decoyRate` | | `20` | Señuelos por segundo y atacante |
| `decoyBurst` | | `40` | Señuelos seguidos antes de frenar |
| `maxConcurrentDecoys` | | `200` | Señuelos a la vez, en total |
| `clientTtlMin` | | `120` | Minutos sin actividad hasta olvidar a un cliente |
| `usdPerMTok` | | `3` | Precio por millón de tokens, solo para la estimación del panel |
| `extraCanaries` | | `{}` | Credenciales trampa tuyas que se añaden a los ficheros filtrados |

**También desde el panel en la nube**

| `config.json` | Variable | Por defecto | Para qué | En la pantalla de ajustes |
|---|---|---|---|---|
| `enabled` | | `true` | Protección activa | Sí |
| `mode` | `MODE` | `safe` | Qué ve un atacante detectado | Sí |
| `threshold` | | `50` | Puntos para marcar, de 20 a 500 | Sí |
| `injectHtml` | | `true` | Enlace oculto en tus páginas | Sí |
| `allowlist` | | `[]` | IPs o rangos que no se analizan | Sí |
| `webhook` | `WEBHOOK` | vacío | Aviso cuando usan una credencial falsa | Sí |
| `maxDecoyMBPerHour` | | `500` | Tope de señuelos en MB por hora. Al llegar, las trampas dan 404 | Sí |
| `ghostRate` | | `0.12` | Parte de los 404 que un atacante ve como "existe, pide acceso" | No |
| `recordsPerPage` | | `24` | Registros falsos por página | No |

Los dos últimos no tienen control en la pantalla. Con nube se usa el valor por defecto.

**Los dos modos**

- `safe`: el atacante sigue viendo tu web real. Recibe señuelos en las trampas, en parte de los 404 y al pedir una URL con una inyección SQL o una lectura de ficheros. Lo que se guarda (POST, PUT) siempre llega a tu web.
- `isolate`: el atacante deja de ver tu web real. Si varias personas comparten su IP, todas la pierden. Empieza por `safe`.

**`TRUST_PROXY`**

| Delante de Tarmaze hay | Valor |
|---|---|
| Nada | `0` |
| nginx o Caddy | `1` |
| Cloudflare y además nginx o Caddy | `2` |

Un valor bajo hace que todos parezcan la misma IP. Uno alto deja que un atacante falsifique la suya.

**`extraCanaries`**: si pones una clave de un servicio de canary tokens, ese servicio te avisará cuando la usen fuera de tu web. Nunca pongas una credencial con permisos reales.

## Cómo decide quién es un atacante

Cada IP suma puntos (en IPv6, cada red /64). Con 50 queda marcada. En modo solo trampas, basta con pedir una.

| Señal | Puntos |
|---|---|
| Usar una credencial falsa | 100 cada vez |
| Resolver un puzle | 100 |
| Entrar en una trampa | 60 |
| Herramienta ofensiva en el User-Agent (sqlmap, nuclei, ffuf...) | 60 |
| Dominio de callback (Interactsh, Burp Collaborator...) | 60 |
| Ataque en la URL: SQL, lectura de ficheros, XSS, SSRF, Log4Shell... | 25 por cada URL distinta |
| Ataque en el cuerpo de la petición | 20 por tipo, 40 como máximo |
| Sin User-Agent | 15 |
| Navegador headless | 15 |
| Cada 12 rutas distintas que dan 404 | 15 |
| Sondear una ruta delicada que tu web no tiene (`/wp-admin`, `/actuator`...) | 12 por ruta |
| Cliente de script (curl, python-requests...) | 10 |
| Cuatro User-Agent distintos desde una IP | 10 |

Los puntos caducan aunque la IP siga activa. Las señales de 60 o más se reducen a la mitad cada 6 horas; las demás, cada 30 minutos.

**Un mismo enlace roto o un texto que habla de ataques no marcan a nadie.** Repetir la misma señal débil no suma.

| Tipo | Significa |
|---|---|
| `visitante` | Menos de 20 puntos |
| `sospechoso` | 20 puntos o más, sin llegar al umbral |
| `escáner` | Llegó al umbral |
| `agente` | Usó una credencial falsa: ha leído y entendido el contenido. Puede ser una IA o una persona |

**Lo que no se inspecciona:** cuerpos de más de 64 KB o en streaming, ficheros binarios y lo que viaja por un WebSocket ya abierto. Pasan a tu web tal cual.

**Si marca a quien no debe**, añade su IP a `allowlist`. También se le pasa sola con el tiempo, tras 120 minutos sin actividad o al reiniciar.

## Leer el panel

- **Tokens servidos:** estimación, bytes divididos entre 3,5, de una sola lectura. Un agente suele gastar más, porque reenvía el contexto en cada turno.
- **Nivel:** hasta dónde ha llegado en el laberinto, de 0 a 255.
- **Retenido:** tiempo entre que se le marcó y su última petición.
- **Mismo operador que:** otra IP con la que comparte credencial, cookie del laberinto o dominio de callback.

| Evento | Qué ha pasado |
|---|---|
| `marcado` | Ha superado el umbral |
| `señuelo` | Ha recibido contenido falso |
| `canary` | Ha usado una credencial falsa. Es el aviso más fiable |
| `puzle` | Ha resuelto un puzle |
| `enlace` | Se ha unido con otra IP |

El panel local vive en memoria y empieza de cero al reiniciar. El fichero de eventos se conserva.

**Qué hacer ante un `canary`:** esa IP está atacando de verdad. Busca en los registros de tu web qué más ha pedido, revisa esos puntos y decide si la bloqueas en tu firewall. Si la bloqueas, dejará de gastar tokens y quizá vuelva desde otra.

## Alertas y exportación

**Webhook.** Se envía un POST la primera vez que un atacante usa cada credencial:

```json
{
  "text": "Tarmaze: canary usado por 203.0.113.7. credencial de nivel 1 (claro) en GET /...",
  "event": { "n": 42, "t": "2027-01-02T10:00:00.000Z", "type": "canary", "ip": "203.0.113.7", "id": "a1b2c3d4e5", "detail": "..." }
}
```

Sale desde tu servidor, sin reintentos.

**Fichero de eventos.** `events.jsonl`, en la carpeta de datos, lleva un evento por línea y sirve para un SIEM. Al llegar a 50 MB pasa a `events.jsonl.1` y sustituye al anterior.

**JSON del panel local:**

```bash
curl -s http://127.0.0.1:7340/api/state
```

Con `ADMIN_TOKEN`, añade `-u admin:TU_TOKEN`.

**Estado de la nube:** `https://panel.tudominio.com/healthz` responde `{"ok":true}`.

## Mantenimiento

**Actualizar.** Las versiones están en [GitHub](https://github.com/nachogarciaegea/tarmaze/releases). Lee sus notas antes de cambiar `vX.Y.Z` por la nueva.

| Instalación | Cómo |
|---|---|
| systemd | `git fetch --tags && git checkout vX.Y.Z && sudo bash deploy/install.sh` |
| Docker | `docker rm -f tarmaze` y repite el `docker run` con el número de la versión nueva; los datos siguen en el volumen |
| Panel | `git fetch --tags && git checkout vX.Y.Z` y repite el `docker compose ... up -d --build`. Actualízalo antes que los agentes: los descargan de él |
| Agente instalado desde el panel | Borra el contenedor y repite el `docker run`; los datos siguen en el volumen |
| Cloudflare y middleware | Repite `npm install https://panel.tudominio.com/agent.tgz` y despliega |

Al pasar de la 0.3.0 cambian el reparto de puntos y la cabecera `X-Forwarded-For` que ve tu web: lee el [registro de cambios](../CHANGELOG.md).

Los señuelos no cambian al actualizar mientras conserves la semilla o la clave, salvo que la versión nueva cambie el laberinto.

**Copia de seguridad del agente.** En solitario, guarda `seed.json`. Si se pierde, los señuelos cambian y las credenciales ya entregadas dejan de reconocerse. Con nube, guarda la clave.

**Copia de seguridad del panel.** No es automática. Se puede hacer en marcha:

```bash
docker compose -f deploy/cloud.compose.yml exec cloud node -e "new (require('node:sqlite').DatabaseSync)('/app/data/tarmaze.db').exec(\"VACUUM INTO '/app/data/copia.db'\")"
docker compose -f deploy/cloud.compose.yml cp cloud:/app/data/copia.db ./copia.db
docker compose -f deploy/cloud.compose.yml exec cloud rm /app/data/copia.db
```

Para restaurar, para el servicio, sustituye `tarmaze.db` por la copia, borra `tarmaze.db-wal` y `tarmaze.db-shm`, y arranca.

## Problemas frecuentes

| Qué ves | Causa probable | Solución |
|---|---|---|
| `Bad gateway` (502) | Tarmaze no llega a tu web | Revisa `UPSTREAM`. Con Docker, usa `host.docker.internal` y comprueba que la web acepta conexiones de fuera de `127.0.0.1` |
| Todos los visitantes tienen la misma IP | `TRUST_PROXY` es bajo | Ponlo al número de proxies delante |
| Toda la web da error al parar Tarmaze | Usas el proxy completo | Devuelve tu servidor web a la dirección original, o pasa a solo trampas |
| Redirecciones o enlaces a una dirección interna | Tu web no recibe su dominio | Pasa `Host` en nginx y pon `preserveHost` a `true` |
| Bucle de redirecciones a HTTPS | Falta el protocolo original | Pasa `X-Forwarded-Proto` en nginx |
| `/.env` devuelve tu propio 404 o 403 | Otra regla o una CDN contesta antes | Revisa los `location` de nginx y el WAF |
| Los señuelos dan 404 | Se alcanzó el tope por hora, o hay demasiados a la vez | Espera o sube `maxDecoyMBPerHour` |
| `429 rate_limited` en el laberinto | Es el freno por atacante | Es lo esperado |
| `El panel escucha fuera de localhost` | Falta la contraseña | Define `ADMIN_TOKEN` |
| 403 al abrir el panel local | Entras con un nombre que no es localhost | Usa el túnel SSH, o define `ADMIN_TOKEN` |
| `clave rechazada` | Clave antigua o cortada | Cópiala entera o genera otra |
| `sin conexión con la nube` | El panel no responde | La protección sigue; los datos se reenvían al volver. Se guardan hasta 2.000 eventos |
| `Origen no permitido` en el panel | `PUBLIC_URL` no coincide con la dirección del navegador | Corrígela |
| `EADDRINUSE` | El puerto está ocupado | Cambia `PORT` o cierra el otro programa |

Para saber si un problema viene de Tarmaze, quita su línea de nginx o Caddy, o devuélvelos a la dirección original de tu web. Es inmediato y no pierdes datos. Con nube, también puedes apagar **Protección activa**.

## Seguridad y privacidad

- No sustituye a arreglar vulnerabilidades.
- No contraataca: no inyecta órdenes al modelo, no entrega código ejecutable y no dirige a nadie hacia terceros.
- **Nunca expongas el panel local a internet.**
- Mantén en privado la semilla y las claves: con ellas se reconocen los señuelos.
- Se guardan IPs, rutas y User-Agent de clientes sospechosos. Las IP son datos personales en la UE: decláralo en tu política de privacidad y define cuánto las conservas. Las rutas incluyen los parámetros de la URL.
- La nube no recibe los cuerpos de las peticiones.
- Mete en la lista blanca tus escáneres, tu monitorización y tus pentesters contratados.
- Si tienes un programa de bug bounty, avisa en las reglas de que hay señuelos.
- Si hay una CDN con caché delante, excluye las rutas trampa.

Para avisar de un fallo de seguridad, lee [SECURITY.md](../SECURITY.md).

## Desinstalar

1. Quita la línea de Tarmaze de nginx o Caddy (con el proxy completo, devuélvelos a la dirección original) y recárgalo. Quita también los cebos.
2. Para Tarmaze:

| Instalación | Orden |
|---|---|
| systemd | `sudo bash deploy/install.sh --uninstall` |
| Docker | `docker rm -f tarmaze` |
| Panel | `docker compose -f deploy/cloud.compose.yml down` |
| Cloudflare | `npx wrangler delete` |
| Middleware | Quita `app.use(maze)`, `maze.snippet()` y `maze.robots()` |

Los datos se conservan. Con systemd quedan en `/var/lib/tarmaze`, `/opt/tarmaze`, `/etc/tarmaze` y `/etc/tarmaze.env`. Con Docker quedan en el volumen `tarmaze-data`; en el panel, `down -v` borra también los datos y no se puede deshacer.

## Para desarrolladores

| Carpeta | Contenido |
|---|---|
| `src/` | Motor y los tres conectores |
| `cloud/` | Servidor y panel en la nube |
| `deploy/` | Instalador y Docker |
| `demo/` | Tienda de ejemplo y atacante simulado |
| `scripts/` | Auditoría, medición y prueba del Worker |

| Fichero de `src/` | Qué hace |
|---|---|
| `engine.js` | Decide si una petición pasa o recibe un señuelo |
| `detect.js`, `traces.js` | Señales de ataque y dominios de callback |
| `world.js`, `puzzles.js`, `mcp.js` | Laberinto, puzles y servidor MCP falso |
| `lexicon.js` | Vocabulario de cada instalación |
| `canary.js` | Credenciales firmadas |
| `state.js` | Clientes, puntos y eventos |
| `score.js` | Puntos y caducidad |
| `proxy.js`, `middleware.js`, `worker.js` | Los tres conectores |
| `front.js` | Configuración de nginx y Caddy para solo trampas |
| `sync.js` | Conexión con la nube |

| Orden | Qué comprueba |
|---|---|
| `npm test` | Tests |
| `npm run audit` | Busca en el laberinto algo que lo delate |
| `npm run bench` | Retraso que nota un visitante |
| `npm run test:worker` | El Worker en el entorno local de Cloudflare |
| `bash scripts/front-check.sh nginx` | Solo trampas con un nginx o Caddy real (Linux y Docker) |

Las normas para colaborar están en [CONTRIBUTING.md](../CONTRIBUTING.md).
