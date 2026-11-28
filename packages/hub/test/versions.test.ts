import { describe, it, expect } from 'vitest';
import { isNewer, latestAgentVersions } from '../src/catalog/versions.js';

describe('agent versions', () => {
  it('compares semantic versions', () => {
    expect(isNewer('2.1.330', '2.1.329')).toBe(true);
    expect(isNewer('1.19.6', '1.19.6')).toBe(false);
    expect(isNewer(null, '1.0.0')).toBe(false);
    expect(isNewer('1.2.0', undefined)).toBe(false);
  });

  it('fetches npm latest versions', async () => {
    const fetchMock = (async (url: string) => {
      const name = String(url);
      const version = name.includes('claude') ? '2.1.330' : name.includes('opencode') ? '1.19.6' : '1.6.0';
      return Response.json({ version });
    }) as typeof fetch;
    const versions = await latestAgentVersions(fetchMock, Date.now());
    expect(versions).toEqual({ claude: '2.1.330', opencode: '1.19.6', pi: '1.6.0' });
  });
});
