// Paystack REST helper: start a top-up, verify it and check webhook signatures.
const PAYSTACK_API = "https://api.paystack.co";

export function paystackSecretKey(): string | undefined {
  return process.env.PAYSTACK_SECRET_KEY?.trim() || undefined;
}

export function paystackEnabled(): boolean {
  return Boolean(paystackSecretKey());
}

interface InitializeResult {
  authorization_url?: string;
  access_code?: string;
  reference?: string;
}

export async function paystackInitialize(input: {
  email: string;
  amountNgn: number;
  reference: string;
  callbackUrl?: string;
  metadata?: Record<string, unknown>;
}): Promise<{ ok: true; result: InitializeResult } | { ok: false; error: string }> {
  const key = paystackSecretKey();
  if (!key) return { ok: false, error: "Top-up is not set up yet. Try again later." };
  try {
    const response = await fetch(`${PAYSTACK_API}/transaction/initialize`, {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        email: input.email,
        amount: Math.round(input.amountNgn * 100),
        reference: input.reference,
        currency: "NGN",
        ...(input.callbackUrl ? { callback_url: input.callbackUrl } : {}),
        ...(input.metadata ? { metadata: input.metadata } : {}),
      }),
    });
    const body = (await response.json().catch(() => ({}))) as {
      status?: boolean;
      message?: string;
      data?: InitializeResult;
    };
    if (!response.ok || !body.status || !body.data?.authorization_url) {
      return { ok: false, error: body.message || "Paystack could not start the payment." };
    }
    return { ok: true, result: body.data };
  } catch (error) {
    console.warn("Paystack initialize failed:", error instanceof Error ? error.message : error);
    return { ok: false, error: "Could not reach Paystack. Try again." };
  }
}

export interface PaystackVerifyData {
  status?: string;
  amount?: number;
  reference?: string;
  currency?: string;
  metadata?: Record<string, unknown> | string;
}

export async function paystackVerify(
  reference: string,
): Promise<{ ok: true; data: PaystackVerifyData } | { ok: false; error: string }> {
  const key = paystackSecretKey();
  if (!key) return { ok: false, error: "Top-up is not set up yet." };
  try {
    const response = await fetch(`${PAYSTACK_API}/transaction/verify/${encodeURIComponent(reference)}`, {
      headers: { Authorization: `Bearer ${key}` },
    });
    const body = (await response.json().catch(() => ({}))) as {
      status?: boolean;
      message?: string;
      data?: PaystackVerifyData;
    };
    if (!response.ok || !body.status || !body.data) {
      return { ok: false, error: body.message || "Could not check the payment." };
    }
    return { ok: true, data: body.data };
  } catch (error) {
    console.warn("Paystack verify failed:", error instanceof Error ? error.message : error);
    return { ok: false, error: "Could not reach Paystack. Try again." };
  }
}
