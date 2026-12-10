// Client for emailnator.com (free temporary Gmail addresses, 24h lifetime).
// The site is a Next.js app; these are its internal JSON endpoints:
//
//   POST /api/generate-email      { ids: [1,2,3,8] }  => { status, email }
//   POST /api/generate-bulk-email { ids, count }      => { status, emails[] }
//   POST /api/message-list        { email, limit }    => { messages: [...] }
//   GET  /api/message/{id}                            => { content, subject, from, ... }
//   DELETE /api/delete-message/{id}                   => { success }
//   POST /api/extend-email        { email }           => { status }
//
// `ids` are the site's email type ids: 1 domain, 2 plusGmail, 3 dotGmail,
// 8 googleMail. A request with no id is rejected, so at least one is sent.

export const BASE_URL = "https://www.emailnator.com";

export const EMAIL_TYPE = {
  domain: 1,
  plusGmail: 2,
  dotGmail: 3,
  googleMail: 8,
} as const;

export type EmailKind = keyof typeof EMAIL_TYPE;

export interface InboxMessage {
  id: string;
  from: string;
  subject: string;
  time: string;
  /** Seconds since the epoch; the site uses it to lock messages older than 24h. */
  timestamp?: number;
}

export interface FullMessage extends InboxMessage {
  content: string;
}

export class EmailnatorError extends Error {}

const HEADERS: Record<string, string> = {
  "content-type": "application/json",
  accept: "application/json, text/plain, */*",
  origin: BASE_URL,
  referer: `${BASE_URL}/inbox`,
  "user-agent":
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36",
};

interface Envelope {
  status?: string;
  message?: string;
  email?: string;
  emails?: string[];
  messages?: Array<Record<string, unknown>>;
  content?: string;
  subject?: string;
  from?: string;
  time_ago?: string;
  time?: string;
  timestamp?: number;
  success?: boolean;
  id?: string;
  messageID?: string;
}

export class Emailnator {
  private async call(path: string, init?: RequestInit): Promise<Envelope> {
    const response = await fetch(`${BASE_URL}${path}`, {
      ...init,
      headers: { ...HEADERS, ...(init?.headers as Record<string, string> | undefined) },
      signal: AbortSignal.timeout(25_000),
    });

    const text = await response.text();
    if (!response.ok) {
      let detail = `emailnator.com answered HTTP ${response.status}`;
      try {
        const parsed = JSON.parse(text) as Envelope;
        if (parsed.message) detail = parsed.message;
      } catch {
        // keep the generic message
      }
      throw new EmailnatorError(detail);
    }
    try {
      return JSON.parse(text) as Envelope;
    } catch {
      throw new EmailnatorError("emailnator.com sent an unexpected reply");
    }
  }

  /** Create one address. `kinds` must hold at least one option. */
  async generate(kinds: EmailKind[]): Promise<string> {
    const ids = kinds.map((kind) => EMAIL_TYPE[kind]);
    const body = await this.call("/api/generate-email", {
      method: "POST",
      body: JSON.stringify({ ids: ids.length > 0 ? ids : [EMAIL_TYPE.plusGmail, EMAIL_TYPE.dotGmail] }),
    });
    if (body.status === "error" || !body.email) {
      throw new EmailnatorError(body.message ?? "emailnator.com did not return an address");
    }
    return body.email;
  }

  /** Create several addresses at once (the site allows 100, 200 or 300). */
  async generateBulk(kinds: EmailKind[], count: 100 | 200 | 300 = 100): Promise<string[]> {
    const ids = kinds.map((kind) => EMAIL_TYPE[kind]);
    const body = await this.call("/api/generate-bulk-email", {
      method: "POST",
      body: JSON.stringify({ ids: ids.length > 0 ? ids : [EMAIL_TYPE.plusGmail, EMAIL_TYPE.dotGmail], count }),
    });
    if (body.status === "error" || !body.emails) {
      throw new EmailnatorError(body.message ?? "emailnator.com did not return addresses");
    }
    return body.emails;
  }

  async inbox(address: string, limit = 20): Promise<InboxMessage[]> {
    const body = await this.call("/api/message-list", {
      method: "POST",
      body: JSON.stringify({ email: address, limit }),
    });
    if (body.status === "error") {
      throw new EmailnatorError(body.message ?? "emailnator.com rejected this inbox");
    }
    return (body.messages ?? [])
      .map((row) => ({
        id: String(row.id ?? row.messageID ?? ""),
        from: String(row.from ?? ""),
        subject: String(row.subject ?? ""),
        time: String(row.time_ago ?? row.time ?? ""),
        timestamp: typeof row.timestamp === "number" ? row.timestamp : undefined,
      }))
      // The list carries an injected ad row with the id ADS*.
      .filter((row) => row.id.length > 0 && !row.id.toUpperCase().startsWith("ADS"));
  }

  /** Full message. The body comes as HTML in `content`. */
  async message(messageId: string): Promise<FullMessage> {
    const body = await this.call(`/api/message/${encodeURIComponent(messageId)}`);
    if (body.status === "error" || body.content === undefined) {
      throw new EmailnatorError(body.message ?? "This message has expired or was deleted");
    }
    return {
      id: messageId,
      from: body.from ?? "",
      subject: body.subject ?? "",
      time: body.time_ago ?? body.time ?? "",
      content: body.content,
    };
  }

  async deleteMessage(messageId: string): Promise<void> {
    await this.call(`/api/delete-message/${encodeURIComponent(messageId)}`, { method: "DELETE" });
  }

  /** Add another 24 hours to an address. */
  async extend(address: string): Promise<void> {
    const body = await this.call("/api/extend-email", {
      method: "POST",
      body: JSON.stringify({ email: address }),
    });
    if (body.status === "error") {
      throw new EmailnatorError(body.message ?? "emailnator.com could not extend this address");
    }
  }
}

/** Turn an email HTML body into short readable text for Telegram. */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h[1-6]|table|blockquote)>/gi, "\n")
    .replace(
      /<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi,
      (_match, href: string, label: string) => {
        const text = label.replace(/<[^>]+>/g, "").trim();
        return text && text !== href ? `${text} (${href})` : href;
      },
    )
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
