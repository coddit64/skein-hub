import type { HubConfig } from '../config.js';

export type MailMessage = {
  to: string;
  subject: string;
  text: string;
  html?: string;
};

export interface Mailer {
  send(message: MailMessage): Promise<{ id: string }>;
}

export function createMailer(cfg: HubConfig): Mailer {
  if (cfg.resendApiKey && cfg.mailFrom) {
    return resendMailer(cfg.resendApiKey, cfg.mailFrom, cfg.mailReplyTo);
  }
  return {
    async send() {
      throw new Error('mail is not configured');
    },
  };
}

function resendMailer(apiKey: string, from: string, replyTo?: string): Mailer {
  return {
    async send(message: MailMessage): Promise<{ id: string }> {
      const body: Record<string, unknown> = {
        from,
        to: [message.to],
        subject: message.subject,
        text: message.text,
      };
      if (message.html) body.html = message.html;
      if (replyTo) body.reply_to = replyTo;

      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify(body),
      });
      if (!res.ok) throw new Error('mail send failed');
      const parsed = (await res.json()) as { id?: unknown };
      return { id: typeof parsed.id === 'string' ? parsed.id : '' };
    },
  };
}
