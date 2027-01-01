// Panel. Todo dato (muchos los controla un atacante) entra como texto: aquí no se usa innerHTML.
const app = document.getElementById('app'), tip = document.getElementById('tip');
const nf = new Intl.NumberFormat('es-ES'), n = (x) => nf.format(x);
let me = null, cloud = '', timer = null, view = 0;
const keys = new Map(); // claves recién creadas: solo en memoria, hasta recargar

function h(tag, props, ...kids) {
  const svg = ['svg', 'rect', 'line', 'text', 'g'].includes(tag), e = svg ? document.createElementNS('http://www.w3.org/2000/svg', tag) : document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v); else if (k === 'value' || k === 'checked') e[k] = v; else e.setAttribute(k === 'cls' ? 'class' : k, v === true ? '' : v);
  }
  e.append(...kids.flat(Infinity).filter((x) => x !== null && x !== undefined && x !== false).map((x) => (typeof x === 'number' ? String(x) : x)));
  return e;
}
async function api(method, path, body) {
  let r;
  try { r = await fetch(path, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body && JSON.stringify(body) }); } catch { throw new Error('No hay conexión con el servidor.'); }
  const j = await r.json().catch(() => ({}));
  if (r.status === 401 && me) { me = null; route(); }
  if (!r.ok) throw new Error(j.error || 'Algo ha fallado. Inténtalo otra vez.');
  return j;
}
const ago = (t) => { const s = Math.max(0, (Date.now() - t) / 1000); return s < 90 ? 'ahora' : s < 5400 ? `hace ${Math.round(s / 60)} min` : s < 129600 ? `hace ${Math.round(s / 3600)} h` : `hace ${Math.round(s / 86400)} días`; };
const dur = (ms) => (ms < 1000 ? '–' : ms < 60000 ? `${Math.round(ms / 1000)} s` : ms < 5400000 ? `${Math.round(ms / 60000)} min` : `${Math.round(ms / 3600000)} h`);
const KIND = { proxy: 'Agente', middleware: 'Middleware', worker: 'Cloudflare' };
const table = (cls, heads, rows) => h('div', { cls: 'scroll' }, h('table', { cls }, h('tr', null, heads.map(([t, c]) => h('th', { cls: c, scope: 'col' }, t))), rows));
/** Formulario que bloquea el botón, enseña el error y evita envíos dobles. */
function form(props, kids, submit) {
  const msg = h('p', { cls: 'error', role: 'alert', hidden: true });
  const f = h('form', { ...props, onsubmit: async (ev) => {
    ev.preventDefault(); const b = f.querySelector('[type=submit]'); b.disabled = true; msg.hidden = true;
    try { await submit(Object.fromEntries(new FormData(f)), msg); } catch (e) { msg.className = 'error'; msg.textContent = e.message; msg.hidden = false; }
    b.disabled = false;
  } }, kids, msg);
  return f;
}
const field = (label, hint, input) => h('label', null, label, hint && h('small', null, hint), input);

// ---------- entrada ----------
function auth(signup, creating) {
  const create = signup && creating;
  const f = form({}, [
    h('h2', null, create ? 'Crea tu cuenta' : 'Entra en tu panel'),
    create && field('Empresa', null, h('input', { name: 'org', autocomplete: 'organization' })),
    field('Email', null, h('input', { name: 'email', type: 'email', required: true, autocomplete: 'username' })),
    field('Contraseña', create && 'Al menos 12 caracteres.', h('input', { name: 'password', type: 'password', required: true, minlength: create ? 12 : null, autocomplete: create ? 'new-password' : 'current-password' })),
    h('button', { cls: 'primary', type: 'submit' }, create ? 'Crear cuenta' : 'Entrar'),
    signup && h('button', { type: 'button', cls: 'link', onclick: () => auth(signup, !create) }, create ? 'Ya tengo cuenta' : 'Crear una cuenta'),
  ], async (d) => { await api('POST', create ? '/api/signup' : '/api/login', d); await boot(); });
  app.replaceChildren(h('div', { cls: 'auth' }, h('aside', null, h('span', { cls: 'brand' }, 'honeyAI'),
    h('div', null, h('h1', null, 'Que se gasten el presupuesto en una web que no existe'), h('p', null, 'honeyAI se pone delante de tu web y lleva a los agentes de pentest con IA a un laberinto de señuelos. Tus visitantes no notan nada.')), h('footer')), f));
}

// ---------- webs ----------
const shell = (...kids) => app.replaceChildren(
  h('div', { cls: 'top' }, h('div', null, h('a', { cls: 'brand', href: '#/' }, 'honeyAI'), h('span', null, me.email), h('button', { cls: 'link', onclick: async () => { await api('POST', '/api/logout', {}); keys.clear(); me = null; location.hash = ''; boot(); } }, 'Salir'))),
  h('main', null, kids));

function addSite() {
  const d = h('dialog', { 'aria-labelledby': 'dlg' }, form({}, [
    h('h2', { id: 'dlg' }, 'Añadir una web'),
    field('Nombre', null, h('input', { name: 'name', required: true, maxlength: 80, placeholder: 'Tienda' })),
    field('Dominio', null, h('input', { name: 'domain', required: true, placeholder: 'tienda.com' })),
    h('div', { cls: 'bar-actions' }, h('button', { cls: 'primary', type: 'submit' }, 'Añadir web'), h('button', { type: 'button', onclick: () => d.close() }, 'Cancelar')),
  ], async (v) => { const r = await api('POST', '/api/sites', v); keys.set(r.id, r.key); d.close(); location.hash = `#/web/${r.id}/instalar`; }));
  d.addEventListener('close', () => d.remove()); document.body.append(d); d.showModal();
}
const signal = (s) => (s.connector ? h('span', { cls: `dot ${s.connector.online ? 'on' : ''}` }, s.settings.enabled ? (s.connector.online ? 'Protegida' : `Última señal ${ago(s.connector.seenAt)}`) : 'En pausa') : h('span', { cls: 'dot' }, 'Sin instalar'));

async function sites() {
  const { sites: list } = await api('GET', '/api/sites');
  return () => shell(
    h('div', { cls: 'head' }, h('h1', null, 'Tus webs'), list.length > 0 && h('button', { cls: 'primary', onclick: addSite }, 'Añadir web')),
    list.length ? table('rows', [['Web'], ['Estado'], ['Agentes, 24 h', 'n'], ['Señuelos, 24 h', 'n'], ['Tokens servidos, 24 h', 'n']], list.map((s) => h('tr', null,
      h('td', null, h('a', { href: `#/web/${s.id}${s.connector ? '' : '/instalar'}` }, s.name), h('small', null, s.domain)), h('td', null, signal(s), s.connector && h('small', null, KIND[s.connector.kind])),
      h('td', { cls: 'n' + (s.day.agents ? ' agente' : '') }, n(s.day.agents)), h('td', { cls: 'n' }, n(s.day.decoys)), h('td', { cls: 'n' }, n(s.day.tokens)))))
      : h('div', { cls: 'empty' }, h('h2', null, 'Protege tu primera web'), h('p', null, 'Añádela, elige cómo conectarla y copia un comando.'), h('button', { cls: 'primary', onclick: addSite }, 'Añadir web')));
}

// ---------- detalle ----------
function chart(hours) {
  const W = 720, H = 170, B = 146, max = Math.max(1, ...hours.map((x) => x.tokens)), step = W / hours.length, w = step - 4;
  const hour = (t) => new Date(t).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
  const show = (ev, x) => { const r = ev.target.getBoundingClientRect(); tip.textContent = `${hour(x.at)}  ${n(x.tokens)} tokens, ${n(x.decoys)} señuelos`; tip.hidden = false; tip.style.left = Math.max(8, Math.min(innerWidth - tip.offsetWidth - 8, r.left + r.width / 2 - tip.offsetWidth / 2)) + 'px'; tip.style.top = Math.max(8, r.top - 36) + 'px'; };
  const hide = () => { tip.hidden = true; };
  return h('div', null,
    h('svg', { cls: 'chart', viewBox: `0 0 ${W} ${H}`, preserveAspectRatio: 'none', role: 'img', 'aria-label': `Tokens servidos por hora en las últimas 24 horas. Máximo: ${n(max === 1 ? 0 : max)}` },
      h('line', { cls: 'axis', x1: 0, x2: W, y1: B, y2: B }),
      hours.map((x, i) => { const bh = x.tokens ? Math.max(3, (x.tokens / max) * (B - 8)) : 0; return h('g', null, h('rect', { cls: 'hit', x: i * step, y: 0, width: step, height: B, onpointerenter: (e) => show(e, x), onpointerleave: hide }), h('rect', { cls: 'bar', x: i * step + 2, y: B - bh, width: w, height: bh, rx: 2, 'pointer-events': 'none' })); })),
    h('div', { cls: 'facts hint' }, h('span', null, `Tokens por hora, de ${hour(hours[0].at)} a ahora`)),
    h('details', null, h('summary', null, 'Ver como tabla'), table('', [['Hora'], ['Tokens', 'n'], ['Señuelos', 'n']], hours.filter((x) => x.decoys).map((x) => h('tr', null, h('td', null, hour(x.at)), h('td', { cls: 'n' }, n(x.tokens)), h('td', { cls: 'n' }, n(x.decoys)))))));
}
function activity(s) {
  if (!s.connector) return h('div', { cls: 'empty' }, h('h2', null, 'Aún no hay conexión con esta web'), h('p', null, 'Instala el conector y la actividad aparecerá aquí en unos segundos.'), h('a', { cls: 'btn primary', href: `#/web/${s.id}/instalar` }, 'Instalar'));
  return [
    h('div', { cls: 'sum' }, h('div', null, h('div', { cls: 'big' }, n(s.day.tokens)), h('p', null, 'tokens servidos en señuelos, 24 h (estimados)'),
      h('div', { cls: 'facts' }, h('span', null, h('b', null, n(s.day.agents)), s.day.agents === 1 ? ' agente' : ' agentes'), h('span', null, h('b', null, n(s.day.canaryHits)), s.day.canaryHits === 1 ? ' uso de canary' : ' usos de canary'), h('span', null, h('b', null, n(s.day.requests)), ' peticiones'))), chart(s.hours)),
    h('section', null, h('h2', null, 'Atacantes'), s.attackers.length ? table('', [['Origen'], ['Tipo'], ['Por qué'], ['Nivel', 'n'], ['Tokens', 'n'], ['Retenido', 'n'], ['Visto', 'n']], s.attackers.map((a) => h('tr', null,
      h('td', null, a.ip, a.linked.length > 0 && h('small', null, `Mismo operador que ${a.linked.map((t) => s.attackers.find((x) => x.tag === t)?.ip || t).join(', ')}`)), h('td', { cls: a.kind }, a.kind), h('td', null, a.reasons.join(', ')),
      h('td', { cls: 'n' }, a.depth), h('td', { cls: 'n' }, n(a.tokens)), h('td', { cls: 'n' }, dur(a.heldMs)), h('td', { cls: 'n' }, ago(a.lastAt))))) : h('div', { cls: 'empty' }, 'Nadie ha caído todavía.')),
    h('section', null, h('h2', null, 'Últimos eventos'), s.events.length ? table('mono', [['Hora'], ['Evento'], ['Origen'], ['Detalle']], s.events.map((e) => h('tr', { cls: e.type }, h('td', null, new Date(e.at).toLocaleString('es-ES', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })), h('td', null, e.type), h('td', null, e.ip), h('td', null, e.detail)))) : h('div', { cls: 'empty' }, 'Sin actividad sospechosa.')),
  ];
}

function copy(text) {
  const b = h('button', { type: 'button', onclick: async () => { try { await navigator.clipboard.writeText(text); b.textContent = 'Copiado'; } catch { b.textContent = 'Cópialo a mano'; } setTimeout(() => { b.textContent = 'Copiar'; }, 1600); } }, 'Copiar');
  return h('div', { cls: 'code' }, h('pre', { tabindex: 0 }, text), b);
}
const step = (title, text, code) => h('div', { cls: 'step' }, h('h2', null, title), text && h('p', null, text), code && copy(code));
let method = 'traps';
function install(s) {
  const key = keys.get(s.id), K = key || 'TU_CLAVE', host = s.domain;
  const run = (arg) => `docker run -d --name honeyai --restart unless-stopped \\\n  --add-host host.docker.internal:host-gateway \\\n  -p 127.0.0.1:8080:8080 -v honeyai:/data -w /data \\\n  -e HONEYAI_KEY=${K} \\\n  -e HONEYAI_CLOUD=${cloud} \\\n  -e DATA_DIR=/data -e TRUST_PROXY=1 \\\n  node:24-alpine npx -y ${cloud}/agent.tgz ${arg}`;
  const METHODS = {
    traps: ['Solo trampas (recomendado)', 'Tu nginx o Caddy sigue sirviendo la web. Si honeyAI falla, tus visitantes no lo notan.', () => [
      step('1. Arranca honeyAI en tu servidor', 'Necesita Docker.', run('--traps')),
      step('2. Genera la configuración', 'Para Caddy, cambia nginx por caddy en los dos sitios.', `sudo mkdir -p /etc/honeyai\ndocker exec honeyai npx -y ${cloud}/agent.tgz config nginx | sudo tee /etc/honeyai/nginx.conf`),
      step('3. Inclúyela en tu servidor web y recárgalo', 'Dentro del server { } de tu web. Con Caddy, dentro del bloque de tu web: import /etc/honeyai/caddy.conf', 'include /etc/honeyai/nginx.conf;'),
      step('4. Pon los cebos', 'Las primeras líneas de ese fichero dicen qué añadir a tu robots.txt y a tus páginas.')]],
    proxy: ['Proxy completo', 'Detecta más, pero toda la web pasa por honeyAI: si se para, la web también.', () => [
      step('1. Arranca el agente junto a tu web', 'Cambia el puerto 3000 por el de tu web. Necesita Docker.', run('http://host.docker.internal:3000')),
      step('Sin Docker, con Node 22 o superior', 'En PowerShell:', `$env:HONEYAI_KEY="${K}"; $env:HONEYAI_CLOUD="${cloud}"; $env:TRUST_PROXY="1"; npx -y ${cloud}/agent.tgz http://127.0.0.1:3000`),
      step('2. Apunta tu dominio al agente', 'Cambia el destino en tu servidor TLS. Con Caddy:', `${host} {\n    reverse_proxy 127.0.0.1:8080\n}`),
      step('Con nginx', null, `location / {\n    proxy_pass http://127.0.0.1:8080;\n    proxy_http_version 1.1;\n    proxy_set_header Host $host;\n    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;\n    proxy_set_header X-Forwarded-Proto $scheme;\n    proxy_set_header Upgrade $http_upgrade;\n    proxy_set_header Connection $http_connection;\n}`),
      step('3. Cierra la otra puerta', 'El puerto original de tu web no debe quedar abierto a internet, o se saltarán honeyAI.')]],
    worker: ['Interceptor en Cloudflare', 'Como un WAF, sin tocar el servidor. El dominio debe estar en Cloudflare.', () => [
      step('1. Crea el Worker', 'En una carpeta vacía:', `npm init -y\nnpm install ${cloud}/agent.tgz wrangler`),
      step('2. Guarda esto como wrangler.toml', 'La ruta hace que todo el tráfico del dominio pase por él. Si falla, Cloudflare deja pasar las visitas.', `name = "honeyai"\nmain = "node_modules/honeyai/src/worker.js"\ncompatibility_date = "2026-06-01"\ncompatibility_flags = ["nodejs_compat"]\nroutes = [{ pattern = "${host}/*", zone_name = "${host.split(':')[0].split('.').slice(-2).join('.')}" }]\n\n[vars]\nHONEYAI_CLOUD = "${cloud}"`),
      step('3. Guarda la clave y publica', key ? `Cuando la pida, pega tu clave: ${key}` : 'Cuando la pida, pega tu clave.', 'npx wrangler secret put HONEYAI_KEY\nnpx wrangler deploy')]],
    middleware: ['Interceptor en tu app Node', 'Express y similares. Dos líneas de código.', () => [
      step('1. Instala', null, `npm install ${cloud}/agent.tgz`),
      step('2. Ponlo antes de tus rutas', 'Pon trustProxy a 1 si tienes un proxy o una CDN delante.', `import { honeyai } from 'honeyai';\n\nconst honey = honeyai({\n  key: process.env.HONEYAI_KEY,\n  cloud: '${cloud}',\n  trustProxy: 1,\n});\napp.use(honey);`),
      step('3. Pon la clave en tu entorno', null, `HONEYAI_KEY=${K}`),
      step('4. Añade el cebo a tu plantilla', 'Justo antes de </body>. Es invisible para las personas. Este modo no cambia tus páginas por su cuenta.', 'honey.snippet()')]],
  };
  const body = h('div'), pick = h('div', { cls: 'pick' });
  const draw = () => {
    pick.replaceChildren(...Object.entries(METHODS).map(([id, [t, d]]) => h('button', { type: 'button', 'aria-pressed': String(id === method), onclick: () => { method = id; draw(); } }, t, h('small', null, d))));
    body.replaceChildren(...METHODS[method][2](), h('p', { cls: 'hint' }, 'Al conectar, la web aparecerá como protegida en unos segundos.'));
  };
  draw();
  return [key ? h('div', { cls: 'key' }, h('h2', null, 'Guarda tu clave ahora'), h('p', null, 'Solo se muestra esta vez. Ya está puesta en los comandos de abajo.'), copy(key))
    : h('div', { cls: 'key' }, h('h2', null, 'La clave no se puede volver a ver'), h('p', null, 'Usa la que guardaste en lugar de TU_CLAVE. Si la has perdido, genera otra: la anterior dejará de funcionar y cambiarán los señuelos.'), h('button', { onclick: () => rotate(s) }, 'Generar clave nueva')),
  h('div', { cls: 'install' }, pick, body)];
}
async function rotate(s) {
  if (s.connector && !confirm(`La clave actual de ${s.name} dejará de funcionar. ¿Generar otra?`)) return;
  try { keys.set(s.id, (await api('POST', `/api/sites/${s.id}/key`, {})).key); route(); } catch (e) { alert(e.message); }
}

function settings(s) {
  const c = s.settings;
  const check = (name, label, hint) => h('label', { cls: 'check' }, h('input', { type: 'checkbox', name, checked: c[name] }), h('span', null, label, h('small', null, hint)));
  return [form({ cls: 'settings' }, [
    check('enabled', 'Protección activa', 'Si la apagas, todo el tráfico pasa directo a tu web.'),
    field('Nombre', null, h('input', { name: 'name', value: s.name, required: true, maxlength: 80 })),
    field('Dominio', null, h('input', { name: 'domain', value: s.domain, required: true })),
    field('Qué ve un atacante detectado', null, (() => { const e = h('select', { name: 'mode' }, h('option', { value: 'safe' }, 'Señuelos, y también la web real (recomendado)'), h('option', { value: 'isolate' }, 'Solo señuelos')); e.value = c.mode; return e; })()),
    field('Puntos para dar a alguien por atacante', 'Menos puntos detecta antes, con más riesgo de equivocarse. Recomendado: 50.', h('input', { name: 'threshold', type: 'number', min: 20, max: 500, value: c.threshold, required: true })),
    check('injectHtml', 'Poner el cebo oculto en el HTML', 'Un enlace invisible para personas. No afecta al modo app Node.'),
    field('Lista blanca', 'IPs o rangos que no se analizan, uno por línea: tus escáneres, monitorización, pentesters.', h('textarea', { name: 'allowlist', value: c.allowlist.join('\n'), spellcheck: 'false' })),
    field('Webhook de alertas', 'Recibe un POST cada vez que alguien usa una credencial canary. Lo envía el conector desde tu servidor.', h('input', { name: 'webhook', type: 'url', value: c.webhook, placeholder: 'https://' })),
    field('Tope de señuelos, en MB por hora', 'Al llegar, las trampas responden 404 hasta la hora siguiente.', h('input', { name: 'maxDecoyMBPerHour', type: 'number', min: 0, max: 1000000, value: c.maxDecoyMBPerHour, required: true })),
    h('div', { cls: 'bar-actions' }, h('button', { cls: 'primary', type: 'submit' }, 'Guardar cambios')),
  ], async (v, msg) => {
    await api('PATCH', `/api/sites/${s.id}`, { name: v.name, domain: v.domain, settings: { enabled: 'enabled' in v, injectHtml: 'injectHtml' in v, mode: v.mode, threshold: Number(v.threshold), maxDecoyMBPerHour: Number(v.maxDecoyMBPerHour), webhook: v.webhook.trim(), allowlist: v.allowlist.split(/\s+/).filter(Boolean) } });
    msg.className = 'ok'; msg.textContent = 'Guardado. El conector lo aplica en unos segundos.'; msg.hidden = false;
  }),
  h('section', { cls: 'settings' }, h('h2', null, 'Clave y borrado'), h('p', { cls: 'hint' }, 'Al eliminar la web se borra su historial y el conector deja de sincronizar.'), h('div', { cls: 'bar-actions' }, h('button', { onclick: async () => { await rotate(s); if (keys.has(s.id)) location.hash = `#/web/${s.id}/instalar`; } }, 'Generar clave nueva'),
    h('button', { cls: 'danger', onclick: async () => { if (!confirm(`¿Eliminar ${s.name} y todo su historial? No se puede deshacer.`)) return; try { await api('DELETE', `/api/sites/${s.id}`, {}); location.hash = '#/'; } catch (e) { alert(e.message); } } }, 'Eliminar web')))];
}

async function site(id, tab) {
  const s = await api('GET', `/api/sites/${id}`), t = ['instalar', 'ajustes'].includes(tab) ? tab : '';
  return () => shell(h('div', { cls: 'head' }, h('div', null, h('h1', null, s.name), h('p', null, s.domain)), signal(s)),
    h('nav', { cls: 'tabs', 'aria-label': 'Secciones' }, [['', 'Actividad'], ['instalar', 'Instalar'], ['ajustes', 'Ajustes']].map(([k, l]) => h('a', { href: `#/web/${id}${k && '/' + k}`, 'aria-current': k === t ? 'page' : null }, l))),
    t === 'instalar' ? install(s) : t === 'ajustes' ? settings(s) : activity(s));
}

async function route(refresh) {
  clearTimeout(timer); const v = ++view; tip.hidden = true;
  if (!me) return boot();
  const [, a, id, tab] = location.hash.split('/');
  const live = !(a === 'web' && ['instalar', 'ajustes'].includes(tab));
  try {
    const paint = await (a === 'web' && id ? site(id, tab) : sites());
    if (v !== view) return;
    const open = refresh && document.querySelector('details')?.open, busy = refresh && (document.querySelector('dialog') || String(getSelection()));
    if (!busy) { const y = scrollY; paint(); if (open) { const d = document.querySelector('details'); if (d) d.open = true; } if (refresh) scrollTo(0, y); else scrollTo(0, 0); }
  } catch (e) { if (v !== view || !me) return; if (!refresh) shell(h('div', { cls: 'empty' }, h('h2', null, 'No se ha podido cargar'), h('p', null, e.message), h('button', { onclick: () => route() }, 'Reintentar'))); }
  if (live) timer = setTimeout(() => route(true), 5000);
}
async function boot() {
  try { const r = await api('GET', '/api/me'); me = r.user; cloud = r.cloud; if (me) route(); else auth(r.signup, r.signup); }
  catch (e) { app.replaceChildren(h('main', null, h('div', { cls: 'empty' }, h('h2', null, 'El panel no responde'), h('p', null, e.message), h('button', { onclick: boot }, 'Reintentar')))); }
}
addEventListener('hashchange', () => route());
boot();
