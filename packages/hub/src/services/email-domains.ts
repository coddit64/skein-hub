import { isDisposableEmailDomain as isUpstreamDisposableDomain } from 'disposable-email-domains-js';

/**
 * Domains blocked on top of the upstream dataset. Checked first so a new
 * provider can be blocked without waiting for a package release.
 * Keep entries lower-case, without a leading "@" or a protocol.
 */
export const LOCAL_DISPOSABLE_DOMAINS: ReadonlySet<string> = new Set([
  '10minutemail.com',
  '10minutemail.net',
  'anonbox.net',
  'burnermail.io',
  'discard.email',
  'discardmail.com',
  'dispostable.com',
  'dropmail.me',
  'emailfake.com',
  'emailondeck.com',
  'fake-mail.net',
  'fakeinbox.com',
  'generator.email',
  'getairmail.com',
  'getnada.com',
  'grr.la',
  'guerrillamail.biz',
  'guerrillamail.com',
  'guerrillamail.de',
  'guerrillamail.info',
  'guerrillamail.net',
  'guerrillamail.org',
  'guerrillamailblock.com',
  'harakirimail.com',
  'inboxkitten.com',
  'luxusmail.org',
  'mail.gw',
  'mail.tm',
  'mail7.io',
  'mailcatch.com',
  'maildrop.cc',
  'mailforspam.com',
  'mailinator.com',
  'mailinator.net',
  'mailinator2.com',
  'mailnesia.com',
  'mailnull.com',
  'mailsac.com',
  'minuteinbox.com',
  'moakt.com',
  'mohmal.com',
  'mytemp.email',
  'pokemail.net',
  'rcpt.at',
  'sharklasers.com',
  'sogetthis.com',
  'spam.la',
  'spam4.me',
  'spamfree24.org',
  'spamgourmet.com',
  'temp-mail.io',
  'temp-mail.org',
  'tempail.com',
  'tempemail.co',
  'tempemail.net',
  'tempinbox.com',
  'tempmail.com',
  'tempmail.dev',
  'tempmail.net',
  'tempmail.plus',
  'tempr.email',
  'throwaway.email',
  'throwawaymail.com',
  'tmail.ws',
  'trash-mail.com',
  'trashmail.com',
  'wegwerfemail.de',
  'wegwerfmail.de',
  'yopmail.com',
  'yopmail.de',
  'yopmail.fr',
  'yopmail.net',
]);

function normalizeDomain(domain: string): string {
  return domain.trim().toLowerCase().replace(/\.+$/, '');
}

export function isLocallyDisposableDomain(domain: string): boolean {
  const parts = normalizeDomain(domain).split('.').filter(Boolean);
  for (let index = 0; index < parts.length; index += 1) {
    if (LOCAL_DISPOSABLE_DOMAINS.has(parts.slice(index).join('.'))) return true;
  }
  return false;
}

export function isDisposableEmail(email: string): boolean {
  const at = email.lastIndexOf('@');
  if (at === -1) return false;
  const domain = normalizeDomain(email.slice(at + 1));
  if (!domain) return false;
  return isLocallyDisposableDomain(domain) || isUpstreamDisposableDomain(domain);
}
