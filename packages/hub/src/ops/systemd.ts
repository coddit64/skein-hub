export function renderHubUnit(opts: {
  execPath: string;
  envFile: string;
  stateDir: string;
}): string {
  return `[Unit]
Description=Skein hub
After=network.target

[Service]
Type=simple
User=skein
Group=skein
EnvironmentFile=${opts.envFile}
ExecStart=${opts.execPath} serve
WorkingDirectory=${opts.stateDir}
StateDirectory=skein
Restart=on-failure
RestartSec=5
NoNewPrivileges=true
ProtectSystem=strict
PrivateTmp=true
ReadWritePaths=${opts.stateDir}

[Install]
WantedBy=multi-user.target
`;
}
