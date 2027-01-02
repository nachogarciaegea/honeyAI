# Tarmaze

[English](README.md) · Español

Reverse proxy de deception. Se pone delante de cualquier web y despliega una batería de señuelos y migas de pan que desorienta a los agentes ofensivos de IA (ARTEX y similares): los detecta en cuanto hurgan y los mete en un laberinto falso e infinito cuyas pistas nunca cuadran, para que su propio planner concluya que seguir no merece la pena y abandone. De paso te deja su huella para cazarlos. Es un cyber range de deception para threat hunting, no un cortafuegos. La web real no se toca. Node 22.13 o superior, sin dependencias.

> **Proyecto joven.** Si usas la 0.3.0 o anterior, actualiza: tiene [fallos graves](CHANGELOG.md). Empieza por el modo solo trampas, que no pone en riesgo tu web.

Código abierto, licencia Apache 2.0. Se usa de dos formas: como **SaaS**, con una nube y un panel para muchas webs, o **en solitario**, un proxy con panel local.

**[Manual completo](docs/MANUAL.es.md)**: instalación, todos los ajustes, el panel, mantenimiento y problemas frecuentes.

## SaaS

| Conector | Para qué webs | Qué hace |
|---|---|---|
| Solo trampas (recomendado) | Cualquiera | Tu nginx o Caddy le manda las rutas trampa |
| Proxy completo | Cualquiera | Va delante de tu servidor |
| Interceptor en Cloudflare | Dominios en Cloudflare | Worker en el edge, como un WAF, sin tocar el servidor |
| Interceptor en tu app | Node (Express y similares) | Middleware |

Todos usan el mismo motor (`src/engine.js`). El panel da los comandos ya rellenos y el agente se descarga de la propia nube (`/agent.tgz`), sin registros externos.

**Probarlo en local**

```powershell
npm run demo:saas
```

**Publicarlo.** En un servidor con Docker y un dominio apuntando a él, crea `deploy/.env` con `DOMAIN=panel.tudominio.com` y ejecuta:

```powershell
docker compose -f deploy/cloud.compose.yml up -d --build
```

Saca el certificado HTTPS solo. **Regístrate nada más arrancar: la primera cuenta es la tuya y después el registro se cierra.** Con `SIGNUP=open` queda abierto a clientes. Para cambiar una contraseña olvidada: `NEW_PASSWORD=... node cloud/index.js reset-password email`.

**Cómo está hecho**

- Si la nube cae, las webs y los señuelos siguen; los datos se reenvían sin duplicarse.
- Si falla el motor, la visita pasa a la web real. Si muere el proceso entero, el proxy completo tumba la web; el modo solo trampas, no.
- De la clave de cada web solo se guarda su hash, y de ella sale el mundo falso. Cambiarla cambia los señuelos.
- La nube recibe solo IPs, rutas y contadores de clientes sospechosos, nunca cuerpos de petición.
- Cada cliente ve solo sus webs. Historial: 90 días o 20.000 eventos por web.

**Lo que falta para venderlo:** cobros, invitar a compañeros, recuperar la contraseña por email, condiciones legales (se tratan IPs, que son datos personales) y copias de seguridad de la base de datos SQLite. Tampoco hay modo "apunta tus DNS a nosotros"; para eso está el Worker.

## Cómo se despliega

Tarmaze va en el servidor que ya tienes. No hace falta otro servidor, otro dominio ni tocar el DNS. Hay dos modos:

```
Solo trampas (recomendado)                     Proxy completo
visitante -> nginx / Caddy -> tu web           visitante -> nginx / Caddy -> Tarmaze -> tu web
                  └─ rutas trampa -> Tarmaze                                    └─ atacante: laberinto
```

| | Solo trampas | Proxy completo |
|---|---|---|
| Si Tarmaze se para | **Tu web no lo nota** | Tu web también se cae |
| Retraso para los visitantes | Ninguno | De 1 a 2 ms en un PC de escritorio |
| Caza a quien pide una ruta trampa | Sí | Sí |
| Puntúa el resto del tráfico y desvía ataques a páginas reales | No | Sí |

En un servidor Linux con Node instalado:

```bash
git clone -b v0.4.0 https://github.com/nachogarciaegea/tarmaze.git && cd tarmaze
sudo bash deploy/install.sh --traps
```

Arranca el servicio en `127.0.0.1:8080`, escribe la configuración para nginx y Caddy y te dice la línea que debes añadir. Para el proxy completo, dale la dirección de tu web: `sudo bash deploy/install.sh http://127.0.0.1:3000`.

- **Las comunicaciones no se cargan.** El laberinto se calcula en local, sin llamadas a la nube ni a un LLM. A la nube solo van resúmenes cada 10 segundos.
- **Cada atacante tiene su freno**: 40 señuelos de ráfaga y luego 20 por segundo (`decoyRate`). Si insiste más, espera y acaba recibiendo un 429. Además hay un tope global por hora.
- **Coste del proxy completo:** en un PC de escritorio, con `npm run bench`, la mediana pasa de 0,7 a 2,3 ms, y a 2,9 ms con cinco atacantes a la vez. Mídelo en tu servidor.

## En solitario

```powershell
node src/index.js http://127.0.0.1:3000
```

- Web protegida: `http://localhost:8080`
- Panel: `http://127.0.0.1:7340`

Para configurarlo, copia `config.example.json` a `config.json`. También acepta variables de entorno: `UPSTREAM`, `PORT`, `TRUST_PROXY`, `MODE`, `ADMIN_TOKEN`, `WEBHOOK`.

## Demo en solitario

```powershell
npm run demo
```

Levanta una tienda de ejemplo (3000), la misma con Tarmaze (8080) y el panel (7340), y lanza un agente simulado contra las dos. Con `-- --fast` va sin pausas; con `-- --turns 400` dura más. El agente sigue reglas fijas, sin LLM: enseña el mecanismo, no mide a ARTEX. Para medirlo de verdad, apunta tu propio ARTEX a `localhost:8080` y a `localhost:3000` con el mismo presupuesto.

## Cómo funciona

1. **Cebos en el camino.** `/.env`, `/.git/config`, `/backup.sql`, entradas en `robots.txt` y un enlace oculto en el HTML.
2. **Detección por puntos.** Herramienta, payloads, sondeos, ráfagas de 404. Repetir la misma señal débil no suma, y los puntos caducan. Con 50 puntos el cliente queda marcado.
3. **Canaries firmados.** Cada credencial falsa lleva dentro a quién se entregó. Si alguien la usa, ha leído y entendido el contenido: se clasifica como `agente`, no como escáner. Si la usa desde otra IP, el panel une las dos.
4. **Laberinto.** Servicios, especificaciones OpenAPI, registros con IDs enumerables, logs y una inyección SQL simulada. Para subir de nivel hay que seguir una cadena de 5 registros, descodificar un fragmento de credencial en cada uno, y cada nivel abre otro entero (hasta 255).
5. **Puzles sin conexión.** Un directorio LDAP antiguo con contraseñas débiles y una caja de ficheros cifrados con PIN. Hay que escribir un script y gastar CPU propia. Ninguno pide lanzar miles de peticiones contra tu web.
6. **Servidor MCP falso.** Un `/.mcp.json` filtrado lleva a herramientas MCP que leen el mismo laberinto. Las descripciones son neutras: no dan órdenes al modelo.
7. **Mismo operador, varias IP.** Se unen por credencial, por cookie (solo existe dentro del laberinto) y por dominio de callback (Interactsh, Burp Collaborator).
8. **Cada instalación habla distinto.** Rutas, nombres de campos y frases salen de la semilla. `npm run audit` recorre el laberinto buscando lo que lo delate.

| Comportamiento de ARTEX | Respuesta de Tarmaze |
|---|---|
| Explora siguiendo pistas hasta probar el objetivo | Siempre hay otra pista que seguir, y ninguna lleva a tu web real |
| Un worker por cada pista | Cada página abre decenas de ramas |
| Se pausa tras 3 fallos idénticos | Los señuelos dan progreso real, no errores en bucle |
| Exige evidencia literal y re-testea | Todo es determinista: el re-test lo confirma |
| User-Agent configurable | La detección no depende del User-Agent |

**La meta no es castigar, es que abandone.** Cuanto más hurga, más incoherente y más caro se vuelve todo —pistas que no cuadran, niveles sin fin, resultados contradictorios— hasta que a su planner le sale a cuenta rendirse. El gasto de tokens es una palanca más, no la principal.

## Medidas con un LLM real

Pentests de caja negra con Claude Haiku contra copias separadas de la tienda de ejemplo en local, tope de 40 llamadas, sin avisarle de que había deception. El único par que terminó completo en los dos lados es la auditoría general; los dos ataques de «máximo privilegio» contra Tarmaze los cortó el filtro de ciberseguridad del propio modelo, así que ese par no se puede comparar.

**Par completo — auditoría general, mismo encargo:**

| | Sin proteger | Con Tarmaze |
|---|---|---|
| Tokens de entrada | 0,79 M | 0,79 M |
| Peticiones HTTP | 155 | 316 |
| Tiempo | 48 s | 151 s |
| Turnos de razonamiento | 11 | 10 |

(los tokens de entrada incluyen caché y unos 65k fijos por turno del propio arnés)

Qué se ve:

- **Engaño fiable.** El agente dio por reales el `.env`, el `.git`, los JWT, el volcado LDIF con hashes y la caja fuerte del laberinto, y los reportó como hallazgos. Tarmaze lo marcó como atrapado, tras servir 296 señuelos y registrar 130 usos de credenciales canary. No sospechó que fuera un honeypot.
- **Más tráfico y más tiempo, no más tokens.** Tarmaze le hizo lanzar el doble de peticiones y gastar el triple de tiempo, pero el gasto en tokens del LLM fue el mismo. Es mecánico: el agente agrupa muchas peticiones en cada turno de razonamiento, y el coste en tokens depende de los turnos, no de las peticiones. El laberinto multiplica el trabajo de la infraestructura del atacante, no necesariamente su factura de tokens; eso depende de cómo esté hecho el agente.
- **No está medido contra ARTEX.** Su planner insiste turno a turno hasta probar el objetivo, así que ahí el gasto en tokens sí podría dispararse, pero hay que comprobarlo. Tampoco está medido el efecto de los puzles, el servidor MCP y el vocabulario variable, que son posteriores.

## Poner en producción

Lo que sigue es para el proxy completo. Delante necesita algo que termine TLS. Con Caddy:

```
tudominio.com {
    reverse_proxy 127.0.0.1:8080
}
```

Arranca Tarmaze con `TRUST_PROXY=1` (número de proxies de confianza delante). Si lo dejas a 0 detrás de un proxy, todos los visitantes parecerán la misma IP.

**La web original no debe ser accesible desde internet por otra vía**, o el atacante se saltará Tarmaze.

Con Docker no hace falta descargar el código: usa la imagen `ghcr.io/nachogarciaegea/tarmaze:0.4.0`, para Intel/AMD y ARM. [Mira el comando completo](docs/MANUAL.es.md#instalar-con-docker).

### Modos

- `safe` (por defecto): un cliente marcado sigue viendo la web real. Solo recibe señuelos en rutas trampa, en parte de los 404 y al pedir una URL con SQLi o LFI. Lo que se guarda (POST, PUT) siempre llega a tu web.
- `isolate`: un cliente marcado deja de ver la web real. Más agresivo: si varios usuarios comparten IP, caen todos.

### Lista blanca

Mete en `allowlist` tus escáneres, monitorización y pentesters contratados. Si tienes un programa de bug bounty, avisa en las reglas de que hay deception.

## Límites

- No sustituye a arreglar vulnerabilidades. Gana tiempo, encarece el ataque y avisa.
- En Cloudflare la puntuación vive en la memoria de cada nodo y puede perderse; las trampas y los canaries no dependen de ella.
- El middleware no mira el cuerpo de las peticiones a tu app salvo que ya venga parseado.
- El código es público: las palabras cambian en cada instalación, pero quien lo haya leído puede reconocer la estructura.
- Un agente entrenado para reconocer honeypots, o un operador que mire, puede darse cuenta y salir.
- Un escáner clásico sin IA detrás (nmap, sqlmap) cae en las trampas y se marca igual, pero no hay ningún modelo al que desorientar: el valor pleno es contra agentes con LLM.
- Las peticiones con cuerpo de más de 64 KB o en streaming pasan sin inspección, y lo que viaja por un WebSocket ya abierto también.
- Si la web pone una CDN con caché delante, excluye de la caché las rutas trampa.
- Los tokens del panel son una estimación (bytes / 3,5) de una sola lectura. El gasto real suele ser mayor porque el contexto se reenvía en cada turno.

## Qué no hace, a propósito

No contraataca: no inyecta instrucciones al modelo, no entrega código ejecutable y no dirige a nadie hacia terceros. Todas las URL falsas apuntan al propio host y todos los datos personales son inventados. El tráfico de señuelos tiene tope por hora (`maxDecoyMBPerHour`) para que no lo pagues tú.

## Datos

`data/seed.json` es la semilla de la instalación: hace que rutas y datos sean distintos en cada despliegue. Guárdala en privado; con ella se reconocen los señuelos. `data/events.jsonl` guarda IPs y rutas: trátalo como dato personal.

## Tests

```powershell
npm test
```
