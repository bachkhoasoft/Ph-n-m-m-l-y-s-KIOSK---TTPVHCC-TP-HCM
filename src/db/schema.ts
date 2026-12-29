import { relations } from 'drizzle-orm';
import {
  boolean,
  doublePrecision,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export const sites = pgTable('sites', {
  id: serial('id').primaryKey(),
  siteCode: text('site_code').notNull().unique(), // HCM, BD, VT
  siteName: text('site_name').notNull(),
  address: text('address').notNull(),
  lat: doublePrecision('lat').notNull(),
  lng: doublePrecision('lng').notNull(),
  isOfflineMode: boolean('is_offline_mode').notNull().default(false),
  marqueeText: text('marquee_text').notNull(),
  urgentMarquee: text('urgent_marquee'), // Red urgent footer ticker
  emergencyAlertVi: text('emergency_alert_vi'), // Fullscreen bilingual emergency banner (Section 5.3)
  emergencyAlertEn: text('emergency_alert_en'),
  createdAt: timestamp('created_at').defaultNow(),
});

export const services = pgTable('services', {
  id: serial('id').primaryKey(),
  siteId: integer('site_id')
    .references(() => sites.id)
    .notNull(),
  categoryName: text('category_name').notNull(),
  categoryEn: text('category_en').notNull(),
  categoryIcon: text('category_icon').notNull(), // land, justice, construction, insurance, general, vip
  serviceName: text('service_name').notNull(),
  serviceEn: text('service_en').notNull(),
  prefix: text('prefix').notNull(), // A, B, C, D, F, G, K, V (unique per site per Section 3.1)
  counterMapping: text('counter_mapping').notNull(), // e.g. '01,02,03' or 'ALL'
  estimatedMinutes: integer('estimated_minutes').notNull().default(15),
  maxQuotaPerDay: integer('max_quota_per_day'), // null = unlimited
  isPriorityService: boolean('is_priority_service').notNull().default(false),
  isActive: boolean('is_active').notNull().default(true),
  note: text('note'),
});

export const counters = pgTable('counters', {
  id: serial('id').primaryKey(),
  siteId: integer('site_id')
    .references(() => sites.id)
    .notNull(),
  counterNumber: text('counter_number').notNull(), // 01, 02, 03...
  counterName: text('counter_name').notNull(),
  primaryPrefixes: text('primary_prefixes').notNull(), // e.g. 'A'
  secondaryPrefixes: text('secondary_prefixes').notNull().default(''), // e.g. 'B,K'
  status: text('status').notNull().default('OPEN'), // OPEN, PAUSED, CLOSED
  pauseReason: text('pause_reason'),
  pauseUntil: timestamp('pause_until'),
  staffName: text('staff_name').notNull(),
  staffCode: text('staff_code').notNull(),
  staffTitle: text('staff_title').notNull(),
  staffAvatar: text('staff_avatar').notNull(),
  departmentName: text('department_name').notNull(),
  shiftStartTime: timestamp('shift_start_time').defaultNow(),
  currentTicketId: integer('current_ticket_id'),
  feedbackTicketId: integer('feedback_ticket_id'),
  lastFeedbackStatus: text('last_feedback_status'), // 'PENDING' | 'RECEIVED' | 'NO_RATING' (Section 2.6: officer sees status only, not score)
  transferGuideJson: text('transfer_guide_json'), // Section 3.9: { ticketNumber, toCounterNumber, toDepartment, originCounterNumber, expiresAt }
});

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name'),
  role: text('role').notNull().default('STAFF'), // SUPER_ADMIN, SITE_ADMIN, RECEPTIONIST, STAFF, AUDITOR
  siteId: integer('site_id').references(() => sites.id),
  assignedCounterId: integer('assigned_counter_id'),
  departmentNote: text('department_note'),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow(),
  updatedAt: timestamp('updated_at').defaultNow(),
});

export const configAuditLogs = pgTable('config_audit_logs', {
  id: serial('id').primaryKey(),
  actorUid: text('actor_uid').notNull(),
  actorEmail: text('actor_email').notNull(),
  actorRole: text('actor_role').notNull(),
  siteId: integer('site_id').references(() => sites.id),
  action: text('action').notNull(),
  targetType: text('target_type').notNull(), // SYSTEM_CONFIG, USER, SERVICE, COUNTER, SITE
  targetLabel: text('target_label').notNull(),
  summary: text('summary').notNull(),
  createdAt: timestamp('created_at').notNull().defaultNow(),
});

export const bookings = pgTable('bookings', {
  id: serial('id').primaryKey(),
  bookingCode: text('booking_code').notNull().unique(),
  siteId: integer('site_id')
    .references(() => sites.id)
    .notNull(),
  serviceId: integer('service_id')
    .references(() => services.id)
    .notNull(),
  serviceDate: text('service_date').notNull(), // YYYY-MM-DD
  timeSlot: text('time_slot').notNull(), // e.g. 08:30 - 09:30
  citizenName: text('citizen_name').notNull(),
  citizenPhone: text('citizen_phone').notNull(),
  citizenIdNumber: text('citizen_id_number'),
  status: text('status').notNull().default('BOOKED'), // BOOKED, CHECKED_IN, CANCELLED, EXPIRED
  qrPayload: text('qr_payload').notNull(),
  checkedInTicketId: integer('checked_in_ticket_id'),
  checkedInAt: timestamp('checked_in_at'),
  createdAt: timestamp('created_at').defaultNow(),
});

/**
 * Appendix Section 3.2: Self-declared Priority Pending Slip (XN-xxxx)
 * Not yet in any queue; Receptionist scans/verifies and issues V-xxxx or normal ticket.
 */
export const priorityPendings = pgTable('priority_pendings', {
  id: serial('id').primaryKey(),
  siteId: integer('site_id')
    .references(() => sites.id)
    .notNull(),
  pendingDate: text('pending_date').notNull(), // YYYY-MM-DD
  sequenceNumber: integer('sequence_number').notNull(),
  pendingCode: text('pending_code').notNull(), // XN-0001
  citizenName: text('citizen_name'),
  birthYear: text('birth_year'),
  idSource: text('id_source'), // 'CCCD' | 'VNeID' | null
  status: text('status').notNull().default('PENDING'), // PENDING, APPROVED_VIP, DOWNGRADED_NORMAL, EXPIRED
  issuedTicketId: integer('issued_ticket_id'),
  issuedTicketNumber: text('issued_ticket_number'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
  expiresAt: timestamp('expires_at').notNull(),
  verifiedAt: timestamp('verified_at'),
});

export const tickets = pgTable('tickets', {
  id: serial('id').primaryKey(),
  siteId: integer('site_id')
    .references(() => sites.id)
    .notNull(),
  serviceId: integer('service_id')
    .references(() => services.id)
    .notNull(),
  bookingId: integer('booking_id').references(() => bookings.id),
  ticketDate: text('ticket_date').notNull(), // YYYY-MM-DD
  sequenceNumber: integer('sequence_number').notNull(),
  ticketNumber: text('ticket_number').notNull(), // e.g. A-0001, V-0001
  fullTicketCode: text('full_ticket_code').notNull(), // e.g. HCM-A-0001
  prefix: text('prefix').notNull(), // Department prefix OR 'V' for confirmed priority
  targetPrefix: text('target_prefix'), // For V-xxxx tickets: which department queue it belongs to (e.g. 'A', 'C')
  citizenName: text('citizen_name'),
  citizenIdNumber: text('citizen_id_number'),
  idSource: text('id_source'), // 'CCCD' | 'VNeID' | 'Booking' | null
  // Appendix 3.6: 6-state lifecycle: WAITING -> CALLING -> SERVING -> COMPLETED (+ PENDING_SKIP, CANCELLED)
  status: text('status').notNull().default('WAITING'),
  // Appendix 3.3: 5-tier priority class: 0=Transfer/Return, 1=Confirmed V, 2=Booking, 3=Restored, 4=Normal
  priorityLevel: integer('priority_level').notNull().default(4),
  queueOrder: integer('queue_order').notNull().default(1000),
  // Appendix 3.3 Protection Rule 3: Track exposure in top-3 "Sắp gọi" & overtakes
  shownInUpcoming: boolean('shown_in_upcoming').notNull().default(false),
  overtakeCount: integer('overtake_count').notNull().default(0),
  isLocked: boolean('is_locked').notNull().default(false),
  targetCounterId: integer('target_counter_id'),
  originCounterId: integer('origin_counter_id'),
  isReturned: boolean('is_returned').notNull().default(false),
  lastTransferAt: timestamp('last_transfer_at'),
  lastTransferFromCounterId: integer('last_transfer_from_counter_id'),
  currentCounterId: integer('current_counter_id'),
  // Appendix 3.5: Total calls (1 initial + up to 2 recalls = max 3)
  recallCount: integer('recall_count').notNull().default(0),
  // Appendix 3.4: Manual call logging
  isManualCall: boolean('is_manual_call').notNull().default(false),
  manualCallReason: text('manual_call_reason'),
  overtakenCount: integer('overtaken_count').notNull().default(0),
  // Appendix 3.7: Cancel reason
  cancelReason: text('cancel_reason'),
  issueTime: timestamp('issue_time').notNull().defaultNow(),
  callTime: timestamp('call_time'),
  startTime: timestamp('start_time'), // Set ONLY when "Khách đã đến" or E-Gov "Bắt đầu tiếp nhận" (Section 3.6)
  finishTime: timestamp('finish_time'),
  skippedAt: timestamp('skipped_at'),
  waitSeconds: integer('wait_seconds'),
  serviceSeconds: integer('service_seconds'),
});

export const ticketLogs = pgTable('ticket_logs', {
  id: serial('id').primaryKey(),
  ticketId: integer('ticket_id')
    .references(() => tickets.id)
    .notNull(),
  siteId: integer('site_id')
    .references(() => sites.id)
    .notNull(),
  actionType: text('action_type').notNull(),
  fromCounterId: integer('from_counter_id'),
  toCounterId: integer('to_counter_id'),
  note: text('note'),
  actionTime: timestamp('action_time').notNull().defaultNow(),
});

export const feedbacks = pgTable('feedbacks', {
  id: serial('id').primaryKey(),
  ticketId: integer('ticket_id')
    .references(() => tickets.id)
    .notNull(),
  siteId: integer('site_id')
    .references(() => sites.id)
    .notNull(),
  counterId: integer('counter_id')
    .references(() => counters.id)
    .notNull(),
  staffName: text('staff_name').notNull(),
  // Appendix 3.8: 1..5 (5=Rất hài lòng .. 1=Rất không hài lòng), 0 = Không đánh giá (15s timeout)
  rating: integer('rating').notNull(),
  reasons: text('reasons').notNull().default('[]'),
  comment: text('comment'),
  isSuspectedProxy: boolean('is_suspected_proxy').notNull().default(false), // < 1s after finishTime
  responseMs: integer('response_ms'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
});

export const systemConfig = pgTable('system_config', {
  id: serial('id').primaryKey(),
  startTime: text('start_time').notNull().default('07:30'),
  endTime: text('end_time').notNull().default('16:30'),
  lunchStart: text('lunch_start').notNull().default('11:30'),
  lunchEnd: text('lunch_end').notNull().default('13:30'),
  enforceWorkingHours: boolean('enforce_working_hours').notNull().default(false),
  // Renamed from maxSkippedTimes -> maxCalls (default 3 total calls) per Section 9
  maxSkippedTimes: integer('max_skipped_times').notNull().default(3),
  ticketPadding: integer('ticket_padding').notNull().default(4),
  autoCancelTime: text('auto_cancel_time').notNull().default('17:00:00'),
  // Replaced VIP Delay Steps with Queue group (Section 9)
  vipDelaySteps: integer('vip_delay_steps').notNull().default(2),
  delayPriority: integer('delay_priority').notNull().default(1),
  delayBooking: integer('delay_booking').notNull().default(2),
  delayRestore: integer('delay_restore').notNull().default(3),
  showWindow: integer('show_window').notNull().default(3),
  maxOvertake: integer('max_overtake').notNull().default(3),
  waitLockMinutes: integer('wait_lock_minutes').notNull().default(45),
  recallGapSeconds: integer('recall_gap_seconds').notNull().default(10),
  pendingTimeMinutes: integer('pending_time_minutes').notNull().default(30),
  transferUndoSeconds: integer('transfer_undo_seconds').notNull().default(10),
  allowManualCall: boolean('allow_manual_call').notNull().default(true),
  manualReasonRequired: boolean('manual_reason_required').notNull().default(true),
  manualCallAlertPercent: integer('manual_call_alert_percent').notNull().default(10),
  priorityPendingValidMin: integer('priority_pending_valid_min').notNull().default(30),
  quotaLowPercent: integer('quota_low_percent').notNull().default(10),
  callMergeMode: text('call_merge_mode').notNull().default('sequential'), // 'sequential' (a) | 'batch' (b)
  proxyThresholdMs: integer('proxy_threshold_ms').notNull().default(1000),
  etaRoundingMinutes: integer('eta_rounding_minutes').notNull().default(5),
  waitingAlertThreshold: integer('waiting_alert_threshold').notNull().default(15),
  bookingWindowMinutes: integer('booking_window_minutes').notNull().default(15),
  slotMaxQuota: integer('slot_max_quota').notNull().default(10),
  dailyReportEmails: text('daily_report_emails')
    .notNull()
    .default('lanhdao@tphcm.gov.vn,giamdoc@hcc.tphcm.gov.vn'),
  updatedAt: timestamp('updated_at').defaultNow(),
});

export const sitesRelations = relations(sites, ({ many }) => ({
  services: many(services),
  counters: many(counters),
  bookings: many(bookings),
  tickets: many(tickets),
}));

export const servicesRelations = relations(services, ({ one, many }) => ({
  site: one(sites, {
    fields: [services.siteId],
    references: [sites.id],
  }),
  tickets: many(tickets),
  bookings: many(bookings),
}));

export const ticketsRelations = relations(tickets, ({ one, many }) => ({
  site: one(sites, {
    fields: [tickets.siteId],
    references: [sites.id],
  }),
  service: one(services, {
    fields: [tickets.serviceId],
    references: [services.id],
  }),
  booking: one(bookings, {
    fields: [tickets.bookingId],
    references: [bookings.id],
  }),
  logs: many(ticketLogs),
}));
