export type SkillFile = { path: string; content: string };

export type SkillPack = {
  id: string;
  name: string;
  description: string;
  body: string;
  files: SkillFile[];
  agents: ('claude' | 'opencode' | 'pi')[];
};

export type SkillApplyPayload = {
  revision: string;
  skills: SkillPack[];
};

export type SkillAgentResult = {
  skillId: string;
  agent: 'claude' | 'opencode' | 'pi';
  status: 'applied' | 'failed';
  error?: string;
};

export type SkillReportPayload = { results: SkillAgentResult[] };
