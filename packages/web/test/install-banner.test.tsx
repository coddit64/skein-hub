import '@testing-library/jest-dom/vitest';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { InstallHostBanner } from '../src/InstallHostBanner.tsx';

const origin = 'https://hub.example.com';
const command = `curl -fsSL ${origin}/install.sh | bash -s --`;

describe('install host banner', () => {
  const writeText = vi.fn().mockResolvedValue(undefined);

  beforeEach(() => {
    writeText.mockClear();
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
  });

  afterEach(cleanup);

  it('shows the current hub install command', () => {
    render(<InstallHostBanner origin={origin} />);
    expect(screen.getByText(command)).toBeTruthy();
  });

  it('refuses to render a cleartext non-loopback install command', () => {
    render(<InstallHostBanner origin="http://hub.example.com" />);
    expect(screen.queryByText(command)).toBeNull();
    expect(screen.queryByRole('button', { name: /copy install command/i })).toBeNull();
    expect(screen.getByRole('status')).toHaveTextContent(/served over http/i);
  });

  it('allows loopback HTTP for local development', () => {
    render(<InstallHostBanner origin="http://127.0.0.1:8080" />);
    expect(
      screen.getByText('curl -fsSL http://127.0.0.1:8080/install.sh | bash -s --'),
    ).toBeTruthy();
  });

  it('copies the install command', async () => {
    render(<InstallHostBanner origin={origin} />);
    fireEvent.click(screen.getByRole('button', { name: /copy install command/i }));
    expect(await screen.findByRole('button', { name: /copied install command/i })).toBeTruthy();
    expect(writeText).toHaveBeenCalledWith(command);
  });
});
