// Developer and OSINT helpers. Each one reads public information only:
// IP address data, DNS records, domain registration data and the HTTP headers
// of a website.

export class DevError extends Error {}

async function getJson(url: string, timeoutMs = 30_000): Promise<Record<string, unknown>> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      redirect: "follow",
      headers: { accept: "application/json", "user-agent": "Mozilla/5.0 (compatible; srankcheck/1.0)" },
    });
    const text = await response.text();
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      throw new DevError("The service sent no answer.");
    }
    return (body ?? {}) as Record<string, unknown>;
  } catch (error) {
    if (error instanceof DevError) throw error;
    throw new DevError("The service did not answer.");
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// IP address
// ---------------------------------------------------------------------------

export interface IpInfo {
  ip: string;
  type: string;
  country?: string;
  countryCode?: string;
  region?: string;
  city?: string;
  postal?: string;
  timezone?: string;
  latitude?: number;
  longitude?: number;
  isp?: string;
  org?: string;
  asn?: string;
  isProxy: boolean;
  isHosting: boolean;
}

const IPV4 = /^(\d{1,3}\.){3}\d{1,3}$/;
const IPV6 = /^[0-9a-fA-F:]{2,45}$/;

export function isIp(value: string): boolean {
  return IPV4.test(value) || (value.includes(":") && IPV6.test(value));
}

export async function ipLookup(value: string): Promise<IpInfo> {
  const ip = value.trim();
  if (!isIp(ip)) throw new DevError("Send an IP address, for example 8.8.8.8.");

  const body = await getJson(`https://ipwho.is/${encodeURIComponent(ip)}`);
  if (body.success === false) {
    const reason = typeof body.message === "string" ? body.message : "That IP address is not valid.";
    throw new DevError(reason);
  }
  const connection = (body.connection ?? {}) as Record<string, unknown>;
  const text = (value: unknown): string | undefined =>
    typeof value === "string" && value.trim() ? value.trim() : undefined;

  return {
    ip: text(body.ip) ?? ip,
    type: text(body.type) ?? "",
    country: text(body.country),
    countryCode: text(body.country_code),
    region: text(body.region),
    city: text(body.city),
    postal: text(body.postal),
    timezone: text(body.timezone && (body.timezone as Record<string, unknown>).id),
    latitude: typeof body.latitude === "number" ? body.latitude : undefined,
    longitude: typeof body.longitude === "number" ? body.longitude : undefined,
    isp: text(connection.isp),
    org: text(connection.org),
    asn: connection.asn !== undefined && connection.asn !== null ? String(connection.asn) : undefined,
    isProxy: Boolean((body.security as Record<string, unknown> | undefined)?.proxy),
    isHosting: Boolean((body.security as Record<string, unknown> | undefined)?.hosting),
  };
}

// ---------------------------------------------------------------------------
// DNS
// ---------------------------------------------------------------------------

export interface DnsRecord {
  type: string;
  name: string;
  ttl: number;
  data: string;
}

export interface DnsInfo {
  domain: string;
  exists: boolean;
  records: DnsRecord[];
}

const DNS_TYPES = ["A", "AAAA", "CNAME", "NS", "MX", "TXT"];

/** Accept a bare domain, a link, or a host name with a trailing dot. */
export function cleanDomain(value: string): string {
  const raw = value
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/^www\./i, "")
    .split(/[/?#]/)[0]!
    .replace(/\.$/, "")
    .toLowerCase();
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(raw)) {
    throw new DevError("Send a domain, for example example.com.");
  }
  return raw;
}

export async function dnsLookup(value: string): Promise<DnsInfo> {
  const domain = cleanDomain(value);
  const records: DnsRecord[] = [];
  let exists = false;

  for (const type of DNS_TYPES) {
    try {
      const body = await getJson(
        `https://dns.google/resolve?name=${encodeURIComponent(domain)}&type=${type}`,
        15_000,
      );
      const status = typeof body.Status === "number" ? body.Status : 2;
      if (status === 0) exists = true;
      const answers = Array.isArray(body.Answer) ? body.Answer : [];
      for (const answer of answers as Array<Record<string, unknown>>) {
        records.push({
          type: typeof answer.type === "number" ? dnsTypeName(answer.type) : type,
          name: typeof answer.name === "string" ? answer.name.replace(/\.$/, "") : domain,
          ttl: typeof answer.TTL === "number" ? answer.TTL : 0,
          data: typeof answer.data === "string" ? answer.data : "",
        });
      }
    } catch {
      // One record type can fail while the others answer.
    }
  }

  if (!exists && records.length === 0) throw new DevError("That domain has no DNS records.");
  return { domain, exists, records };
}

function dnsTypeName(code: number): string {
  const names: Record<number, string> = {
    1: "A",
    2: "NS",
    5: "CNAME",
    6: "SOA",
    15: "MX",
    16: "TXT",
    28: "AAAA",
  };
  return names[code] ?? `TYPE${code}`;
}

// ---------------------------------------------------------------------------
// Domain registration (RDAP, the public form of WHOIS)
// ---------------------------------------------------------------------------

export interface DomainInfo {
  domain: string;
  registrar?: string;
  created?: string;
  expires?: string;
  updated?: string;
  status: string[];
  nameservers: string[];
}

export async function domainLookup(value: string): Promise<DomainInfo> {
  const domain = cleanDomain(value);
  const body = await getJson(`https://rdap.org/domain/${encodeURIComponent(domain)}`, 30_000);
  if (!body.ldhName && !Array.isArray(body.events)) {
    throw new DevError("No registration data for that domain.");
  }

  const events = Array.isArray(body.events) ? (body.events as Array<Record<string, unknown>>) : [];
  const eventDate = (action: string): string | undefined => {
    const found = events.find((item) => item.eventAction === action);
    return typeof found?.eventDate === "string" ? found.eventDate.slice(0, 10) : undefined;
  };

  const entities = Array.isArray(body.entities) ? (body.entities as Array<Record<string, unknown>>) : [];
  let registrar: string | undefined;
  for (const entity of entities) {
    const roles = Array.isArray(entity.roles) ? (entity.roles as string[]) : [];
    if (!roles.includes("registrar")) continue;
    const vcard = Array.isArray(entity.vcardArray) ? (entity.vcardArray as unknown[]) : [];
    const fields = Array.isArray(vcard[1]) ? (vcard[1] as unknown[][]) : [];
    for (const field of fields) {
      if (Array.isArray(field) && field[0] === "fn" && typeof field[3] === "string") {
        registrar = field[3];
        break;
      }
    }
    if (registrar) break;
  }

  const nameservers = Array.isArray(body.nameservers)
    ? (body.nameservers as Array<Record<string, unknown>>)
        .map((item) => (typeof item.ldhName === "string" ? item.ldhName.toLowerCase() : ""))
        .filter((item) => item.length > 0)
    : [];

  return {
    domain,
    registrar,
    created: eventDate("registration"),
    expires: eventDate("expiration"),
    updated: eventDate("last changed"),
    status: Array.isArray(body.status) ? (body.status as string[]) : [],
    nameservers,
  };
}

// ---------------------------------------------------------------------------
// HTTP headers and security headers
// ---------------------------------------------------------------------------

export interface HeaderScan {
  url: string;
  finalUrl: string;
  status: number;
  server?: string;
  poweredBy?: string;
  contentType?: string;
  present: string[];
  missing: string[];
  cookies: string[];
}

const SECURITY_HEADERS: Array<[string, string]> = [
  ["strict-transport-security", "HSTS"],
  ["content-security-policy", "CSP"],
  ["x-frame-options", "Frame guard"],
  ["x-content-type-options", "No sniff"],
  ["referrer-policy", "Referrer"],
  ["permissions-policy", "Permissions"],
  ["cross-origin-opener-policy", "COOP"],
];

export async function headerScan(value: string): Promise<HeaderScan> {
  const raw = value.trim();
  const url = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
  if (!/^https?:\/\/[^\s/]+\.[^\s]+$/i.test(url)) {
    throw new DevError("Send a website link, for example https://example.com.");
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25_000);
  try {
    const response = await fetch(url, {
      signal: controller.signal,
      redirect: "follow",
      headers: { "user-agent": "Mozilla/5.0 (compatible; srankcheck/1.0)" },
    });
    const header = (name: string): string | undefined => response.headers.get(name) ?? undefined;
    const present: string[] = [];
    const missing: string[] = [];
    for (const [name, label] of SECURITY_HEADERS) {
      if (response.headers.has(name)) present.push(label);
      else missing.push(label);
    }
    const cookieHeader = header("set-cookie") ?? "";
    const cookies = cookieHeader
      .split(/,(?=\s*[A-Za-z0-9_-]+=)/)
      .map((item) => item.trim().split(";")[0]!)
      .filter((item) => item.length > 0)
      .slice(0, 6);

    return {
      url,
      finalUrl: response.url || url,
      status: response.status,
      server: header("server"),
      poweredBy: header("x-powered-by"),
      contentType: header("content-type")?.split(";")[0],
      present,
      missing,
      cookies,
    };
  } catch (error) {
    if (error instanceof DevError) throw error;
    throw new DevError("Could not reach that website.");
  } finally {
    clearTimeout(timer);
  }
}

// ---------------------------------------------------------------------------
// Phone number
// ---------------------------------------------------------------------------

/** Calling code to country and flag. */
const CALLING: Record<string, [string, string]> = {
  "1": ["United States / Canada", "🇺🇸"],
  "7": ["Russia", "🇷🇺"],
  "20": ["Egypt", "🇪🇬"],
  "27": ["South Africa", "🇿🇦"],
  "30": ["Greece", "🇬🇷"],
  "31": ["Netherlands", "🇳🇱"],
  "32": ["Belgium", "🇧🇪"],
  "33": ["France", "🇫🇷"],
  "34": ["Spain", "🇪🇸"],
  "36": ["Hungary", "🇭🇺"],
  "39": ["Italy", "🇮🇹"],
  "40": ["Romania", "🇷🇴"],
  "41": ["Switzerland", "🇨🇭"],
  "43": ["Austria", "🇦🇹"],
  "44": ["United Kingdom", "🇬🇧"],
  "45": ["Denmark", "🇩🇰"],
  "46": ["Sweden", "🇸🇪"],
  "47": ["Norway", "🇳🇴"],
  "48": ["Poland", "🇵🇱"],
  "49": ["Germany", "🇩🇪"],
  "51": ["Peru", "🇵🇪"],
  "52": ["Mexico", "🇲🇽"],
  "54": ["Argentina", "🇦🇷"],
  "55": ["Brazil", "🇧🇷"],
  "56": ["Chile", "🇨🇱"],
  "57": ["Colombia", "🇨🇴"],
  "58": ["Venezuela", "🇻🇪"],
  "60": ["Malaysia", "🇲🇾"],
  "61": ["Australia", "🇦🇺"],
  "62": ["Indonesia", "🇮🇩"],
  "63": ["Philippines", "🇵🇭"],
  "64": ["New Zealand", "🇳🇿"],
  "65": ["Singapore", "🇸🇬"],
  "66": ["Thailand", "🇹🇭"],
  "81": ["Japan", "🇯🇵"],
  "82": ["South Korea", "🇰🇷"],
  "84": ["Vietnam", "🇻🇳"],
  "86": ["China", "🇨🇳"],
  "90": ["Turkey", "🇹🇷"],
  "91": ["India", "🇮🇳"],
  "92": ["Pakistan", "🇵🇰"],
  "93": ["Afghanistan", "🇦🇫"],
  "94": ["Sri Lanka", "🇱🇰"],
  "95": ["Myanmar", "🇲🇲"],
  "98": ["Iran", "🇮🇷"],
  "212": ["Morocco", "🇲🇦"],
  "213": ["Algeria", "🇩🇿"],
  "216": ["Tunisia", "🇹🇳"],
  "218": ["Libya", "🇱🇾"],
  "220": ["Gambia", "🇬🇲"],
  "221": ["Senegal", "🇸🇳"],
  "234": ["Nigeria", "🇳🇬"],
  "249": ["Sudan", "🇸🇩"],
  "251": ["Ethiopia", "🇪🇹"],
  "254": ["Kenya", "🇰🇪"],
  "255": ["Tanzania", "🇹🇿"],
  "256": ["Uganda", "🇺🇬"],
  "260": ["Zambia", "🇿🇲"],
  "263": ["Zimbabwe", "🇿🇼"],
  "264": ["Namibia", "🇳🇦"],
  "265": ["Malawi", "🇲🇼"],
  "266": ["Lesotho", "🇱🇸"],
  "267": ["Botswana", "🇧🇼"],
  "268": ["Eswatini", "🇸🇿"],
  "269": ["Comoros", "🇰🇲"],
  "351": ["Portugal", "🇵🇹"],
  "352": ["Luxembourg", "🇱🇺"],
  "353": ["Ireland", "🇮🇪"],
  "354": ["Iceland", "🇮🇸"],
  "355": ["Albania", "🇦🇱"],
  "356": ["Malta", "🇲🇹"],
  "357": ["Cyprus", "🇨🇾"],
  "358": ["Finland", "🇫🇮"],
  "359": ["Bulgaria", "🇧🇬"],
  "370": ["Lithuania", "🇱🇹"],
  "371": ["Latvia", "🇱🇻"],
  "372": ["Estonia", "🇪🇪"],
  "373": ["Moldova", "🇲🇩"],
  "374": ["Armenia", "🇦🇲"],
  "375": ["Belarus", "🇧🇾"],
  "380": ["Ukraine", "🇺🇦"],
  "381": ["Serbia", "🇷🇸"],
  "385": ["Croatia", "🇭🇷"],
  "386": ["Slovenia", "🇸🇮"],
  "387": ["Bosnia", "🇧🇦"],
  "420": ["Czechia", "🇨🇿"],
  "421": ["Slovakia", "🇸🇰"],
  "502": ["Guatemala", "🇬🇹"],
  "503": ["El Salvador", "🇸🇻"],
  "504": ["Honduras", "🇭🇳"],
  "505": ["Nicaragua", "🇳🇮"],
  "506": ["Costa Rica", "🇨🇷"],
  "507": ["Panama", "🇵🇦"],
  "509": ["Haiti", "🇭🇹"],
  "591": ["Bolivia", "🇧🇴"],
  "593": ["Ecuador", "🇪🇨"],
  "595": ["Paraguay", "🇵🇾"],
  "598": ["Uruguay", "🇺🇾"],
  "673": ["Brunei", "🇧🇳"],
  "852": ["Hong Kong", "🇭🇰"],
  "853": ["Macau", "🇲🇴"],
  "855": ["Cambodia", "🇰🇭"],
  "856": ["Laos", "🇱🇦"],
  "880": ["Bangladesh", "🇧🇩"],
  "886": ["Taiwan", "🇹🇼"],
  "960": ["Maldives", "🇲🇻"],
  "961": ["Lebanon", "🇱🇧"],
  "962": ["Jordan", "🇯🇴"],
  "963": ["Syria", "🇸🇾"],
  "964": ["Iraq", "🇮🇶"],
  "965": ["Kuwait", "🇰🇼"],
  "966": ["Saudi Arabia", "🇸🇦"],
  "967": ["Yemen", "🇾🇪"],
  "968": ["Oman", "🇴🇲"],
  "971": ["United Arab Emirates", "🇦🇪"],
  "972": ["Israel", "🇮🇱"],
  "973": ["Bahrain", "🇧🇭"],
  "974": ["Qatar", "🇶🇦"],
  "977": ["Nepal", "🇳🇵"],
  "992": ["Tajikistan", "🇹🇯"],
  "994": ["Azerbaijan", "🇦🇿"],
  "995": ["Georgia", "🇬🇪"],
  "998": ["Uzbekistan", "🇺🇿"],
};

export interface PhoneInfo {
  input: string;
  e164: string;
  national: string;
  country?: string;
  flag?: string;
  callingCode: string;
  plausible: boolean;
}

export function parsePhone(value: string): PhoneInfo {
  const clean = value.replace(/[^\d+]/g, "").replace(/(?!^)\+/g, "");
  const digits = clean.replace(/\+/g, "");
  if (digits.length < 6 || digits.length > 15) {
    throw new DevError("Send the number with the country code, for example +6281234567890.");
  }

  const keys = Object.keys(CALLING).sort((a, b) => b.length - a.length);
  const key = digits.startsWith("00")
    ? keys.find((item) => digits.slice(2).startsWith(item))
    : keys.find((item) => digits.startsWith(item));
  const code = key ?? "";
  const rest = key ? digits.slice(key.length) : digits;
  const pair = key ? CALLING[key] : undefined;

  return {
    input: value.trim(),
    e164: `+${digits}`,
    national: rest,
    country: pair?.[0],
    flag: pair?.[1],
    callingCode: code ? `+${code}` : "",
    plausible: digits.length >= 8 && digits.length <= 15,
  };
}
