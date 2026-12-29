import { useEffect, useRef, useState } from 'react';
import type { CallAnnouncementEvent, SiteSnapshotDTO } from '../types/qms';

interface UseQmsSocketOptions {
  siteId?: number;
  channel?: 'site' | 'admin';
  onSnapshot?: (snapshot: SiteSnapshotDTO) => void;
  onTicketCalled?: (event: CallAnnouncementEvent) => void;
  onFeedbackPrompt?: (payload: { counterId: number; ticketId: number }) => void;
  onAdminRefresh?: () => void;
}

export function useQmsSocket(options: UseQmsSocketOptions) {
  const [connected, setConnected] = useState(false);
  const wsRef = useRef<WebSocket | null>(null);
  const callbacksRef = useRef(options);
  callbacksRef.current = options;

  useEffect(() => {
    let active = true;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;

    const connect = () => {
      if (!active) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const url = `${protocol}//${window.location.host}/ws`;
      const ws = new WebSocket(url);
      wsRef.current = ws;

      ws.onopen = () => {
        if (!active) return;
        setConnected(true);
        ws.send(
          JSON.stringify({
            type: 'subscribe',
            siteId: callbacksRef.current.siteId,
            channel: callbacksRef.current.channel ?? 'site',
          }),
        );
      };

      ws.onmessage = (event) => {
        if (!active) return;
        try {
          const msg = JSON.parse(event.data);
          if (msg.type === 'site:snapshot' && msg.data) {
            if (
              callbacksRef.current.siteId === undefined ||
              msg.siteId === callbacksRef.current.siteId
            ) {
              callbacksRef.current.onSnapshot?.(msg.data);
            }
          } else if (msg.type === 'ticket:called' && msg.data) {
            callbacksRef.current.onTicketCalled?.(msg.data);
          } else if (msg.type === 'feedback:prompt') {
            callbacksRef.current.onFeedbackPrompt?.({
              counterId: msg.counterId,
              ticketId: msg.ticketId,
            });
          } else if (msg.type === 'admin:refresh') {
            callbacksRef.current.onAdminRefresh?.();
          }
        } catch {
          // Ignore malformed ws messages
        }
      };

      ws.onclose = () => {
        if (!active) return;
        setConnected(false);
        reconnectTimer = setTimeout(connect, 2000);
      };

      ws.onerror = () => {
        ws.close();
      };
    };

    connect();

    return () => {
      active = false;
      if (reconnectTimer) clearTimeout(reconnectTimer);
      wsRef.current?.close();
    };
  }, [options.siteId, options.channel]);

  return { connected };
}
