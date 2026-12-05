import { useEffect, useRef } from 'react';
import { useSocketStore } from '../store/useSocketStore';

/**
 * Calls `onChange` whenever table availability changes anywhere (booked, released, seated,
 * checked out) via the `tables_updated` socket broadcast, plus a slow poll as a safety net
 * for networks that block WebSockets.
 */
export function useTablesLive(onChange: () => void, pollMs = 30000) {
  const cb = useRef(onChange);
  cb.current = onChange;
  const socket = useSocketStore((s) => s.socket);
  const connect = useSocketStore((s) => s.connect);

  useEffect(() => {
    connect();
  }, [connect]);

  useEffect(() => {
    if (!socket) return undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Several events can arrive together (release = session closed + booking cleared): refresh once
    const handler = () => {
      clearTimeout(timer);
      timer = setTimeout(() => cb.current(), 250);
    };
    socket.on('tables_updated', handler);
    return () => {
      clearTimeout(timer);
      socket.off('tables_updated', handler);
    };
  }, [socket]);

  useEffect(() => {
    if (!pollMs) return undefined;
    const id = setInterval(() => {
      if (!document.hidden) cb.current();
    }, pollMs);
    return () => clearInterval(id);
  }, [pollMs]);
}
