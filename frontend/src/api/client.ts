export type UserRole = 'contractor' | 'engineer' | 'pm' | 'admin';

export interface User {
  id: number;
  name: string;
  email: string;
  role: UserRole;
  company: string | null;
}

export interface LoginResponse {
  token: string;
  user: User;
}

export class ApiError extends Error {
  public readonly status: number;
  public readonly error: string;
  public readonly reason: string;

  constructor(status: number, error: string, reason: string) {
    super(reason);
    this.status = status;
    this.error = error;
    this.reason = reason;
  }
}

const TOKEN_STORAGE_KEY = 'roadops_auth_token';
const API_BASE_URL = (import.meta.env.VITE_API_URL as string | undefined) || 'http://localhost:4000';

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_STORAGE_KEY);
}

export function setStoredToken(token: string | null): void {
  if (token) {
    localStorage.setItem(TOKEN_STORAGE_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(options.headers);

  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }

  const response = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers,
  });

  const data = (await response.json().catch(() => null)) as
    | ({ error?: string; reason?: string } & T)
    | null;

  if (!response.ok) {
    throw new ApiError(
      response.status,
      data?.error ?? 'Request failed',
      data?.reason ?? `HTTP ${response.status}`,
    );
  }

  return data as T;
}

export const apiClient = {
  login(email: string, password: string): Promise<LoginResponse> {
    return request<LoginResponse>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    });
  },

  me(): Promise<{ user: User }> {
    return request<{ user: User }>('/api/auth/me');
  },

  health(): Promise<{ status: string; db: string }> {
    return request<{ status: string; db: string }>('/api/health');
  },
};
