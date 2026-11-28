export function renderNginx(opts: { publicUrl: string; upstreamPort?: number }): string {
  const host = new URL(opts.publicUrl).hostname;
  const port = opts.upstreamPort ?? 8080;
  return `server {
  listen 80;
  server_name ${host};
  return 301 https://$host$request_uri;
}

server {
  listen 443 ssl;
  http2 on;
  server_name ${host};

  # certbot manages ssl_certificate / ssl_certificate_key here.

  location / {
    proxy_pass http://127.0.0.1:${port};
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_read_timeout 3600s;
    proxy_buffering off;
  }
}
`;
}

export function renderCloudflared(opts: { publicUrl: string }): string {
  const host = new URL(opts.publicUrl).hostname;
  return `# Cloudflare Tunnel: no inbound ports; the hub binds 127.0.0.1.
tunnel: <TUNNEL_TOKEN>
ingress:
  - hostname: ${host}
    service: http://127.0.0.1:8080
  - service: http_status:404
`;
}
