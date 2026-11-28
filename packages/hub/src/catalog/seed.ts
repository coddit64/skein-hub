export type SeedModel = {
  provider: 'openrouter' | 'opencode-go' | 'opencode';
  modelId: string;
  displayName: string;
  agentIds: Record<string, string>;
};

/** OpenCode 2.4.2's built-in free model catalog (`opencode models`). */
const OPENCODE_FREE_MODELS: SeedModel[] = [
  ['beam-free', 'Beam Free'],
  ['big-pickle', 'Big Pickle'],
  ['deepseek-v4.1-flash-free', 'DeepSeek V4.1 Flash Free'],
  ['flint-40b-free', 'Flint 40B Free'],
  ['hy4-flash-free', 'HY4 Flash Free'],
  ['iceman-free', 'Iceman Free'],
  ['mimo-v2.6-flash-free', 'MiMo V2.6 Flash Free'],
  ['nemotron-3.5-lightning-free', 'Nemotron 3.5 Lightning Free'],
  ['nemotron-3.5-super-vl-free', 'Nemotron 3.5 Super VL Free'],
  ['seaglass-alpha-free', 'Seaglass Alpha Free'],
  ['tidepool-alpha-free', 'Tidepool Alpha Free'],
].map(([modelId, displayName]) => ({
  provider: 'opencode',
  modelId,
  displayName,
  agentIds: { opencode: modelId },
}));

export const SEED_MODELS: SeedModel[] = [
  {
    provider: 'openrouter',
    modelId: 'anthropic/claude-opus-5-5',
    displayName: 'Claude Opus 5.5',
    agentIds: {
      claude: 'anthropic/claude-opus-5-5',
      opencode: 'openrouter/anthropic/claude-opus-5-5',
      pi: 'openrouter/anthropic/claude-opus-5-5',
    },
  },
  {
    provider: 'openrouter',
    modelId: 'anthropic/claude-sonnet-5-5',
    displayName: 'Claude Sonnet 5.5',
    agentIds: {
      claude: 'anthropic/claude-sonnet-5-5',
      opencode: 'openrouter/anthropic/claude-sonnet-5-5',
      pi: 'openrouter/anthropic/claude-sonnet-5-5',
    },
  },
  {
    provider: 'opencode-go',
    modelId: 'claude-opus-5-5',
    displayName: 'Claude Opus 5.5 (Go)',
    agentIds: {
      claude: 'claude-opus-5-5',
      opencode: 'opencode/claude-opus-5-5',
      pi: 'opencode-go/claude-opus-5-5',
    },
  },
  {
    provider: 'opencode-go',
    modelId: 'claude-sonnet-5-5',
    displayName: 'Claude Sonnet 5.5 (Go)',
    agentIds: {
      claude: 'claude-sonnet-5-5',
      opencode: 'opencode/claude-sonnet-5-5',
      pi: 'opencode-go/claude-sonnet-5-5',
    },
  },
  ...OPENCODE_FREE_MODELS,
];
