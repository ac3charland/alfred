/**
 * The Comms module's pure domain layer: the queue rules, the derived row markers, the health
 * derivations and handle resolution. Importers take everything from this barrel, the way
 * `lib/habits` is consumed, so a rule has one import path however it is later re-filed.
 *
 * The seed builders (`./fixtures`) are deliberately NOT re-exported here — they are test data,
 * and the barrel is what application code imports.
 */
export {
  QUEUED_TIERS,
  SHELF_ELIGIBLE_FILTER,
  SHELF_LIMIT_MAX,
  SHELF_PAGE_SIZE,
  WATCH_LIMIT_MAX,
  type QueueByTier,
  type QueuedTier,
  groupByTier,
  isQueued,
  isShelved,
  queueCount,
  shelved,
} from './queue';

export {
  EXPIRY_WARNING_DAYS,
  type ExpiryMarker,
  RETENTION_DAYS,
  type RolledUpMarker,
  type RowMarkerKind,
  attachmentNotRead,
  decodeFailed,
  expiresSoon,
  isFiltered,
  isRefused,
  isUnjudged,
  rollUpMarkers,
  rowMarkerKinds,
} from './markers';

export {
  CONVERSATION_GAP_MS,
  type ShelfConversation,
  conversationId,
  groupConversations,
  restOfConversations,
  survivesWithout,
  unfinishedThreads,
} from './conversations';

export {
  ACCOUNT_RECONNECT_GRACE_MS,
  type AccountHealth,
  CLASSIFIER_STALL_MINUTES,
  type ClassifierStall,
  type LastPing,
  accountHealth,
  classifierStalled,
  heldNow,
  lastPing,
} from './health';

export { normalizeHandle, resolvePerson } from './people';

export { type RerunBefore, isReclassifyPending, rerunOutcomeMessage } from './rerun';

export { COMMS_LIVE_WINDOW_MS, COMMS_POLL_MS, isCommsLive } from './live';
