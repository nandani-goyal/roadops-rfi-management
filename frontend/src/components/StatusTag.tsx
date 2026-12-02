import { RfiStatus } from '../api/client';

interface StatusTagProps {
  status: RfiStatus | string;
}

function getStatusClass(status: string): string {
  switch (status) {
    case 'Approved':
      return 'status-tag status-approved';
    case 'Submitted':
    case 'Scheduled':
    case 'Inspected':
      return 'status-tag status-inspection';
    case 'Rejected':
    case 'Partly approved':
      return 'status-tag status-rejected';
    case 'Draft':
    default:
      return 'status-tag status-draft';
  }
}

export function StatusTag({ status }: StatusTagProps) {
  return <span className={getStatusClass(status)}>{status}</span>;
}
