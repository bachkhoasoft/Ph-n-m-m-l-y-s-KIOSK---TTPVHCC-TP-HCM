import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import { createServer as createViteServer } from 'vite';
import * as dotenv from 'dotenv';
import { requireAuth, requirePermission, type AuthRequest } from './src/middleware/auth.ts';
import { canManageTargetSite } from './src/lib/rbac.ts';
import {
  ForbiddenError,
  createCounterConfig,
  createOrInviteAdminUser,
  createServiceConfig,
  listAdminUsers,
  listConfigAuditLogs,
  listCountersForAdmin,
  listServicesForAdmin,
  recordAuditLog,
  updateAdminUser,
  updateCounterConfig,
  updateServiceConfig,
} from './src/db/admin-config-service.ts';
import {
  CheckInValidationError,
  callNextTicket,
  cancelCurrentTicket,
  checkInBookingAtKiosk,
  completeCurrentTicket,
  createBooking,
  dismissCounterFeedback,
  executeManualCall,
  getAllSites,
  getDashboardAnalytics,
  getRecentBookings,
  getServicesForSite,
  getSiteSnapshot,
  getSystemConfig,
  getTimeSlotsAvailability,
  issuePriorityPending,
  issueWalkInTicket,
  lookupTicketByCode,
  markCustomerArrived,
  previewManualCall,
  recallCurrentTicket,
  restorePendingTicket,
  skipCurrentTicket,
  submitFeedback,
  toggleSiteOfflineMode,
  transferCurrentTicket,
  undoTransferTicket,
  updateCounterStatus,
  updateSiteAlerts,
  updateSiteMarquee,
  updateSystemConfig,
  verifyPriorityPending,
} from './src/db/qms-service.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env['PORT'] || 3000);

interface ClientSubscription {
  ws: WebSocket;
  siteId?: number;
  channel?: string;
}

const clients = new Set<ClientSubscription>();

function broadcastEvent(payload: Record<string, unknown>, targetSiteId?: number) {
  const message = JSON.stringify(payload);
  for (const client of clients) {
    if (client.ws.readyState !== WebSocket.OPEN) continue;
    if (
      targetSiteId === undefined ||
      client.siteId === undefined ||
      client.siteId === targetSiteId ||
      client.channel === 'admin'
    ) {
      client.ws.send(message);
    }
  }
}

async function broadcastSiteRefresh(siteId: number) {
  try {
    const snapshot = await getSiteSnapshot(siteId);
    broadcastEvent({ type: 'site:snapshot', siteId, data: snapshot }, siteId);
    broadcastEvent({ type: 'admin:refresh', siteId });
  } catch (err) {
    console.error('Failed to broadcast site snapshot:', err);
  }
}

function getErrorMessage(err: unknown): string {
  return err instanceof Error ? err.message : 'Đã xảy ra lỗi hệ thống.';
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  const httpServer = http.createServer(app);
  const wss = new WebSocketServer({ server: httpServer, path: '/ws' });

  wss.on('connection', (ws) => {
    const sub: ClientSubscription = { ws };
    clients.add(sub);

    ws.on('message', async (raw) => {
      try {
        const msg = JSON.parse(raw.toString());
        if (msg.type === 'subscribe') {
          if (typeof msg.siteId === 'number') {
            sub.siteId = msg.siteId;
            const snapshot = await getSiteSnapshot(msg.siteId);
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ type: 'site:snapshot', siteId: msg.siteId, data: snapshot }));
            }
          }
          if (typeof msg.channel === 'string') {
            sub.channel = msg.channel;
          }
        }
      } catch (err) {
        console.error('WebSocket message error:', err);
      }
    });

    ws.on('close', () => {
      clients.delete(sub);
    });
  });

  // --- AUTH ROUTES ---
  app.get('/api/auth/me', requireAuth, async (req: AuthRequest, res) => {
    try {
      const all = await listAdminUsers();
      const profile = all.find((u) => u.id === req.actor!.id) ?? null;
      res.json({ user: profile ?? req.actor });
    } catch (err) {
      res.status(500).json({ error: getErrorMessage(err) });
    }
  });

  // --- PUBLIC / MULTI-SITE READ ROUTES ---
  app.get('/api/sites', async (_req, res) => {
    try {
      const data = await getAllSites();
      res.json({ sites: data });
    } catch (err) {
      res.status(500).json({ error: getErrorMessage(err) });
    }
  });

  app.get('/api/sites/:siteId/services', async (req, res) => {
    try {
      const siteId = Number(req.params.siteId);
      if (!Number.isInteger(siteId)) {
        res.status(400).json({ error: 'Mã khu vực không hợp lệ.' });
        return;
      }
      const data = await getServicesForSite(siteId);
      res.json({ services: data });
    } catch (err) {
      res.status(500).json({ error: getErrorMessage(err) });
    }
  });

  app.get('/api/sites/:siteId/snapshot', async (req, res) => {
    try {
      const siteId = Number(req.params.siteId);
      if (!Number.isInteger(siteId)) {
        res.status(400).json({ error: 'Mã khu vực không hợp lệ.' });
        return;
      }
      const snapshot = await getSiteSnapshot(siteId);
      res.json(snapshot);
    } catch (err) {
      res.status(500).json({ error: getErrorMessage(err) });
    }
  });

  app.get('/api/tickets/lookup/:code', async (req, res) => {
    try {
      const ticket = await lookupTicketByCode(req.params.code);
      if (!ticket) {
        res.status(404).json({ error: 'Không tìm thấy số phiếu trong ngày hôm nay.' });
        return;
      }
      res.json({ ticket });
    } catch (err) {
      res.status(500).json({ error: getErrorMessage(err) });
    }
  });

  // --- KIOSK & RECEPTIONIST ROUTES ---
  app.post('/api/kiosk/walk-in', async (req, res) => {
    try {
      const { siteId, serviceId, citizenName, citizenIdNumber, idSource } = req.body ?? {};
      if (!Number.isInteger(Number(siteId)) || !Number.isInteger(Number(serviceId))) {
        res.status(400).json({ error: 'Thiếu thông tin Khu vực hoặc Thủ tục.' });
        return;
      }
      const ticket = await issueWalkInTicket({
        siteId: Number(siteId),
        serviceId: Number(serviceId),
        citizenName: typeof citizenName === 'string' ? citizenName : undefined,
        citizenIdNumber: typeof citizenIdNumber === 'string' ? citizenIdNumber : undefined,
        idSource: typeof idSource === 'string' ? idSource : undefined,
      });
      await broadcastSiteRefresh(ticket.siteId);
      res.status(201).json({ ticket });
    } catch (err) {
      res.status(400).json({ error: getErrorMessage(err) });
    }
  });

  app.post('/api/kiosk/priority-pending', async (req, res) => {
    try {
      const { siteId, citizenName, birthYear, idSource } = req.body ?? {};
      if (!Number.isInteger(Number(siteId))) {
        res.status(400).json({ error: 'Thiếu mã Trung tâm.' });
        return;
      }
      const pending = await issuePriorityPending({
        siteId: Number(siteId),
        citizenName: typeof citizenName === 'string' ? citizenName : undefined,
        birthYear: typeof birthYear === 'string' ? birthYear : undefined,
        idSource: typeof idSource === 'string' ? idSource : undefined,
      });
      await broadcastSiteRefresh(pending.siteId);
      res.status(201).json({ pending });
    } catch (err) {
      res.status(400).json({ error: getErrorMessage(err) });
    }
  });

  app.post('/api/reception/priority-pendings/:pendingId/verify', async (req, res) => {
    try {
      const pendingId = Number(req.params.pendingId);
      const { serviceId, approved } = req.body ?? {};
      if (!Number.isInteger(pendingId) || !Number.isInteger(Number(serviceId))) {
        res.status(400).json({ error: 'Vui lòng chọn lĩnh vực thủ tục để cấp số.' });
        return;
      }
      const result = await verifyPriorityPending({
        pendingId,
        serviceId: Number(serviceId),
        approved: Boolean(approved),
      });
      await broadcastSiteRefresh(result.ticket.siteId);
      res.status(201).json(result);
    } catch (err) {
      res.status(400).json({ error: getErrorMessage(err) });
    }
  });

  app.post('/api/kiosk/check-in', async (req, res) => {
    try {
      const { kioskSiteId, qrInput } = req.body ?? {};
      if (!Number.isInteger(Number(kioskSiteId)) || typeof qrInput !== 'string' || !qrInput.trim()) {
        res.status(400).json({ error: 'Vui lòng quét hoặc nhập mã QR đặt lịch.' });
        return;
      }
      const result = await checkInBookingAtKiosk({
        kioskSiteId: Number(kioskSiteId),
        qrInput,
      });
      await broadcastSiteRefresh(result.ticket.siteId);
      res.status(201).json(result);
    } catch (err) {
      if (err instanceof CheckInValidationError) {
        res.status(400).json({
          error: err.message,
          failedStep: err.failedStep,
          errorCode: err.errorCode,
          details: err.details,
        });
        return;
      }
      res.status(400).json({ error: getErrorMessage(err) });
    }
  });

  // --- MOBILE BOOKING ROUTES ---
  app.get('/api/bookings/slots', async (req, res) => {
    try {
      const siteId = Number(req.query.siteId);
      const serviceId = Number(req.query.serviceId);
      const serviceDate = String(req.query.serviceDate || '');
      if (!Number.isInteger(siteId) || !Number.isInteger(serviceId) || !serviceDate) {
        res.status(400).json({ error: 'Thiếu tham số tra cứu khung giờ.' });
        return;
      }
      const slots = await getTimeSlotsAvailability(siteId, serviceId, serviceDate);
      res.json({ slots });
    } catch (err) {
      res.status(500).json({ error: getErrorMessage(err) });
    }
  });

  app.get('/api/bookings', async (req, res) => {
    try {
      const siteId = req.query.siteId ? Number(req.query.siteId) : undefined;
      const list = await getRecentBookings(siteId);
      res.json({ bookings: list });
    } catch (err) {
      res.status(500).json({ error: getErrorMessage(err) });
    }
  });

  app.post('/api/bookings', async (req, res) => {
    try {
      const { siteId, serviceId, serviceDate, timeSlot, citizenName, citizenPhone, citizenIdNumber } =
        req.body ?? {};
      if (!siteId || !serviceId || !serviceDate || !timeSlot || !citizenName || !citizenPhone) {
        res.status(400).json({ error: 'Vui lòng điền đầy đủ thông tin đặt lịch.' });
        return;
      }
      const booking = await createBooking({
        siteId: Number(siteId),
        serviceId: Number(serviceId),
        serviceDate: String(serviceDate),
        timeSlot: String(timeSlot),
        citizenName: String(citizenName),
        citizenPhone: String(citizenPhone),
        citizenIdNumber: citizenIdNumber ? String(citizenIdNumber) : undefined,
      });
      res.status(201).json({ booking });
    } catch (err) {
      res.status(400).json({ error: getErrorMessage(err) });
    }
  });

  // --- STAFF COUNTER OPERATIONS ---
  app.post('/api/counters/:counterId/call-next', async (req, res) => {
    try {
      const counterId = Number(req.params.counterId);
      const { announcement, siteId } = await callNextTicket(counterId);
      broadcastEvent({ type: 'ticket:called', siteId, data: announcement }, siteId);
      await broadcastSiteRefresh(siteId);
      res.json({ announcement });
    } catch (err) {
      res.status(400).json({ error: getErrorMessage(err) });
    }
  });

  app.post('/api/counters/:counterId/arrived', async (req, res) => {
    try {
      const counterId = Number(req.params.counterId);
      const source = req.body?.source === 'egov' ? 'egov' : 'staff';
      const result = await markCustomerArrived(counterId, source);
      await broadcastSiteRefresh(result.siteId);
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({ error: getErrorMessage(err) });
    }
  });

  app.post('/api/counters/:counterId/recall', async (req, res) => {
    try {
      const counterId = Number(req.params.counterId);
      const { announcement, siteId, recallCount } = await recallCurrentTicket(counterId);
      broadcastEvent({ type: 'ticket:called', siteId, data: announcement }, siteId);
      await broadcastSiteRefresh(siteId);
      res.json({ announcement, recallCount });
    } catch (err) {
      res.status(400).json({ error: getErrorMessage(err) });
    }
  });

  app.post('/api/counters/:counterId/skip', async (req, res) => {
    try {
      const counterId = Number(req.params.counterId);
      const { siteId } = await skipCurrentTicket(counterId);
      await broadcastSiteRefresh(siteId);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: getErrorMessage(err) });
    }
  });

  app.post('/api/counters/:counterId/cancel', async (req, res) => {
    try {
      const counterId = Number(req.params.counterId);
      const reason = String(req.body?.reason || '').trim();
      const { siteId } = await cancelCurrentTicket({ counterId, reason });
      await broadcastSiteRefresh(siteId);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: getErrorMessage(err) });
    }
  });

  app.get('/api/counters/:counterId/manual-preview', async (req, res) => {
    try {
      const counterId = Number(req.params.counterId);
      const q = String(req.query.q || '');
      const preview = await previewManualCall(counterId, q);
      res.json({ preview });
    } catch (err) {
      res.status(400).json({ error: getErrorMessage(err) });
    }
  });

  app.post('/api/counters/:counterId/manual-call', async (req, res) => {
    try {
      const counterId = Number(req.params.counterId);
      const { query, reason } = req.body ?? {};
      const { announcement, siteId } = await executeManualCall({
        counterId,
        rawQuery: String(query || ''),
        reason: typeof reason === 'string' ? reason : undefined,
      });
      broadcastEvent({ type: 'ticket:called', siteId, data: announcement }, siteId);
      await broadcastSiteRefresh(siteId);
      res.json({ announcement });
    } catch (err) {
      res.status(400).json({ error: getErrorMessage(err) });
    }
  });

  app.post('/api/tickets/:ticketId/restore', async (req, res) => {
    try {
      const ticketId = Number(req.params.ticketId);
      const position = req.body?.position === 'tail' ? 'tail' : 'after3';
      const { siteId } = await restorePendingTicket(ticketId, position);
      await broadcastSiteRefresh(siteId);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: getErrorMessage(err) });
    }
  });

  app.post('/api/counters/:counterId/complete', async (req, res) => {
    try {
      const counterId = Number(req.params.counterId);
      const result = await completeCurrentTicket(counterId);
      broadcastEvent(
        {
          type: 'feedback:prompt',
          siteId: result.siteId,
          counterId: result.counterId,
          ticketId: result.ticketId,
        },
        result.siteId,
      );
      await broadcastSiteRefresh(result.siteId);
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({ error: getErrorMessage(err) });
    }
  });

  app.post('/api/counters/:counterId/transfer', async (req, res) => {
    try {
      const fromCounterId = Number(req.params.counterId);
      const { toCounterId, isReturnToOrigin, note } = req.body ?? {};
      if (!Number.isInteger(Number(toCounterId))) {
        res.status(400).json({ error: 'Vui lòng chọn quầy đích để chuyển liên thông.' });
        return;
      }
      const result = await transferCurrentTicket({
        fromCounterId,
        toCounterId: Number(toCounterId),
        isReturnToOrigin: Boolean(isReturnToOrigin),
        note: typeof note === 'string' ? note : undefined,
      });
      broadcastEvent(
        {
          type: 'ticket:transferred',
          siteId: result.siteId,
          ticketNumber: result.ticketNumber,
          toCounterNumber: result.toCounterNumber,
        },
        result.siteId,
      );
      await broadcastSiteRefresh(result.siteId);
      res.json({ ok: true, ...result });
    } catch (err) {
      res.status(400).json({ error: getErrorMessage(err) });
    }
  });

  app.post('/api/counters/:counterId/undo-transfer', async (req, res) => {
    try {
      const counterId = Number(req.params.counterId);
      const ticketId = Number(req.body?.ticketId);
      if (!Number.isInteger(ticketId)) {
        res.status(400).json({ error: 'Thiếu mã số phiếu cần thu hồi.' });
        return;
      }
      const { siteId } = await undoTransferTicket({ counterId, ticketId });
      await broadcastSiteRefresh(siteId);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: getErrorMessage(err) });
    }
  });

  app.patch('/api/counters/:counterId/status', async (req, res) => {
    try {
      const counterId = Number(req.params.counterId);
      const { status, pauseReason, pauseMinutes } = req.body ?? {};
      if (!['OPEN', 'PAUSED', 'CLOSED'].includes(status)) {
        res.status(400).json({ error: 'Trạng thái quầy không hợp lệ.' });
        return;
      }
      const { siteId } = await updateCounterStatus(
        counterId,
        status,
        typeof pauseReason === 'string' ? pauseReason : null,
        pauseMinutes ? Number(pauseMinutes) : null,
      );
      await broadcastSiteRefresh(siteId);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: getErrorMessage(err) });
    }
  });

  // --- FEEDBACK TABLET (5-level + 0 timeout) ---
  app.post('/api/feedback', async (req, res) => {
    try {
      const { counterId, ticketId, rating, reasons, comment } = req.body ?? {};
      if (!counterId || !ticketId || rating === undefined || rating === null) {
        res.status(400).json({ error: 'Thiếu thông tin đánh giá.' });
        return;
      }
      const result = await submitFeedback({
        counterId: Number(counterId),
        ticketId: Number(ticketId),
        rating: Number(rating),
        reasons: Array.isArray(reasons) ? reasons.map(String) : [],
        comment: typeof comment === 'string' ? comment : undefined,
      });
      await broadcastSiteRefresh(result.siteId);
      res.status(201).json(result);
    } catch (err) {
      res.status(400).json({ error: getErrorMessage(err) });
    }
  });

  app.post('/api/counters/:counterId/dismiss-feedback', async (req, res) => {
    try {
      const counterId = Number(req.params.counterId);
      const { siteId } = await dismissCounterFeedback(counterId);
      await broadcastSiteRefresh(siteId);
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: getErrorMessage(err) });
    }
  });

  // --- ADMIN DASHBOARD & CONFIG ROUTES ---
  app.get('/api/admin/analytics', async (req, res) => {
    try {
      const siteId = req.query.siteId ? Number(req.query.siteId) : undefined;
      const analytics = await getDashboardAnalytics(siteId);
      res.json(analytics);
    } catch (err) {
      res.status(500).json({ error: getErrorMessage(err) });
    }
  });

  app.get('/api/admin/config', async (_req, res) => {
    try {
      const config = await getSystemConfig();
      res.json({ config });
    } catch (err) {
      res.status(500).json({ error: getErrorMessage(err) });
    }
  });

  app.put(
    '/api/admin/config',
    requireAuth,
    requirePermission('manage_global_config'),
    async (req: AuthRequest, res) => {
      try {
        const config = await updateSystemConfig(req.body ?? {});
        await recordAuditLog({
          actor: req.actor!,
          siteId: null,
          action: 'UPDATE_GLOBAL_CONFIG',
          targetType: 'SYSTEM_CONFIG',
          targetLabel: 'Tham số Hệ thống TP',
          summary: `Cập nhật tham số toàn TP (giờ ${config.startTime}–${config.endTime}, giãn cách gọi lại ${config.recallGapSeconds}s, chế độ loa ${config.callMergeMode})`,
        });
        const allSites = await getAllSites();
        for (const s of allSites) {
          await broadcastSiteRefresh(s.id);
        }
        res.json({ config });
      } catch (err) {
        res
          .status(err instanceof ForbiddenError ? 403 : 400)
          .json({ error: getErrorMessage(err) });
      }
    },
  );

  app.patch(
    '/api/admin/sites/:siteId/offline',
    requireAuth,
    requirePermission('manage_failover_alerts'),
    async (req: AuthRequest, res) => {
      try {
        const siteId = Number(req.params.siteId);
        if (!Number.isInteger(siteId)) {
          res.status(400).json({ error: 'Mã Trung tâm không hợp lệ.' });
          return;
        }
        if (!canManageTargetSite(req.actor!, siteId)) {
          res.status(403).json({
            error: 'Bạn chỉ được điều khiển chế độ Offline Edge trong Trung tâm phụ trách.',
          });
          return;
        }
        const isOfflineMode = Boolean(req.body?.isOfflineMode);
        const site = await toggleSiteOfflineMode(siteId, isOfflineMode);
        await recordAuditLog({
          actor: req.actor!,
          siteId,
          action: isOfflineMode ? 'ENABLE_OFFLINE_EDGE' : 'RESTORE_CLOUD_SYNC',
          targetType: 'SITE',
          targetLabel: `${site.siteCode} · ${site.siteName}`,
          summary: isOfflineMode
            ? `Kích hoạt chế độ dự phòng Offline Edge cho ${site.siteCode}`
            : `Khôi phục đồng bộ Cloud trực tuyến cho ${site.siteCode}`,
        });
        await broadcastSiteRefresh(siteId);
        res.json({ site });
      } catch (err) {
        res
          .status(err instanceof ForbiddenError ? 403 : 400)
          .json({ error: getErrorMessage(err) });
      }
    },
  );

  app.patch(
    '/api/admin/sites/:siteId/marquee',
    requireAuth,
    requirePermission('manage_marquee'),
    async (req: AuthRequest, res) => {
      try {
        const siteId = Number(req.params.siteId);
        if (!Number.isInteger(siteId)) {
          res.status(400).json({ error: 'Mã Trung tâm không hợp lệ.' });
          return;
        }
        if (!canManageTargetSite(req.actor!, siteId)) {
          res.status(403).json({
            error: 'Bạn chỉ được cập nhật thông báo TV Sảnh trong Trung tâm phụ trách.',
          });
          return;
        }
        const marqueeText = String(req.body?.marqueeText || '').trim();
        if (!marqueeText) {
          res.status(400).json({ error: 'Nội dung thông báo chân trang không được để trống.' });
          return;
        }
        const site = await updateSiteMarquee(siteId, marqueeText);
        await recordAuditLog({
          actor: req.actor!,
          siteId,
          action: 'UPDATE_MARQUEE',
          targetType: 'SITE',
          targetLabel: `${site.siteCode} · TV Sảnh`,
          summary: `Cập nhật chữ chạy thường kỳ TV Sảnh ${site.siteCode}: "${marqueeText.slice(0, 80)}"`,
        });
        await broadcastSiteRefresh(siteId);
        res.json({ site });
      } catch (err) {
        res
          .status(err instanceof ForbiddenError ? 403 : 400)
          .json({ error: getErrorMessage(err) });
      }
    },
  );

  app.patch(
    '/api/admin/sites/:siteId/alerts',
    requireAuth,
    requirePermission('manage_failover_alerts'),
    async (req: AuthRequest, res) => {
      try {
        const siteId = Number(req.params.siteId);
        if (!Number.isInteger(siteId)) {
          res.status(400).json({ error: 'Mã Trung tâm không hợp lệ.' });
          return;
        }
        if (!canManageTargetSite(req.actor!, siteId)) {
          res.status(403).json({
            error: 'Bạn chỉ được phát/tắt cảnh báo khẩn trong Trung tâm phụ trách.',
          });
          return;
        }
        const { urgentMarquee, emergencyAlertVi, emergencyAlertEn } = req.body ?? {};
        const site = await updateSiteAlerts(siteId, {
          urgentMarquee:
            urgentMarquee !== undefined ? (urgentMarquee ? String(urgentMarquee) : null) : undefined,
          emergencyAlertVi:
            emergencyAlertVi !== undefined
              ? emergencyAlertVi
                ? String(emergencyAlertVi)
                : null
              : undefined,
          emergencyAlertEn:
            emergencyAlertEn !== undefined
              ? emergencyAlertEn
                ? String(emergencyAlertEn)
                : null
              : undefined,
        });
        const cleared = !site.urgentMarquee && !site.emergencyAlertVi;
        await recordAuditLog({
          actor: req.actor!,
          siteId,
          action: cleared ? 'CLEAR_TV_ALERTS' : 'PUBLISH_TV_ALERTS',
          targetType: 'SITE',
          targetLabel: `${site.siteCode} · Cảnh báo TV`,
          summary: cleared
            ? `Tắt toàn bộ cảnh báo khẩn TV Sảnh ${site.siteCode}`
            : `Phát cảnh báo khẩn lên TV Sảnh ${site.siteCode}`,
        });
        await broadcastSiteRefresh(siteId);
        res.json({ site });
      } catch (err) {
        res
          .status(err instanceof ForbiddenError ? 403 : 400)
          .json({ error: getErrorMessage(err) });
      }
    },
  );

  // --- ROLE-BASED CONFIGURATION & ACCOUNT MANAGEMENT ROUTES ---
  app.get('/api/admin/users', async (req, res) => {
    try {
      const siteId = req.query.siteId ? Number(req.query.siteId) : undefined;
      const list = await listAdminUsers(Number.isInteger(siteId) ? siteId : undefined);
      res.json({ users: list });
    } catch (err) {
      res.status(500).json({ error: getErrorMessage(err) });
    }
  });

  app.post(
    '/api/admin/users',
    requireAuth,
    requirePermission('manage_users_site'),
    async (req: AuthRequest, res) => {
      try {
        const { email, displayName, role, siteId, assignedCounterId, departmentNote } =
          req.body ?? {};
        const created = await createOrInviteAdminUser(req.actor!, {
          email: String(email || ''),
          displayName: String(displayName || ''),
          role: String(role || ''),
          siteId: siteId ? Number(siteId) : null,
          assignedCounterId: assignedCounterId ? Number(assignedCounterId) : null,
          departmentNote: typeof departmentNote === 'string' ? departmentNote : null,
        });
        res.status(201).json({ user: created });
      } catch (err) {
        res
          .status(err instanceof ForbiddenError ? 403 : 400)
          .json({ error: getErrorMessage(err) });
      }
    },
  );

  app.patch(
    '/api/admin/users/:userId',
    requireAuth,
    requirePermission('manage_users_site'),
    async (req: AuthRequest, res) => {
      try {
        const userId = Number(req.params.userId);
        if (!Number.isInteger(userId)) {
          res.status(400).json({ error: 'Mã tài khoản không hợp lệ.' });
          return;
        }
        const { displayName, role, siteId, assignedCounterId, departmentNote, isActive } =
          req.body ?? {};
        const updated = await updateAdminUser(req.actor!, userId, {
          displayName: typeof displayName === 'string' ? displayName : undefined,
          role: typeof role === 'string' ? role : undefined,
          siteId: siteId === undefined ? undefined : siteId === null ? null : Number(siteId),
          assignedCounterId:
            assignedCounterId === undefined
              ? undefined
              : assignedCounterId === null
              ? null
              : Number(assignedCounterId),
          departmentNote:
            departmentNote === undefined
              ? undefined
              : departmentNote === null
              ? null
              : String(departmentNote),
          isActive: isActive === undefined ? undefined : Boolean(isActive),
        });
        res.json({ user: updated });
      } catch (err) {
        res
          .status(err instanceof ForbiddenError ? 403 : 400)
          .json({ error: getErrorMessage(err) });
      }
    },
  );

  app.get('/api/admin/services', async (req, res) => {
    try {
      const siteId = req.query.siteId ? Number(req.query.siteId) : undefined;
      const list = await listServicesForAdmin(Number.isInteger(siteId) ? siteId : undefined);
      res.json({ services: list });
    } catch (err) {
      res.status(500).json({ error: getErrorMessage(err) });
    }
  });

  app.post(
    '/api/admin/services',
    requireAuth,
    requirePermission('manage_services'),
    async (req: AuthRequest, res) => {
      try {
        const body = req.body ?? {};
        const created = await createServiceConfig(req.actor!, {
          siteId: Number(body.siteId),
          categoryName: String(body.categoryName || ''),
          categoryEn: typeof body.categoryEn === 'string' ? body.categoryEn : undefined,
          categoryIcon: typeof body.categoryIcon === 'string' ? body.categoryIcon : undefined,
          serviceName: String(body.serviceName || ''),
          serviceEn: typeof body.serviceEn === 'string' ? body.serviceEn : undefined,
          prefix: String(body.prefix || ''),
          counterMapping: String(body.counterMapping || '01'),
          estimatedMinutes: Number(body.estimatedMinutes || 15),
          maxQuotaPerDay:
            body.maxQuotaPerDay === '' || body.maxQuotaPerDay === null || body.maxQuotaPerDay === undefined
              ? null
              : Number(body.maxQuotaPerDay),
          note: typeof body.note === 'string' ? body.note : null,
        });
        await broadcastSiteRefresh(created.siteId);
        res.status(201).json({ service: created });
      } catch (err) {
        res
          .status(err instanceof ForbiddenError ? 403 : 400)
          .json({ error: getErrorMessage(err) });
      }
    },
  );

  app.patch(
    '/api/admin/services/:serviceId',
    requireAuth,
    requirePermission('manage_services'),
    async (req: AuthRequest, res) => {
      try {
        const serviceId = Number(req.params.serviceId);
        if (!Number.isInteger(serviceId)) {
          res.status(400).json({ error: 'Mã thủ tục không hợp lệ.' });
          return;
        }
        const body = req.body ?? {};
        const updated = await updateServiceConfig(req.actor!, serviceId, {
          serviceName: typeof body.serviceName === 'string' ? body.serviceName : undefined,
          categoryName: typeof body.categoryName === 'string' ? body.categoryName : undefined,
          counterMapping: typeof body.counterMapping === 'string' ? body.counterMapping : undefined,
          estimatedMinutes:
            body.estimatedMinutes !== undefined ? Number(body.estimatedMinutes) : undefined,
          maxQuotaPerDay:
            body.maxQuotaPerDay === undefined
              ? undefined
              : body.maxQuotaPerDay === '' || body.maxQuotaPerDay === null
              ? null
              : Number(body.maxQuotaPerDay),
          isActive: body.isActive !== undefined ? Boolean(body.isActive) : undefined,
          note:
            body.note === undefined ? undefined : body.note === null ? null : String(body.note),
        });
        await broadcastSiteRefresh(updated.siteId);
        res.json({ service: updated });
      } catch (err) {
        res
          .status(err instanceof ForbiddenError ? 403 : 400)
          .json({ error: getErrorMessage(err) });
      }
    },
  );

  app.get('/api/admin/counters', async (req, res) => {
    try {
      const siteId = req.query.siteId ? Number(req.query.siteId) : undefined;
      const list = await listCountersForAdmin(Number.isInteger(siteId) ? siteId : undefined);
      res.json({ counters: list });
    } catch (err) {
      res.status(500).json({ error: getErrorMessage(err) });
    }
  });

  app.post(
    '/api/admin/counters',
    requireAuth,
    requirePermission('manage_counters'),
    async (req: AuthRequest, res) => {
      try {
        const body = req.body ?? {};
        const created = await createCounterConfig(req.actor!, {
          siteId: Number(body.siteId),
          counterNumber: String(body.counterNumber || ''),
          counterName: String(body.counterName || ''),
          primaryPrefixes: String(body.primaryPrefixes || ''),
          secondaryPrefixes: typeof body.secondaryPrefixes === 'string' ? body.secondaryPrefixes : '',
          staffName: String(body.staffName || ''),
          staffCode: String(body.staffCode || ''),
          staffTitle: typeof body.staffTitle === 'string' ? body.staffTitle : undefined,
          departmentName: String(body.departmentName || ''),
        });
        await broadcastSiteRefresh(created.siteId);
        res.status(201).json({ counter: created });
      } catch (err) {
        res
          .status(err instanceof ForbiddenError ? 403 : 400)
          .json({ error: getErrorMessage(err) });
      }
    },
  );

  app.patch(
    '/api/admin/counters/:counterId',
    requireAuth,
    requirePermission('manage_counters'),
    async (req: AuthRequest, res) => {
      try {
        const counterId = Number(req.params.counterId);
        if (!Number.isInteger(counterId)) {
          res.status(400).json({ error: 'Mã quầy không hợp lệ.' });
          return;
        }
        const body = req.body ?? {};
        const updated = await updateCounterConfig(req.actor!, counterId, {
          counterName: typeof body.counterName === 'string' ? body.counterName : undefined,
          primaryPrefixes:
            typeof body.primaryPrefixes === 'string' ? body.primaryPrefixes : undefined,
          secondaryPrefixes:
            typeof body.secondaryPrefixes === 'string' ? body.secondaryPrefixes : undefined,
          staffName: typeof body.staffName === 'string' ? body.staffName : undefined,
          staffCode: typeof body.staffCode === 'string' ? body.staffCode : undefined,
          staffTitle: typeof body.staffTitle === 'string' ? body.staffTitle : undefined,
          departmentName:
            typeof body.departmentName === 'string' ? body.departmentName : undefined,
          status:
            body.status === 'OPEN' || body.status === 'PAUSED' || body.status === 'CLOSED'
              ? body.status
              : undefined,
        });
        await broadcastSiteRefresh(updated.siteId);
        res.json({ counter: updated });
      } catch (err) {
        res
          .status(err instanceof ForbiddenError ? 403 : 400)
          .json({ error: getErrorMessage(err) });
      }
    },
  );

  app.get('/api/admin/audit-logs', async (req, res) => {
    try {
      const siteId = req.query.siteId ? Number(req.query.siteId) : undefined;
      const limit = req.query.limit ? Math.min(100, Math.max(5, Number(req.query.limit))) : 40;
      const logs = await listConfigAuditLogs(Number.isInteger(siteId) ? siteId : undefined, limit);
      res.json({ logs });
    } catch (err) {
      res.status(500).json({ error: getErrorMessage(err) });
    }
  });

  // --- VITE / STATIC SERVING ---
  if (process.env['NODE_ENV'] !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`HCMC Multi-site QMS server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start QMS server:', err);
  process.exit(1);
});
