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
  prefix: text('prefix').notNull(), // A, B, C, D, F, G, K, VIP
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
  staffName: text('staff_name').notNull(),
  staffCode: text('staff_code').notNull(),
  staffTitle: text('staff_title').notNull(),
  staffAvatar: text('staff_avatar').notNull(),
  departmentName: text('department_name').notNull(),
  shiftStartTime: timestamp('shift_start_time').defaultNow(),
  currentTicketId: integer('current_ticket_id'),
  feedbackTicketId: integer('feedback_ticket_id'),
});

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  displayName: text('display_name'),
  role: text('role').notNull().default('SUPER_ADMIN'), // SUPER_ADMIN, SITE_ADMIN, STAFF, CITIZEN
  siteId: integer('site_id').references(() => sites.id),
  createdAt: timestamp('created_at').defaultNow(),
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
  createdAt: timestamp('created_at').defaultNow(),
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
  ticketNumber: text('ticket_number').notNull(), // e.g. A-0001
  fullTicketCode: text('full_ticket_code').notNull(), // e.g. HCM-A-0001
  prefix: text('prefix').notNull(),
  citizenName: text('citizen_name'),
  citizenIdNumber: text('citizen_id_number'),
  status: text('status').notNull().default('WAITING'), // WAITING, CALLING, SERVING, COMPLETED, PENDING_SKIP, CANCELLED
  priorityLevel: integer('priority_level').notNull().default(0), // 0 = Walk-in, 1 = VIP/Booking, 2 = Transfer/Return
  queueOrder: integer('queue_order').notNull().default(1000),
  targetCounterId: integer('target_counter_id'),
  originCounterId: integer('origin_counter_id'),
  isReturned: boolean('is_returned').notNull().default(false),
  lastTransferAt: timestamp('last_transfer_at'),
  lastTransferFromCounterId: integer('last_transfer_from_counter_id'),
  currentCounterId: integer('current_counter_id'),
  recallCount: integer('recall_count').notNull().default(0),
  issueTime: timestamp('issue_time').notNull().defaultNow(),
  callTime: timestamp('call_time'),
  startTime: timestamp('start_time'),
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
  rating: integer('rating').notNull(), // 1 = Không hài lòng, 2 = Bình thường, 4 = Hài lòng, 5 = Rất hài lòng
  reasons: text('reasons').notNull().default('[]'), // JSON string array
  comment: text('comment'),
  createdAt: timestamp('created_at').notNull().defaultNow(),
});

export const systemConfig = pgTable('system_config', {
  id: serial('id').primaryKey(),
  startTime: text('start_time').notNull().default('07:30'),
  endTime: text('end_time').notNull().default('16:30'),
  lunchStart: text('lunch_start').notNull().default('11:30'),
  lunchEnd: text('lunch_end').notNull().default('13:30'),
  enforceWorkingHours: boolean('enforce_working_hours').notNull().default(false),
  maxSkippedTimes: integer('max_skipped_times').notNull().default(3),
  ticketPadding: integer('ticket_padding').notNull().default(4),
  autoCancelTime: text('auto_cancel_time').notNull().default('17:00:00'),
  vipDelaySteps: integer('vip_delay_steps').notNull().default(2),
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
