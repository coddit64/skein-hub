#!/usr/bin/env node
import { homedir } from 'node:os';
import { dirname } from 'node:path';
import { Command } from 'commander';
import { createClaudeAdapter } from './adapters/claude.js';
import { createOpenCodeAdapter } from './adapters/opencode.js';
import { createPiAdapter } from './adapters/pi.js';
import { readConfig } from './config.js';
import { runAskUser } from './commands/ask-user.js';
import { runAsk, runFanout, runHosts } from './commands/delegation.js';
import {
  runArtifactList,
  runArtifactPull,
  runArtifactUpload,
} from './commands/artifacts.js';
import { runDaemon } from './commands/daemon.js';
import { runJoin } from './commands/join.js';
import { runLogin } from './commands/login.js';
import { runLogout } from './commands/logout.js';
import { consolePrompt, runSetup } from './commands/setup.js';
import { runStatus } from './commands/status.js';
import { runUpdate, serviceRestartCommand } from './commands/update.js';
import { installService, resolveServiceExecutable, uninstallService } from './service.js';
import { resolveConfigPath } from './config.js';
import { getVersion } from './version.js';

const program = new Command()
  .name('skein')
  .version(getVersion())
  .description('Skein agent fleet control plane');

program
  .command('join')
  .option('--hub <url>', 'hub base URL (defaults to the baked/installed URL)')
  .requiredOption('--code <code>', 'join code from the portal')
  .option('--name <name>', 'host name')
  .action(async (opts: { hub: string; code: string; name?: string }) => {
    const { hostId } = await runJoin({ hubUrl: opts.hub, code: opts.code, name: opts.name });
    console.log(`joined ${hostId}; next: skein setup, then skein daemon`);
  });

program
  .command('status')
  .action(async () => {
    console.log(await runStatus());
  });

program
  .command('update')
  .description('update the installed Skein binaries from the hub')
  .option('--check', 'report whether an update is available')
  .option('--restart', 'restart the daemon service after updating')
  .option('--prefix <dir>', 'install prefix (defaults to the running install)')
  .option('--hub <url>', 'hub base URL')
  .option('--ring <ring>', 'release ring: stable or beta', 'stable')
  .action(
    async (opts: {
      check?: boolean;
      restart?: boolean;
      prefix?: string;
      hub?: string;
      ring?: string;
    }) => {
      if (opts.ring !== 'stable' && opts.ring !== 'beta') {
        throw new Error('--ring must be stable or beta');
      }
      const result = await runUpdate({
        check: opts.check,
        restart: opts.restart,
        prefix: opts.prefix,
        hubUrl: opts.hub,
        ring: opts.ring,
      });
      if (opts.check) {
        console.log(
          result.updated
            ? `update available: ${result.currentVersion} → ${result.latestVersion}`
            : `already up to date (${result.currentVersion})`,
        );
        return;
      }
      if (!result.updated) {
        console.log(`already up to date (${result.currentVersion})`);
        return;
      }
      console.log(`updated ${result.currentVersion} → ${result.latestVersion}`);
      const restart = serviceRestartCommand(process.platform);
      if (result.restarted) {
        console.log('restarted skein-daemon');
      } else if (opts.restart) {
        console.log(`could not restart the daemon; run: ${restart}`);
      } else {
        console.log(`restart to apply: ${restart}`);
      }
    },
  );

program
  .command('daemon')
  .action(async () => {
    await runDaemon();
  });

program
  .command('ask-user [question...]')
  .description('ask the human a question from inside a running task')
  .action(async (question: string[]) => {
    console.log(await runAskUser({ argv: question }));
  });

program
  .command('login')
  .option('--hub <url>', 'hub base URL')
  .option('--code <code>', 'pair with a join code instead of the device flow')
  .option('--name <name>', 'host name')
  .option('--force', 'replace an existing login')
  .action(async (opts: { hub?: string; code?: string; name?: string; force?: boolean }) => {
    const { hostId } = await runLogin(opts);
    console.log(`host ${hostId} ready; next: skein setup, then skein install-service`);
  });

program
  .command('logout')
  .option('--force', 'clear local state even if the hub is unreachable')
  .option('--purge', 'also remove local configuration and workspaces')
  .action(async (opts: { force?: boolean; purge?: boolean }) => {
    await runLogout(opts);
  });

program
  .command('install-service')
  .option('--no-start', 'write the unit without starting it')
  .action((opts: { start?: boolean }) => {
    const homeDir = process.env.HOME ?? homedir();
    const argv1 = process.argv[1] ?? process.execPath;
    const { execPath } = resolveServiceExecutable({ argv1 });
    const unit = installService({
      homeDir,
      execPath,
      configPath: resolveConfigPath(),
      nodeDir: dirname(process.execPath),
      noStart: opts.start === false,
    });
    console.log(`installed ${unit}`);
  });

program
  .command('uninstall')
  .option('--purge', 'also remove local configuration')
  .action((opts: { purge?: boolean }) => {
    uninstallService({ homeDir: process.env.HOME ?? homedir(), purge: opts.purge });
    console.log('uninstalled skein daemon service');
  });

program
  .command('hosts')
  .option('--json', 'print JSON')
  .action(async (opts: { json?: boolean }) => {
    console.log(await runHosts({ json: opts.json }));
  });

program
  .command('ask <prompt...>')
  .requiredOption('--host <name>', 'target host name')
  .option('--agent <id>', 'target agent')
  .option('--project <path>', 'target project')
  .option('--attach <path>', 'file to upload and share (repeatable)', (value, previous: string[]) => [...previous, value], [])
  .action(
    async (
      prompt: string[],
      opts: { host: string; agent?: string; project?: string; attach?: string[] },
    ) => {
      console.log(
        await runAsk({
          targetHost: opts.host,
          agent: opts.agent,
          project: opts.project,
          prompt: prompt.join(' '),
          attachments: opts.attach,
        }),
      );
    },
  );

program
  .command('fanout')
  .requiredOption('--targets <list>', 'host[:agent],host[:agent]')
  .option('--project <path>', 'target project')
  .requiredOption('--prompt <text>', 'prompt')
  .action(async (opts: { targets: string; project?: string; prompt: string }) => {
    console.log(
      await runFanout({
        targets: opts.targets,
        project: opts.project,
        prompt: opts.prompt,
      }),
    );
  });

const artifact = program.command('artifact').description('share files through the hub');

artifact
  .command('upload <path>')
  .option('--share <host>', 'share with a host')
  .option('--json', 'print JSON')
  .action(async (path: string, opts: { share?: string; json?: boolean }) => {
    console.log(
      await runArtifactUpload({ path, shareTo: opts.share ?? null, json: opts.json }),
    );
  });

artifact
  .command('pull <id>')
  .option('--to <dir>', 'destination directory')
  .option('--json', 'print JSON')
  .action(async (id: string, opts: { to?: string; json?: boolean }) => {
    console.log(await runArtifactPull({ id, to: opts.to, json: opts.json }));
  });

artifact
  .command('list')
  .option('--json', 'print JSON')
  .action(async (opts: { json?: boolean }) => {
    console.log(await runArtifactList(opts));
  });

program
  .command('setup')
  .option('--install-missing', 'install missing agents without asking (commands are printed)')
  .action(async (opts: { installMissing?: boolean }) => {
    const cfg = readConfig();
    const desired = await runSetup({
      homeDir: process.env.HOME ?? homedir(),
      hostName: cfg.hostName,
      hubUrl: cfg.hubUrl,
      hostToken: cfg.hostToken,
      adapters: [createClaudeAdapter(), createOpenCodeAdapter(), createPiAdapter()],
      prompt: consolePrompt,
      installMissing: opts.installMissing,
    });
    const enabled = desired.agents
      .filter((agent) => agent.enabled)
      .map((agent) => agent.id)
      .join(', ');
    console.log(`setup complete: ${enabled || 'no agents'} — start it with: skein daemon`);
  });

program.parseAsync().catch((err: unknown) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
