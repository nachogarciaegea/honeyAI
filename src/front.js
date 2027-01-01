// Modo "solo trampas": tu servidor web sigue sirviendo la web y solo manda aquí las rutas trampa.
// Genera ese trozo de configuración para nginx o Caddy. Si honeyAI se cae, la web no lo nota.
//   honeyai config nginx
export function frontConfig(kind, world, port = 8080) {
  const baits = [...world.bait.keys()], { P } = world, to = `127.0.0.1:${port}`;
  const lines = (s) => s.trim().split('\n').map((l) => `#   ${l}`).join('\n');
  const head = (how) => `# honeyAI, modo "solo trampas" / traps only. ${how}
#
# 1. Añade a tu robots.txt / add to your robots.txt:
${lines(world.robots)}
#
# 2. Pon esto en tus páginas, antes de </body> (es invisible) / put this in your pages, before </body>:
${lines(world.snippet)}
`;
  if (kind === 'nginx') {
    const block = (m) => `location ${m} {
    proxy_pass http://${to};
    proxy_http_version 1.1;
    proxy_set_header Connection "";
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_connect_timeout 1s;
    proxy_read_timeout 15s;
    error_page 502 504 = @honeyai_down;
}`;
    return head('Dentro de tu server { } / inside your server { }:  include /etc/honeyai/nginx.conf;') + '\n'
      + [...baits.map((b) => `= ${b}`), `= ${P}`, `^~ ${P}/`].map(block).join('\n') + '\nlocation @honeyai_down { return 404; }\n';
  }
  if (kind === 'caddy') {
    return head('Dentro del bloque de tu web / inside your site block:  import /etc/honeyai/caddy.conf') + `
@honeyai path ${[...baits, P, `${P}/*`].join(' ')}
handle @honeyai {
    reverse_proxy ${to} {
        transport http {
            dial_timeout 1s
        }
    }
}
`;
  }
  throw new Error('Uso: honeyai config nginx | caddy');
}
