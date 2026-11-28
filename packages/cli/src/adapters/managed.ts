const BEGIN = '<!-- skein:begin -->';
const END = '<!-- skein:end -->';

const MANAGED_BLOCK = /^<!-- skein:begin[\s\S]*?^<!-- skein:end -->/m;

function normalize(block: string): string {
  const inner = block
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line !== '' && line !== BEGIN && line !== END);
  return [BEGIN, ...inner, END].join('\n');
}

export function replaceManagedBlock(text: string, block: string): string {
  const normalised = normalize(block);
  if (MANAGED_BLOCK.test(text)) return text.replace(MANAGED_BLOCK, () => normalised);
  if (text === '') return `${normalised}\n`;
  return `${text.endsWith('\n') ? text : `${text}\n`}\n${normalised}\n`;
}
