import { describe, it, expect } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createClaudeAdapter } from '../src/adapters/claude.js';
import { createOpenCodeAdapter } from '../src/adapters/opencode.js';
import { createPiAdapter } from '../src/adapters/pi.js';
import type { AdapterContext } from '../src/adapters/types.js';
import type { SkillPack } from '@skein/shared';

const pack: SkillPack = {
  id: 's1',
  name: 'release-review',
  description: 'Review a release',
  body: 'Review the diff.',
  files: [{ path: 'checklist.md', content: '- tests\\n' }],
  agents: ['claude', 'opencode', 'pi'],
};

function ctx(): AdapterContext {
  const homeDir = mkdtempSync(join(tmpdir(), 'skill-home-'));
  return { homeDir, hostName: 'h1', configHome: join(homeDir, '.config') };
}

describe('skill writers', () => {
  it('writes managed skills for all agents and preserves user skills', async () => {
    const c = ctx();
    const claudeRoot = join(c.homeDir, '.claude/skills');
    mkdirSync(join(claudeRoot, 'mine'), { recursive: true });
    writeFileSync(join(claudeRoot, 'mine/SKILL.md'), 'user skill');

    expect((await createClaudeAdapter().applySkills!(c, [pack])).status).toBe('applied');
    const skillMd = readFileSync(join(claudeRoot, 'skein-s1/SKILL.md'), 'utf8');
    expect(skillMd).toContain('name: "release-review"');
    expect(skillMd).toContain('Review the diff.');
    expect(readFileSync(join(claudeRoot, 'skein-s1/checklist.md'), 'utf8')).toContain('tests');

    expect((await createOpenCodeAdapter().applySkills!(c, [pack])).status).toBe('applied');
    expect(existsSync(join(c.homeDir, '.config/opencode/skills/skein-s1/SKILL.md'))).toBe(true);

    expect((await createPiAdapter().applySkills!(c, [pack])).status).toBe('applied');
    expect(existsSync(join(c.homeDir, '.pi/agent/skills/skein-s1/SKILL.md'))).toBe(true);
    expect(readFileSync(join(claudeRoot, 'mine/SKILL.md'), 'utf8')).toBe('user skill');

    await createClaudeAdapter().applySkills!(c, []);
    expect(existsSync(join(claudeRoot, 'skein-s1'))).toBe(false);
    expect(existsSync(join(claudeRoot, 'mine/SKILL.md'))).toBe(true);
  });
});
