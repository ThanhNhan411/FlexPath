import { useEffect, useState } from 'react';
import { CloudOff, RefreshCw } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { subscribePending } from '../lib/offlineSync';

/** Small status pill: shown while offline, and while saved changes are still waiting to sync. */
export default function OfflineIndicator() {
  const online = useOnlineStatus();
  const [pending, setPending] = useState(0);

  useEffect(() => subscribePending(setPending), []);

  if (online && pending === 0) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-24 md:bottom-6 left-1/2 -translate-x-1/2 z-[80] px-4 py-2 rounded-full bg-zinc-900/95 border border-white/10 shadow-xl flex items-center gap-2 text-[11px] font-mono"
    >
      {online ? (
        <>
          <RefreshCw className="w-3.5 h-3.5 text-accent animate-spin" />
          <span>Đang đồng bộ {pending} thay đổi…</span>
        </>
      ) : (
        <>
          <CloudOff className="w-3.5 h-3.5 text-amber-400" />
          <span>
            Đang offline{pending > 0 ? ` • ${pending} thay đổi chờ đồng bộ` : ' • thay đổi sẽ được lưu khi có mạng'}
          </span>
        </>
      )}
    </div>
  );
}
