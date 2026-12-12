import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import toast from 'react-hot-toast';
import { sessionApi } from '../api/sessionApi';
import { useSocketStore } from '../store/useSocketStore';

/**
 * Admin-wide bill alerts: a toast whenever a table asks for the bill (on any admin page),
 * plus the number of bills still waiting to be sent (for the sidebar badge).
 */
export function useBillRequestAlerts() {
  const [pending, setPending] = useState(0);
  const socket = useSocketStore((s) => s.socket);
  const joinRoom = useSocketStore((s) => s.joinRoom);
  const navigate = useNavigate();
  const location = useLocation();
  const pathRef = useRef(location.pathname);
  pathRef.current = location.pathname;

  const refresh = useCallback(async () => {
    try {
      const res = await sessionApi.getLiveSessions();
      const list = res.data || [];
      setPending(list.filter((s) => s.order?.billRequested && !s.order.billSentAt && s.order.status !== 'COMPLETED').length);
    } catch {
      /* the badge is best-effort */
    }
  }, []);

  useEffect(() => {
    joinRoom({ role: 'ADMIN' });
    refresh();
    const id = setInterval(refresh, 60_000);
    return () => clearInterval(id);
  }, [joinRoom, refresh]);

  useEffect(() => {
    if (!socket) return undefined;
    const onRequested = (order: any) => {
      refresh();
      const table = order?.tableSession?.table?.name || 'A table';
      // The Live Tables page shows its own queue; elsewhere, pop an alert with a shortcut
      if (pathRef.current.startsWith('/admin/live')) {
        toast(`${table} asked for the bill`, { icon: '🧾' });
        return;
      }
      toast(
        (t) => (
          // eslint-disable-next-line react/jsx-no-useless-fragment
          <span className="flex items-center gap-3">
            <span className="font-semibold">{table} asked for the bill</span>
            <button
              className="px-2.5 py-1 rounded-lg bg-violet-600 text-white text-xs font-bold"
              onClick={() => {
                toast.dismiss(t.id);
                navigate('/admin/live');
              }}
            >
              Review
            </button>
          </span>
        ),
        { icon: '🧾', duration: 10000 }
      );
    };
    socket.on('bill_requested', onRequested);
    socket.on('bill_sent', refresh);
    socket.on('table_session_closed', refresh);
    return () => {
      socket.off('bill_requested', onRequested);
      socket.off('bill_sent', refresh);
      socket.off('table_session_closed', refresh);
    };
  }, [socket, refresh, navigate]);

  return pending;
}
