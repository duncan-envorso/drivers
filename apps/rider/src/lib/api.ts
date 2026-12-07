const base = process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:3000';

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

async function post<T>(path: string, body: unknown, token?: string): Promise<{ status: number; data: T }> {
  let res: Response;
  try {
    res = await fetch(`${base}${path}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'offline', 'No connection. Check your data or Wi-Fi and try again.');
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(res.status, data.error ?? 'error', data.message ?? 'Something went wrong. Try again.');
  }
  return { status: res.status, data: data as T };
}

export interface StartResult {
  verificationId: string;
  secret: string;
  phone: string;
  code: string;
  whatsappUrl: string;
  expiresAt: string;
  /** An App Review number: the app asks for the review code instead of waiting for WhatsApp. */
  review?: boolean;
}

export type CompleteResult =
  | { status: 'waiting' }
  | { status: 'verified'; session: { access_token: string; refresh_token: string } };

export const startWhatsAppSignIn = (phone: string) =>
  post<StartResult>('/api/auth/whatsapp/start', { phone, app: 'rider' }).then((r) => r.data);

export const completeWhatsAppSignIn = (verificationId: string, secret: string) =>
  post<CompleteResult>('/api/auth/whatsapp/complete', { verificationId, secret }).then((r) => r.data);

/** Apple's reviewers can't send the WhatsApp message, so they type a review code. */
export const reviewSignIn = (verificationId: string, secret: string, code: string) =>
  post<CompleteResult>('/api/auth/review', { verificationId, secret, code }).then((r) => r.data);

/** Deletes the signed-in person's account for good. */
export const deleteAccount = (accessToken: string) =>
  post<{ deleted: true }>('/api/account/delete', {}, accessToken).then((r) => r.data);
