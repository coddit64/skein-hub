import { describe, it, expect } from 'vitest';
import { isDisposableEmail, isLocallyDisposableDomain } from '../src/services/email-domains.js';

describe('disposable email detection', () => {
  it('blocks a disposable domain', () => {
    expect(isDisposableEmail('user@mailinator.com')).toBe(true);
  });

  it('blocks subdomains of a disposable domain', () => {
    expect(isDisposableEmail('user@inbox.mailinator.com')).toBe(true);
  });

  it('matches the in-repo list case-insensitively', () => {
    expect(isDisposableEmail(' User@YOPMAIL.COM ')).toBe(true);
  });

  it('matches the in-repo list and its subdomains', () => {
    expect(isLocallyDisposableDomain('yopmail.com')).toBe(true);
    expect(isLocallyDisposableDomain('inbox.yopmail.com')).toBe(true);
    expect(isLocallyDisposableDomain('gmail.com')).toBe(false);
  });

  it('allows ordinary email domains', () => {
    expect(isDisposableEmail('user@gmail.com')).toBe(false);
    expect(isDisposableEmail('owner@acme.test')).toBe(false);
  });

  it('allows input without a domain', () => {
    expect(isDisposableEmail('not-an-email')).toBe(false);
  });
});
