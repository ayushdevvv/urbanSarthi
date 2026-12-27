import { AlertTriangle, Info } from 'lucide-react';
import { useApp } from '../../context/AppContext.jsx';

export default function Toast() {
  const { toast } = useApp();
  return <div className="us-toast-region" role="status" aria-live="polite">{toast && <div className="toast"><Info size={16} aria-hidden="true"/>{toast}</div>}</div>;
}

export function ErrorNotice({ message, onRetry }) {
  if (!message) return null;
  return <div className="notice notice-error" role="alert"><AlertTriangle size={16} aria-hidden="true"/><span>{message}</span>{onRetry && <button type="button" onClick={onRetry}>Try again</button>}</div>;
}

export function EmptyState({ title = 'Nothing to show yet', description = '', action = null }) {
  return <div className="empty-state"><b>{title}</b>{description && <p>{description}</p>}{action}</div>;
}
