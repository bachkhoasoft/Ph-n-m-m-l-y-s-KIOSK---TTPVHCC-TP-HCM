export type SiteCode = 'HCM' | 'BD' | 'VT';

export type TouchpointView =
  | 'kiosk'
  | 'mobile'
  | 'staff'
  | 'lobby-tv'
  | 'counter-display'
  | 'feedback-tablet'
  | 'admin';

export interface SiteDTO {
  id: number;
  siteCode: string;
  siteName: string;
  address: string;
  lat: number;
  lng: number;
  isOfflineMode: boolean;
  marqueeText: string;
}

export interface ServiceDTO {
  id: number;
  siteId: number;
  categoryName: string;
  categoryEn: string;
  categoryIcon: string;
  serviceName: string;
  serviceEn: string;
  prefix: string;
  counterMapping: string;
  estimatedMinutes: number;
  maxQuotaPerDay: number | null;
  isPriorityService: boolean;
  isActive: boolean;
  note: string | null;
  todayCount?: number;
  waitingCount?: number;
}

export interface CounterDTO {
  id: number;
  siteId: number;
  counterNumber: string;
  counterName: string;
  primaryPrefixes: string;
  secondaryPrefixes: string;
  status: 'OPEN' | 'PAUSED' | 'CLOSED';
  staffName: string;
  staffCode: string;
  staffTitle: string;
  staffAvatar: string;
  departmentName: string;
  shiftStartTime: string | null;
  currentTicketId: number | null;
  feedbackTicketId: number | null;
  currentTicket?: TicketDTO | null;
  feedbackTicket?: TicketDTO | null;
  upcomingTickets?: TicketDTO[];
  waitingCount?: number;
  estimatedWaitMinutes?: number;
}

export interface TicketDTO {
  id: number;
  siteId: number;
  siteCode?: string;
  siteName?: string;
  serviceId: number;
  serviceName?: string;
  categoryName?: string;
  estimatedMinutes?: number;
  bookingId: number | null;
  ticketDate: string;
  sequenceNumber: number;
  ticketNumber: string;
  fullTicketCode: string;
  prefix: string;
  citizenName: string | null;
  citizenIdNumber: string | null;
  status: 'WAITING' | 'CALLING' | 'SERVING' | 'COMPLETED' | 'PENDING_SKIP' | 'CANCELLED';
  priorityLevel: number;
  queueOrder: number;
  targetCounterId: number | null;
  originCounterId: number | null;
  originCounterNumber?: string | null;
  isReturned: boolean;
  lastTransferAt: string | null;
  lastTransferFromCounterId: number | null;
  currentCounterId: number | null;
  currentCounterNumber?: string | null;
  recallCount: number;
  issueTime: string;
  callTime: string | null;
  startTime: string | null;
  finishTime: string | null;
  skippedAt: string | null;
  waitSeconds: number | null;
  serviceSeconds: number | null;
  waitingAhead?: number;
}

export interface BookingDTO {
  id: number;
  bookingCode: string;
  siteId: number;
  siteCode?: string;
  siteName?: string;
  serviceId: number;
  serviceName?: string;
  prefix?: string;
  serviceDate: string;
  timeSlot: string;
  citizenName: string;
  citizenPhone: string;
  citizenIdNumber: string | null;
  status: 'BOOKED' | 'CHECKED_IN' | 'CANCELLED' | 'EXPIRED';
  qrPayload: string;
  checkedInTicketId: number | null;
  createdAt: string;
}

export interface FeedbackDTO {
  id: number;
  ticketId: number;
  ticketNumber?: string;
  siteId: number;
  siteCode?: string;
  siteName?: string;
  counterId: number;
  counterNumber?: string;
  staffName: string;
  rating: number;
  reasons: string[];
  comment: string | null;
  createdAt: string;
}

export interface SystemConfigDTO {
  id: number;
  startTime: string;
  endTime: string;
  lunchStart: string;
  lunchEnd: string;
  enforceWorkingHours: boolean;
  maxSkippedTimes: number;
  ticketPadding: number;
  autoCancelTime: string;
  vipDelaySteps: number;
  waitingAlertThreshold: number;
  bookingWindowMinutes: number;
  slotMaxQuota: number;
  dailyReportEmails: string;
}

export interface CallAnnouncementEvent {
  ticketId: number;
  siteId: number;
  siteCode: string;
  ticketNumber: string;
  fullTicketCode: string;
  counterId: number;
  counterNumber: string;
  counterName: string;
  serviceName: string;
  isRecall: boolean;
  isReturn: boolean;
  timestamp: string;
}

export interface SiteSnapshotDTO {
  site: SiteDTO;
  services: ServiceDTO[];
  counters: CounterDTO[];
  waitingTickets: TicketDTO[];
  pendingTickets: TicketDTO[];
  recentCalled: Array<{
    ticketId: number;
    ticketNumber: string;
    fullTicketCode: string;
    counterNumber: string;
    serviceName: string;
    status: string;
    priorityLevel: number;
    callTime: string;
  }>;
  recentTransfersByCounter: Record<
    number,
    {
      ticketId: number;
      ticketNumber: string;
      toCounterNumber: string;
      transferredAt: string;
    }
  >;
  config: SystemConfigDTO;
}

export interface DashboardAnalyticsDTO {
  summary: {
    totalIssued: number;
    waiting: number;
    serving: number;
    completed: number;
    missedOrCancelled: number;
    avgWaitMinutes: number;
    avgHandleMinutes: number;
    avgRating: number;
    totalFeedbacks: number;
    negativeFeedbacks: number;
    waitingAlertThreshold: number;
  };
  siteComparison: Array<{
    siteId: number;
    siteCode: string;
    siteName: string;
    isOfflineMode: boolean;
    totalIssued: number;
    waiting: number;
    serving: number;
    completed: number;
    avgWaitMinutes: number;
    avgHandleMinutes: number;
    avgRating: number;
  }>;
  counterHeatmap: Array<{
    counterId: number;
    siteId: number;
    siteCode: string;
    counterNumber: string;
    counterName: string;
    staffName: string;
    staffCode: string;
    departmentName: string;
    status: 'OPEN' | 'PAUSED' | 'CLOSED';
    currentTicketNumber: string | null;
    waitingCount: number;
    avgWaitMinutes: number;
    isCongested: boolean;
  }>;
  staffPerformance: Array<{
    counterId: number;
    siteCode: string;
    counterNumber: string;
    staffName: string;
    staffCode: string;
    departmentName: string;
    totalCalled: number;
    totalCompleted: number;
    avgHandleMinutes: number;
    workingHours: number;
    efficiencyPercent: number;
    poorRatingsCount: number;
    avgRating: number;
  }>;
  serviceWaitStats: Array<{
    serviceName: string;
    prefix: string;
    totalIssued: number;
    avgWaitMinutes: number;
    slaMinutes: number;
  }>;
  waitDistribution: Array<{
    bucket: string;
    count: number;
    percent: number;
  }>;
  hourlyTraffic: Array<{
    hour: string;
    walkIn: number;
    booking: number;
    total: number;
  }>;
  weekdayTraffic: Array<{
    day: string;
    currentMonth: number;
    previousMonth: number;
  }>;
  recentNegativeFeedbacks: FeedbackDTO[];
  config: SystemConfigDTO;
}

export interface TimeSlotDTO {
  slot: string;
  period: 'Sáng' | 'Chiều';
  bookedCount: number;
  maxQuota: number;
  isFull: boolean;
  isImmediate?: boolean;
}
