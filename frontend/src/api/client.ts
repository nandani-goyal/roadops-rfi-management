export type UserRole = 'contractor' | 'engineer' | 'pm' | 'admin';

export type RfiStatus =
  | 'Draft'
  | 'Submitted'
  | 'Scheduled'
  | 'Inspected'
  | 'Approved'
  | 'Rejected'
  | 'Partly approved';

export interface User {
  id: number;
  name: string;
  email: string;
  role: UserRole;
  company: string | null;
}

export interface LayerItem {
  id: number;
  name: string;
  code: string;
  sequence: number;
}

export interface PackageItem {
  id: number;
  code: string;
  name: string;
  start_m: number;
  end_m: number;
  contractor_id: number | null;
}

export interface RfiItem {
  id: number;
  rfi_no: string;
  revision: number;
  display_no: string;
  package_id: number;
  layer_id: number;
  start_m: number;
  end_m: number;
  status: RfiStatus;
  version: number;
  contractor_id: number;
  engineer_id: number | null;
  engineer_name?: string | null;
  parent_rfi_id: number | null;
  description: string | null;
  remarks: string | null;
  scheduled_at: string | null;
  submitted_at: string | null;
  inspected_at: string | null;
  decided_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface AuditEntry {
  id: number;
  entity_type: string;
  entity_id: string;
  actor_id: number | null;
  actor_name?: string | null;
  actor_role?: string | null;
  action: string;
  old_value: Record<string, unknown> | null;
  new_value: Record<string, unknown> | null;
  created_at: string;
}

export interface MissingStretch {
  start_m: number;
  end_m: number;
}

export interface ApiErrorDetails {
  missing?: MissingStretch[];
  [key: string]: unknown;
}

export interface LoginResponse {
  token: string;
  user: User;
}

export class ApiError extends Error {
  public readonly status: number;
  public readonly error: string;
  public readonly reason: string;
  public readonly details?: ApiErrorDetails;

  constructor(status: number, error: string, reason: string, details?: ApiErrorDetails) {
    super(reason);
    this.status = status;
    this.error = error;
    this.reason = reason;
    this.details = details;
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
    | ({ error?: string; reason?: string; details?: ApiErrorDetails } & T)
    | null;

  if (!response.ok) {
    throw new ApiError(
      response.status,
      data?.error ?? 'Request failed',
      data?.reason ?? `HTTP ${response.status}`,
      data?.details,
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

  layers(): Promise<{ layers: LayerItem[] }> {
    return request<{ layers: LayerItem[] }>('/api/layers');
  },

  packages(): Promise<{ packages: PackageItem[] }> {
    return request<{ packages: PackageItem[] }>('/api/packages');
  },

  listRfis(filters?: { layer?: string; status?: string }): Promise<{ rfis: RfiItem[] }> {
    const params = new URLSearchParams();
    if (filters?.layer) params.set('layer', filters.layer);
    if (filters?.status) params.set('status', filters.status);
    const qs = params.toString();
    return request<{ rfis: RfiItem[] }>(`/api/rfis${qs ? `?${qs}` : ''}`);
  },

  getRfi(id: number): Promise<{ rfi: RfiItem }> {
    return request<{ rfi: RfiItem }>(`/api/rfis/${id}`);
  },

  getRfiAudit(id: number): Promise<{ audit: AuditEntry[] }> {
    return request<{ audit: AuditEntry[] }>(`/api/rfis/${id}/audit`);
  },

  createRfi(body: {
    package_id: number;
    layer_id: number;
    start_m: number;
    end_m: number;
    description?: string;
  }): Promise<{ rfi: RfiItem }> {
    return request<{ rfi: RfiItem }>('/api/rfis', {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  updateRfi(
    id: number,
    body: {
      layer_id?: number;
      start_m?: number;
      end_m?: number;
      description?: string;
      version: number;
    },
  ): Promise<{ rfi: RfiItem }> {
    return request<{ rfi: RfiItem }>(`/api/rfis/${id}`, {
      method: 'PUT',
      body: JSON.stringify(body),
    });
  },

  submitRfi(id: number, version: number): Promise<{ rfi: RfiItem }> {
    return request<{ rfi: RfiItem }>(`/api/rfis/${id}/submit`, {
      method: 'POST',
      body: JSON.stringify({ version }),
    });
  },

  resubmitRfi(
    id: number,
    body: {
      version: number;
      start_m?: number;
      end_m?: number;
      description?: string;
    },
  ): Promise<{ rfi: RfiItem }> {
    return request<{ rfi: RfiItem }>(`/api/rfis/${id}/resubmit`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
  },

  scheduleRfi(id: number, version: number, scheduled_at?: string): Promise<{ rfi: RfiItem }> {
    return request<{ rfi: RfiItem }>(`/api/rfis/${id}/schedule`, {
      method: 'POST',
      body: JSON.stringify({ version, ...(scheduled_at ? { scheduled_at } : {}) }),
    });
  },

  inspectRfi(id: number, version: number, remarks?: string): Promise<{ rfi: RfiItem }> {
    return request<{ rfi: RfiItem }>(`/api/rfis/${id}/inspect`, {
      method: 'POST',
      body: JSON.stringify({ version, ...(remarks ? { remarks } : {}) }),
    });
  },

  approveRfi(id: number, version: number, remarks?: string): Promise<{ rfi: RfiItem }> {
    return request<{ rfi: RfiItem }>(`/api/rfis/${id}/approve`, {
      method: 'POST',
      body: JSON.stringify({ version, ...(remarks ? { remarks } : {}) }),
    });
  },

  rejectRfi(id: number, version: number, remarks: string): Promise<{ rfi: RfiItem }> {
    return request<{ rfi: RfiItem }>(`/api/rfis/${id}/reject`, {
      method: 'POST',
      body: JSON.stringify({ version, remarks }),
    });
  },

  partlyApproveRfi(
    id: number,
    version: number,
    approved_ranges: Array<{ start_m: number; end_m: number }>,
    remarks?: string,
  ): Promise<{ rfi: RfiItem; revisions: RfiItem[] }> {
    return request<{ rfi: RfiItem; revisions: RfiItem[] }>(`/api/rfis/${id}/partly-approve`, {
      method: 'POST',
      body: JSON.stringify({ version, approved_ranges, ...(remarks ? { remarks } : {}) }),
    });
  },

  progressSummary(packageCode?: string, asOf?: string): Promise<ProgressSummaryResponse> {
    const params = new URLSearchParams();
    if (packageCode) params.set('package', packageCode);
    if (asOf) params.set('asOf', asOf);
    const qs = params.toString();
    return request<ProgressSummaryResponse>(`/api/progress/summary${qs ? `?${qs}` : ''}`);
  },

  progressStrip(packageCode?: string, asOf?: string): Promise<ProgressStripResponse> {
    const params = new URLSearchParams();
    if (packageCode) params.set('package', packageCode);
    if (asOf) params.set('asOf', asOf);
    const qs = params.toString();
    return request<ProgressStripResponse>(`/api/progress/strip${qs ? `?${qs}` : ''}`);
  },

  progressSegment(
    packageCode: string,
    layer: string,
    startM: number,
    endM: number,
  ): Promise<ProgressSegmentResponse> {
    const params = new URLSearchParams({
      package: packageCode,
      layer,
      start_m: String(startM),
      end_m: String(endM),
    });
    return request<ProgressSegmentResponse>(`/api/progress/segment?${params.toString()}`);
  },
};

export interface ProgressSummaryResponse {
  as_of: string;
  packages: Array<{
    package_id: number;
    package_code: string;
    package_name: string;
    package_length_km: number;
    layers: Array<{
      layer_id: number;
      layer_name: string;
      layer_code: string;
      sequence: number;
      km_done: number;
      package_length_km: number;
      percent_complete: number;
    }>;
  }>;
}

export type StripStatus = 'approved' | 'under_inspection' | 'rejected' | 'not_started';

export interface StripSegment {
  start_m: number;
  end_m: number;
  start: string;
  end: string;
  status: StripStatus;
}

export interface ProgressStripResponse {
  as_of: string;
  packages: Array<{
    package_id: number;
    package_code: string;
    package_name: string;
    layers: Array<{
      layer_id: number;
      layer_name: string;
      layer_code: string;
      sequence: number;
      segments: StripSegment[];
    }>;
  }>;
}

export interface ProgressSegmentResponse {
  package: string;
  layer: string;
  start_m: number;
  end_m: number;
  rfis: Array<{
    id: number;
    display_no: string;
    status: RfiStatus;
    range: { start_m: number; end_m: number; start: string; end: string };
    engineer: string | null;
    dates: {
      submitted_at: string | null;
      scheduled_at: string | null;
      inspected_at: string | null;
      decided_at: string | null;
    };
  }>;
}
