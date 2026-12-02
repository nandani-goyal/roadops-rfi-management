import { ApiError } from '../api/client';
import { formatChainage } from '../lib/chainage';

interface ErrorBannerProps {
  error: ApiError | string | null;
}

export function ErrorBanner({ error }: ErrorBannerProps) {
  if (!error) {
    return null;
  }

  const reason = typeof error === 'string' ? error : error.reason;
  const missing = typeof error === 'string' ? undefined : error.details?.missing;

  return (
    <div className="error-banner" role="alert">
      <div>{reason}</div>
      {missing && missing.length > 0 && (
        <ul className="error-banner-list mono">
          {missing.map((m, idx) => (
            <li key={`${m.start_m}-${m.end_m}-${idx}`}>
              {formatChainage(m.start_m)} – {formatChainage(m.end_m)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
