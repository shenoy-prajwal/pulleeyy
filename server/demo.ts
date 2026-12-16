// Sample data from the design: six small services, the contracts between them, and sixteen pull
// requests. Used when the user picks "Explore with sample data" (or PULLEEYY_DEMO=1).

import type { ChangeKind, Dashboard, FileChange, GraphNode, Link, LinkedPr, PrSummary, Related, RelatedGraph, RepoChoice, ReviewData, Risk, Setup, Severity, SymbolChange, Via } from '../shared/types.js';
import { dependentsOf, relatedFor } from './analysis/contracts.js';

export const SAMPLE_OWNER = 'acme';
export const SAMPLE_USER = '@sample-user';

interface RepoSpec {
  groups: Record<string, string[]>;
  gl: Record<string, string>;
  dirs: Record<string, string>;
  ext: Record<string, string>;
  fresh?: string[];
  deps: Record<string, string[]>;
  syms?: Record<string, string[]>;
}

const REPOS: Record<string, RepoSpec> = {
  'orders-api': {
    groups: {
      api: ['routes/orders', 'routes/refunds', 'routes/health', 'middleware/auth', 'middleware/rate-limit'],
      domain: ['OrderService', 'RefundService', 'PricingEngine', 'InventoryClient', 'NotificationService'],
      infra: ['db/client', 'db/migrations', 'cache/redis', 'queue/publisher', 'queue/consumer'],
      shared: ['config', 'logger', 'errors', 'validators', 'types'],
    },
    gl: { api: 'API', domain: 'Domain', infra: 'Infrastructure', shared: 'Shared' },
    dirs: { api: 'src/api/', domain: 'src/domain/', infra: 'src/infra/', shared: 'src/shared/' },
    ext: { api: '.ts', domain: '.ts', infra: '.ts', shared: '.ts' },
    deps: {
      'routes/orders': ['OrderService', 'middleware/auth', 'validators'],
      'routes/refunds': ['RefundService', 'middleware/auth', 'validators'],
      'routes/health': ['db/client', 'cache/redis'],
      'middleware/auth': ['config', 'errors'],
      'middleware/rate-limit': ['cache/redis', 'config'],
      OrderService: ['PricingEngine', 'InventoryClient', 'db/client', 'queue/publisher', 'logger'],
      RefundService: ['OrderService', 'db/client', 'NotificationService', 'errors'],
      PricingEngine: ['config', 'types'],
      InventoryClient: ['config', 'logger', 'cache/redis'],
      NotificationService: ['queue/publisher', 'logger'],
      'db/client': ['config', 'logger'],
      'db/migrations': ['db/client'],
      'cache/redis': ['config'],
      'queue/publisher': ['config'],
      'queue/consumer': ['NotificationService', 'logger', 'db/client'],
      validators: ['types', 'errors'],
      errors: ['types'],
      logger: ['config'],
    },
    syms: {
      RefundService: ['refundPartial', 'refundFull', 'validateRefund', 'recordLedger'],
      'routes/refunds': ['postRefund', 'getRefund'],
      'routes/orders': ['postOrder', 'getOrder', 'listOrders', 'postDraft'],
      OrderService: ['createOrder', 'priceOrder', 'reserveStock', 'draftOrder'],
      NotificationService: ['sendRefundIssued', 'sendOrderShipped', 'enqueue'],
      errors: ['RefundError', 'ValidationError'],
      'db/migrations': ['0042_refund_lines'],
      'db/client': ['connect', 'withTransaction'],
      validators: ['refundSchema', 'orderSchema', 'draftSchema'],
      PricingEngine: ['priceFor', 'cacheKey', 'applyRules'],
      'cache/redis': ['getJson', 'setJson', 'withTtl'],
      config: ['loadEnv', 'defaults'],
      InventoryClient: ['reserve', 'release'],
      'middleware/rate-limit': ['rateLimit', 'tokenBucket', 'burstWindow'],
      'routes/health': ['getHealth'],
      'queue/consumer': ['startConsumer', 'handleMessage', 'ack'],
      logger: ['createLogger', 'redact'],
    },
  },
  'web-storefront': {
    groups: {
      pages: ['Home', 'ProductPage', 'Cart', 'Checkout', 'OrderHistory'],
      components: ['Header', 'ProductCard', 'CartDrawer', 'PaymentForm', 'AddressForm', 'ConsentBanner'],
      state: ['cartStore', 'authStore', 'checkoutMachine'],
      services: ['apiClient', 'analytics', 'featureFlags'],
      ui: ['Button', 'Modal', 'theme'],
    },
    gl: { pages: 'Pages', components: 'Components', state: 'State', services: 'Services', ui: 'UI kit' },
    dirs: { pages: 'src/pages/', components: 'src/components/', state: 'src/state/', services: 'src/services/', ui: 'src/ui/' },
    ext: { pages: '.tsx', components: '.tsx', state: '.ts', services: '.ts', ui: '.tsx' },
    fresh: ['ConsentBanner'],
    deps: {
      Home: ['Header', 'ProductCard', 'ConsentBanner'],
      ProductPage: ['ProductCard', 'cartStore', 'analytics'],
      Cart: ['CartDrawer', 'cartStore'],
      Checkout: ['PaymentForm', 'AddressForm', 'checkoutMachine'],
      OrderHistory: ['apiClient', 'authStore', 'Button', 'Modal'],
      Header: ['authStore', 'cartStore', 'Button'],
      ProductCard: ['Button', 'cartStore'],
      CartDrawer: ['Modal', 'cartStore', 'Button'],
      PaymentForm: ['Button', 'apiClient', 'checkoutMachine'],
      AddressForm: ['Button', 'checkoutMachine'],
      ConsentBanner: ['Button', 'analytics'],
      cartStore: ['apiClient', 'featureFlags'],
      authStore: ['apiClient'],
      checkoutMachine: ['apiClient', 'analytics'],
      apiClient: ['featureFlags'],
      analytics: ['featureFlags'],
      Modal: ['theme'],
      Button: ['theme'],
    },
    syms: {
      checkoutMachine: ['createCheckoutMachine', 'transition', 'guards', 'actions', 'selectors'],
      Checkout: ['CheckoutPage', 'useCheckoutStep'],
      OrderHistory: ['OrderHistoryPage', 'RefundRow', 'useRefunds'],
      PaymentForm: ['PaymentForm', 'validateCard', 'onSubmit'],
      AddressForm: ['AddressForm', 'onSubmit'],
      analytics: ['track', 'identify', 'consent'],
      apiClient: ['request', 'withRetry', 'refunds'],
      theme: ['darkTokens', 'lightTokens', 'resolveTheme'],
      Button: ['Button', 'variants'],
      Modal: ['Modal', 'useFocusTrap'],
      Header: ['Header', 'ThemeToggle'],
      CartDrawer: ['CartDrawer', 'useDrawerFlag'],
      featureFlags: ['isEnabled', 'FLAGS'],
      Cart: ['CartPage'],
      ConsentBanner: ['ConsentBanner', 'useConsent'],
      Home: ['HomePage'],
      ProductCard: ['ProductCard', 'useLazyImage'],
    },
  },
  'mobile-app': {
    groups: { screens: ['OrdersScreen', 'RefundSheet', 'CartScreen', 'PaymentSheet'], api: ['OrdersApi', 'ApiClient'], state: ['ordersStore'], ui: ['Button', 'ThemeTokens'] },
    gl: { screens: 'Screens', api: 'API', state: 'State', ui: 'UI kit' },
    dirs: { screens: 'app/screens/', api: 'app/api/', state: 'app/state/', ui: 'app/ui/' },
    ext: { screens: '.tsx', api: '.ts', state: '.ts', ui: '.ts' },
    deps: {
      OrdersScreen: ['OrdersApi', 'ordersStore', 'Button'],
      RefundSheet: ['OrdersApi', 'Button'],
      CartScreen: ['ordersStore', 'Button'],
      PaymentSheet: ['ApiClient', 'Button'],
      OrdersApi: ['ApiClient'],
      ordersStore: ['OrdersApi'],
      Button: ['ThemeTokens'],
    },
    syms: {
      RefundSheet: ['RefundSheet', 'usePartialAmount', 'submitRefund'],
      OrdersApi: ['listOrders', 'requestRefund'],
      ordersStore: ['applyRefund', 'selectors'],
      ThemeTokens: ['dark', 'light', 'resolve'],
      Button: ['Button', 'variants'],
    },
  },
  'notifications-worker': {
    groups: { consumers: ['consumers/orderEvents', 'consumers/refundEvents'], templates: ['templates/orderShipped', 'templates/refundIssued'], channels: ['channels/email', 'channels/push'], lib: ['lib/queue', 'lib/render'] },
    gl: { consumers: 'Consumers', templates: 'Templates', channels: 'Channels', lib: 'Lib' },
    dirs: { consumers: 'src/', templates: 'src/', channels: 'src/', lib: 'src/' },
    ext: { consumers: '.ts', templates: '.ts', channels: '.ts', lib: '.ts' },
    deps: {
      'consumers/orderEvents': ['lib/queue', 'templates/orderShipped', 'channels/email', 'channels/push'],
      'consumers/refundEvents': ['lib/queue', 'templates/refundIssued', 'channels/email'],
      'templates/orderShipped': ['lib/render'],
      'templates/refundIssued': ['lib/render'],
    },
  },
  'inventory-service': {
    groups: { api: ['routes/reservations', 'routes/stock'], domain: ['ReservationService', 'StockLedger'], infra: ['db/client', 'cache'] },
    gl: { api: 'API', domain: 'Domain', infra: 'Infrastructure' },
    dirs: { api: 'src/api/', domain: 'src/domain/', infra: 'src/infra/' },
    ext: { api: '.go', domain: '.go', infra: '.go' },
    deps: {
      'routes/reservations': ['ReservationService'],
      'routes/stock': ['StockLedger'],
      ReservationService: ['StockLedger', 'db/client', 'cache'],
      StockLedger: ['db/client'],
    },
  },
  'analytics-pipeline': {
    groups: { ingest: ['ingest/events', 'schemas/webEvents'], jobs: ['jobs/sessionize', 'jobs/consentFilter'], sink: ['sink/warehouse'] },
    gl: { ingest: 'Ingest', jobs: 'Jobs', sink: 'Sink' },
    dirs: { ingest: 'pipeline/', jobs: 'pipeline/', sink: 'pipeline/' },
    ext: { ingest: '.py', jobs: '.py', sink: '.py' },
    deps: {
      'ingest/events': ['schemas/webEvents'],
      'jobs/sessionize': ['ingest/events', 'sink/warehouse'],
      'jobs/consentFilter': ['ingest/events', 'sink/warehouse'],
    },
    syms: {
      'jobs/consentFilter': ['run', 'has_consent', 'drop_reason'],
      'schemas/webEvents': ['ConsentEvent', 'PageView'],
    },
  },
};

const RAW_LINKS: Array<{ c: [string, string]; p: [string, string]; via: Via }> = [
  { c: ['web-storefront', 'apiClient'], p: ['orders-api', 'routes/orders'], via: 'HTTP' },
  { c: ['web-storefront', 'apiClient'], p: ['orders-api', 'routes/refunds'], via: 'HTTP' },
  { c: ['mobile-app', 'OrdersApi'], p: ['orders-api', 'routes/orders'], via: 'HTTP' },
  { c: ['mobile-app', 'OrdersApi'], p: ['orders-api', 'routes/refunds'], via: 'HTTP' },
  { c: ['mobile-app', 'ApiClient'], p: ['orders-api', 'middleware/auth'], via: 'HTTP' },
  { c: ['notifications-worker', 'consumers/orderEvents'], p: ['orders-api', 'queue/publisher'], via: 'events' },
  { c: ['notifications-worker', 'consumers/refundEvents'], p: ['orders-api', 'NotificationService'], via: 'events' },
  { c: ['orders-api', 'InventoryClient'], p: ['inventory-service', 'routes/reservations'], via: 'HTTP' },
  { c: ['analytics-pipeline', 'ingest/events'], p: ['web-storefront', 'analytics'], via: 'events' },
  { c: ['mobile-app', 'ThemeTokens'], p: ['web-storefront', 'theme'], via: 'package' },
];

type Change = [number, number, ChangeKind];
interface DemoPr {
  n: number;
  repo: string;
  title: string;
  author: string;
  status: PrSummary['status'];
  ci: PrSummary['ci'];
  agoH: number;
  openedH: number;
  branch: string;
  changes: Record<string, Change>;
  /** Companion PRs in other repositories ("Depends on acme/web-storefront#236"); read both ways. */
  linked?: Array<[string, number]>;
}

/** Descriptions as their authors wrote them; bullet lines become footnotes on the review page. */
const DESCRIPTIONS: Record<number, string> = {
  412: "Lets support refund part of an order instead of all of it. Companion UI in web-storefront#236 and mobile-app#88.\n- Adds `refundPartial` to `RefundService`, validated against the remaining balance\n- `postRefund` on `routes/refunds` accepts an optional `amount`\n- New migration `0042_refund_lines` stores per-line refund amounts\n- `NotificationService` sends a refund-issued email that quotes the partial amount\n- `refundSchema` rejects amounts above the order total and adds `RefundError` for over-refunds",
  411: "Backend half of the checkout state machine rewrite (web-storefront#233).\n- `postDraft` on `routes/orders` creates an unpriced draft order\n- `draftOrder` in `OrderService` reserves nothing and expires drafts after 30 minutes\n- `draftSchema` added to `validators`",
  409: "Price lookups were 40% of p95 on the order endpoint.\n- `PricingEngine` builds a `cacheKey` from sku and tier and reads through `cache/redis`\n- `withTtl` helper added to `cache/redis`, 24h default\n- New `PRICING_CACHE_TTL` setting in `config`",
  405: "Fixes the 429 storms seen during flash sales.\n- `burstWindow` lets `middleware/rate-limit` absorb short bursts before throttling\n- `cache/redis` pipelines `getJson` calls\n- `routes/health` reports the limiter state",
  398: "notifications-worker owns refund events now.\n- Deletes `queue/consumer`\n- `NotificationService` no longer re-publishes to the legacy topic\n- `logger` drops the consumer prefix",
  388: "- `postOrder` on `routes/orders` accepts an Idempotency-Key header\n- `OrderService.createOrder` returns the existing order on a replayed key\n- `orderSchema` validates the header format",
  371: "- Bumps the Postgres driver to 8.11 in `db/client`\n- `config` reads `PG_POOL_MAX`",
  236: "UI for orders-api#412.\n- `OrderHistory` shows a Partially refunded badge and the remaining balance\n- `apiClient.refunds` lists refunds per order\n- Copy tweak in `Modal` for the refund receipt",
  233: "Replaces the ad-hoc checkout reducer with an explicit state machine.\n- `checkoutMachine` defines draft, address, payment, review and placed states\n- `Checkout`, `PaymentForm` and `AddressForm` dispatch events instead of setting state\n- `analytics` tracks every transition\n- `apiClient` calls the new draft endpoint from orders-api#411",
  231: "- `theme` adds `darkTokens` and `resolveTheme`\n- `Button` and `Modal` read colours from tokens\n- `Header` gets a `ThemeToggle`",
  228: "- `CartDrawer` only mounts when the cart-drawer flag is on\n- `featureFlags` adds `FLAGS.cartDrawer`\n- `Cart` falls back to the full page when the flag is off",
  226: "Needed before the EU launch. Pipeline side in analytics-pipeline#57.\n- New `ConsentBanner` component with a `useConsent` hook\n- `analytics` no-ops until consent is granted\n- `Home` renders the banner on first visit",
  215: "- `ProductCard` loads images through `useLazyImage`\n- `Home` passes above-the-fold hints",
  91: "- `ThemeTokens` imports the shared dark tokens from web-storefront\n- `Button` picks tokens by colour scheme",
  88: "- `RefundSheet` lets the user pick a partial amount via `usePartialAmount`\n- `OrdersApi.requestRefund` sends the amount\n- `ordersStore.applyRefund` updates the remaining balance",
  57: "- `jobs/consentFilter` drops events whose `ConsentEvent` is missing or denied\n- `schemas/webEvents` adds the consent field",
};

const PRS: DemoPr[] = [
  { n: 412, repo: 'orders-api', title: 'Add partial refund support', author: 'priya.s', status: 'needs', ci: 'pass', agoH: 2, openedH: 30, branch: 'feat/partial-refunds', linked: [['web-storefront', 236], ['mobile-app', 88]],
    changes: { RefundService: [148, 12, 'M'], 'routes/refunds': [36, 4, 'M'], NotificationService: [22, 3, 'M'], errors: [9, 0, 'M'], 'db/migrations': [41, 0, 'M'], validators: [14, 2, 'M'] } },
  { n: 411, repo: 'orders-api', title: 'Add an order-draft endpoint for the new checkout', author: 'lena.w', status: 'changes', ci: 'pass', agoH: 8, openedH: 8 * 24, branch: 'feat/order-draft',
    changes: { 'routes/orders': [55, 6, 'M'], OrderService: [30, 4, 'M'], validators: [12, 0, 'M'] } },
  { n: 409, repo: 'orders-api', title: 'Cache pricing lookups in Redis', author: 'dan.k', status: 'changes', ci: 'pass', agoH: 5, openedH: 52, branch: 'perf/pricing-cache',
    changes: { PricingEngine: [64, 18, 'M'], 'cache/redis': [27, 5, 'M'], config: [6, 1, 'M'], InventoryClient: [3, 3, 'M'] } },
  { n: 405, repo: 'orders-api', title: 'Handle bursts in the rate limiter', author: 'mei.l', status: 'needs', ci: 'fail', agoH: 26, openedH: 70, branch: 'fix/rate-limit-burst',
    changes: { 'middleware/rate-limit': [92, 40, 'M'], 'cache/redis': [11, 2, 'M'], 'routes/health': [5, 0, 'M'] } },
  { n: 398, repo: 'orders-api', title: 'Retire the legacy queue consumer', author: 'omar.t', status: 'approved', ci: 'pass', agoH: 50, openedH: 120, branch: 'chore/retire-consumer',
    changes: { 'queue/consumer': [0, 120, 'D'], NotificationService: [4, 31, 'M'], logger: [2, 2, 'M'] } },
  { n: 388, repo: 'orders-api', title: 'Add idempotency keys to order creation', author: 'priya.s', status: 'approved', ci: 'pass', agoH: 12 * 24, openedH: 16 * 24, branch: 'feat/idempotency-keys',
    changes: { 'routes/orders': [40, 8, 'M'], OrderService: [22, 5, 'M'], validators: [10, 2, 'M'] } },
  { n: 371, repo: 'orders-api', title: 'Bump the Postgres driver', author: 'omar.t', status: 'approved', ci: 'pass', agoH: 38 * 24, openedH: 40 * 24, branch: 'chore/pg-driver',
    changes: { 'db/client': [6, 6, 'M'], config: [2, 1, 'M'] } },
  { n: 236, repo: 'web-storefront', title: 'Show partial refunds in order history', author: 'priya.s', status: 'needs', ci: 'pending', agoH: 4, openedH: 20, branch: 'feat/partial-refunds-ui',
    changes: { OrderHistory: [96, 14, 'M'], apiClient: [18, 2, 'M'], Modal: [6, 1, 'M'] } },
  { n: 233, repo: 'web-storefront', title: 'Rewrite the checkout state machine', author: 'lena.w', status: 'changes', ci: 'pending', agoH: 3, openedH: 9 * 24, branch: 'refactor/checkout-machine', linked: [['orders-api', 411]],
    changes: { checkoutMachine: [310, 205, 'M'], Checkout: [58, 44, 'M'], PaymentForm: [87, 63, 'M'], AddressForm: [40, 29, 'M'], analytics: [12, 0, 'M'], apiClient: [9, 1, 'M'] } },
  { n: 231, repo: 'web-storefront', title: 'Add dark theme tokens', author: 'sam.o', status: 'needs', ci: 'pass', agoH: 28, openedH: 4 * 24, branch: 'feat/dark-theme', linked: [['mobile-app', 91]],
    changes: { theme: [120, 30, 'M'], Button: [14, 9, 'M'], Modal: [18, 12, 'M'], Header: [11, 6, 'M'] } },
  { n: 228, repo: 'web-storefront', title: 'Put the cart drawer behind a flag', author: 'ana.r', status: 'approved', ci: 'pass', agoH: 3 * 24 + 4, openedH: 6 * 24, branch: 'feat/cart-drawer-flag',
    changes: { CartDrawer: [45, 10, 'M'], featureFlags: [20, 2, 'M'], Cart: [8, 3, 'M'] } },
  { n: 226, repo: 'web-storefront', title: 'Add an analytics consent banner', author: 'joel.b', status: 'needs', ci: 'pending', agoH: 4 * 24 + 6, openedH: 8 * 24, branch: 'feat/consent-banner', linked: [['analytics-pipeline', 57]],
    changes: { ConsentBanner: [74, 0, 'A'], analytics: [26, 4, 'M'], Home: [6, 0, 'M'] } },
  { n: 215, repo: 'web-storefront', title: 'Lazy-load product images', author: 'ana.r', status: 'needs', ci: 'pass', agoH: 22 * 24, openedH: 25 * 24, branch: 'perf/lazy-images',
    changes: { ProductCard: [30, 12, 'M'], Home: [4, 1, 'M'] } },
  { n: 91, repo: 'mobile-app', title: 'Adopt the shared dark theme tokens', author: 'sam.o', status: 'changes', ci: 'pass', agoH: 30, openedH: 3 * 24, branch: 'feat/dark-theme',
    changes: { ThemeTokens: [40, 15, 'M'], Button: [8, 4, 'M'] } },
  { n: 88, repo: 'mobile-app', title: 'Support partial refunds in RefundSheet', author: 'mei.l', status: 'needs', ci: 'pass', agoH: 6, openedH: 26, branch: 'feat/partial-refunds',
    changes: { RefundSheet: [64, 20, 'M'], OrdersApi: [22, 4, 'M'], ordersStore: [9, 2, 'M'] } },
  { n: 57, repo: 'analytics-pipeline', title: 'Drop events that arrive without consent', author: 'joel.b', status: 'needs', ci: 'pass', agoH: 4 * 24 + 3, openedH: 7 * 24, branch: 'feat/consent-filter',
    changes: { 'jobs/consentFilter': [52, 10, 'M'], 'schemas/webEvents': [12, 3, 'M'] } },
];

// Review comments, already summarised: one severity-rated line each, pinned to a component and
// (where known) a symbol. `text` is the original comment.
interface DemoReview {
  id: string;
  pr: [string, number];
  comp: string;
  sym?: string;
  by: 'agent' | 'human';
  who: string;
  sev: Severity;
  cat: string;
  summary: string;
  text: string;
  resolved?: boolean;
}

const REVIEWS: DemoReview[] = [
  { id: 'r1', pr: ['orders-api', 412], comp: 'RefundService', sym: 'refundPartial', by: 'agent', who: 'review-agent', sev: 'high', cat: 'Concurrency', summary: 'Two concurrent partial refunds can exceed the order total', text: 'refundPartial reads order.remaining, then writes the refund in a separate statement. Two requests for the same order that interleave will both pass the check and refund more than the remaining balance. Consider SELECT \u2026 FOR UPDATE or a conditional update on remaining.' },
  { id: 'r2', pr: ['orders-api', 412], comp: 'RefundService', sym: 'recordLedger', by: 'agent', who: 'review-agent', sev: 'medium', cat: 'Data', summary: 'Ledger write happens outside the refund transaction', text: 'recordLedger is called after the transaction commits, so a crash between the two leaves a refund with no ledger entry. Move it inside withTransaction or make it idempotent and retried.' },
  { id: 'r3', pr: ['orders-api', 412], comp: 'routes/refunds', sym: 'postRefund', by: 'human', who: 'dan.k', sev: 'medium', cat: 'Contract', summary: 'New amount field is required but mobile still sends none', text: 'The schema now requires amount, but mobile-app#88 is still in review, so current mobile clients will get 400s on every refund until it ships. Make amount optional with a default of the full amount until both are deployed.' },
  { id: 'r4', pr: ['orders-api', 412], comp: 'db/migrations', sym: '0042_refund_lines', by: 'agent', who: 'review-agent', sev: 'low', cat: 'Performance', summary: 'Backfill scans refund_lines without an index', text: 'The backfill UPDATE filters on order_id, which has no index on refund_lines yet. On the production table size this will lock for several minutes. Add the index in a prior migration or batch the update.' },
  { id: 'r5', pr: ['orders-api', 412], comp: 'validators', sym: 'refundSchema', by: 'human', who: 'mei.l', sev: 'info', cat: 'Tests', summary: 'Add a case for zero-amount refunds', text: 'Nice coverage overall. One more case: amount = 0 should be rejected with a clear error rather than creating an empty refund.', resolved: true },
  { id: 'r6', pr: ['orders-api', 412], comp: 'NotificationService', by: 'agent', who: 'review-agent', sev: 'low', cat: 'Error handling', summary: 'enqueue failures are swallowed silently', text: 'sendRefundIssued catches the enqueue error and only logs at debug level, so a queue outage would silently drop refund emails. Log at warn and surface a metric, or let it fail the request.' },
  { id: 'r7', pr: ['orders-api', 409], comp: 'PricingEngine', sym: 'cacheKey', by: 'agent', who: 'review-agent', sev: 'high', cat: 'Data', summary: 'Cache key omits currency, so prices can cross tenants', text: 'cacheKey is built from sku and tier only. Two retailers with the same sku in different currencies will share an entry and one will see the wrong price. Include tenant and currency in the key.' },
  { id: 'r8', pr: ['orders-api', 409], comp: 'cache/redis', sym: 'withTtl', by: 'human', who: 'priya.s', sev: 'low', cat: 'Performance', summary: '24h TTL can serve stale prices after a rule change', text: 'Rule changes publish an event; could we invalidate on that event instead of relying on the 24h TTL? Otherwise a price fix takes a day to land.' },
  { id: 'r9', pr: ['orders-api', 405], comp: 'middleware/rate-limit', sym: 'burstWindow', by: 'agent', who: 'review-agent', sev: 'medium', cat: 'Concurrency', summary: 'Refill uses wall clock, so pods with skew disagree', text: 'burstWindow refills the bucket from Date.now(). Pods with clock skew will compute different windows for the same key, letting bursts through on one and blocking on another. Use the Redis server time (TIME) as the source.' },
  { id: 'r10', pr: ['orders-api', 398], comp: 'NotificationService', by: 'agent', who: 'review-agent', sev: 'medium', cat: 'Contract', summary: 'Refund events lose their only consumer in notifications-worker', text: 'queue/consumer was the only consumer of refund events; notifications-worker consumers/refundEvents subscribes to the same topic, so confirm it is deployed before this merges or refund emails stop.' },
  { id: 'r11', pr: ['web-storefront', 233], comp: 'checkoutMachine', sym: 'transition', by: 'agent', who: 'review-agent', sev: 'high', cat: 'Error handling', summary: 'Payment failure transitions to idle and loses the cart', text: 'On PAYMENT_FAILED the machine transitions to idle, which resets context including the cart snapshot. The user lands on an empty checkout. Transition to a review state that keeps context.' },
  { id: 'r12', pr: ['web-storefront', 233], comp: 'PaymentForm', sym: 'validateCard', by: 'human', who: 'sam.o', sev: 'medium', cat: 'Security', summary: 'Full card number is written to the debug log', text: 'validateCard logs the whole form value at debug level. That includes the PAN. Please redact before logging or drop the log line.' },
  { id: 'r13', pr: ['web-storefront', 233], comp: 'analytics', sym: 'track', by: 'agent', who: 'review-agent', sev: 'info', cat: 'Style', summary: 'Event names mix snake_case and camelCase', text: 'checkout_started vs checkoutCompleted. The pipeline schema expects snake_case throughout.' },
  { id: 'r14', pr: ['web-storefront', 231], comp: 'theme', sym: 'darkTokens', by: 'human', who: 'ana.r', sev: 'low', cat: 'Contract', summary: 'Token names differ from mobile ThemeTokens', text: 'surface.elevated here is surfaceElevated in mobile-app ThemeTokens. Since mobile-app#91 adopts these, align the names now so the package export is the same shape.' },
  { id: 'r15', pr: ['web-storefront', 226], comp: 'ConsentBanner', sym: 'useConsent', by: 'agent', who: 'review-agent', sev: 'medium', cat: 'Security', summary: 'Consent cookie is set before the user accepts', text: 'useConsent writes the consent cookie on mount with value pending, and the analytics gate treats any cookie as consent. Only write the cookie on accept, or make the gate check the value.' },
  { id: 'r16', pr: ['web-storefront', 236], comp: 'OrderHistory', sym: 'RefundRow', by: 'agent', who: 'review-agent', sev: 'low', cat: 'Tests', summary: 'No test covers a partially refunded row', text: 'RefundRow has tests for full refunds only. Add a case where amount < total to cover the new badge and the remaining-balance line.' },
  { id: 'r17', pr: ['mobile-app', 88], comp: 'RefundSheet', sym: 'usePartialAmount', by: 'agent', who: 'review-agent', sev: 'medium', cat: 'Data', summary: 'Amount parsed as float, so cents can round wrong', text: 'usePartialAmount uses parseFloat and multiplies by 100. 19.99 * 100 is 1998.9999\u2026, which truncates to 1998. Parse to integer cents directly.' },
  { id: 'r18', pr: ['orders-api', 411], comp: 'routes/orders', sym: 'postDraft', by: 'human', who: 'priya.s', sev: 'medium', cat: 'Contract', summary: 'Draft endpoint lacks the idempotency key added in #388', text: 'postOrder takes Idempotency-Key since #388; postDraft should accept the same header so retried drafts don\u2019t pile up.' },
];

function risksOf(pr: DemoPr): Risk[] {
  return REVIEWS.filter((r) => r.pr[0] === pr.repo && r.pr[1] === pr.n).map((r) => ({
    id: `sample-${r.id}`,
    comp: pathOf(REPOS[pr.repo], r.comp),
    sym: r.sym || null,
    by: r.by,
    who: r.who,
    sev: r.sev,
    cat: r.cat,
    summary: r.summary,
    text: r.text,
    done: !!r.resolved,
    replies: 0,
  }));
}

const full = (repo: string) => `${SAMPLE_OWNER}/${repo}`;

function pathOf(spec: RepoSpec, id: string): string {
  for (const g of Object.keys(spec.groups)) if (spec.groups[g].includes(id)) return spec.dirs[g] + id + spec.ext[g];
  return id;
}

/** Component graph of a sample repo; fresh components appear only when a PR adds them. */
function graphOf(repo: string, include: Set<string> = new Set()): { nodes: GraphNode[]; deps: Record<string, string[]> } {
  const spec = REPOS[repo];
  const ids: Array<{ id: string; group: string }> = [];
  for (const g of Object.keys(spec.groups)) for (const id of spec.groups[g]) if (!(spec.fresh || []).includes(id) || include.has(id)) ids.push({ id, group: g });
  const present = new Set(ids.map((x) => x.id));
  const deps: Record<string, string[]> = {};
  const nodes = ids.map(({ id, group }) => {
    const d = (spec.deps[id] || []).filter((x) => present.has(x)).map((x) => pathOf(spec, x));
    deps[pathOf(spec, id)] = d;
    return { id: pathOf(spec, id), name: id, layer: group, lang: spec.ext[group].slice(1), test: false, deps: d };
  });
  return { nodes, deps };
}

const LINKS: Link[] = RAW_LINKS.map((l) => ({
  c: [full(l.c[0]), pathOf(REPOS[l.c[0]], l.c[1])],
  p: [full(l.p[0]), pathOf(REPOS[l.p[0]], l.p[1])],
  via: l.via,
}));

function changedPaths(pr: DemoPr): Set<string> {
  return new Set(Object.keys(pr.changes).map((id) => pathOf(REPOS[pr.repo], id)));
}

/** Companion PRs in other repositories, read from either side of the link. */
function linkedPRs(pr: DemoPr): DemoPr[] {
  const out: DemoPr[] = [];
  const push = (p: DemoPr | undefined) => {
    if (p && p !== pr && !out.includes(p)) out.push(p);
  };
  for (const [repo, n] of pr.linked || []) push(PRS.find((p) => p.repo === repo && p.n === n));
  for (const p of PRS) for (const [repo, n] of p.linked || []) if (repo === pr.repo && n === pr.n) push(p);
  return out;
}

function contractRelated(pr: DemoPr): Related[] {
  const changed = changedPaths(pr);
  const { deps } = graphOf(pr.repo, new Set(Object.keys(pr.changes)));
  return relatedFor(full(pr.repo), changed, dependentsOf(deps, changed), LINKS);
}

function linkedPr(p: DemoPr): LinkedPr {
  const s = summary(p);
  const spec = REPOS[p.repo];
  const changes: Record<string, FileChange> = {};
  for (const [id, c] of Object.entries(p.changes)) changes[pathOf(spec, id)] = { status: c[2], add: c[0], del: c[1], symbols: hunksFor(spec, id, c) };
  return { id: s.id, owner: s.owner, repo: s.repo, number: s.number, title: s.title, url: '', author: s.author, branch: s.branch, status: s.status, additions: s.additions, deletions: s.deletions, updatedAt: s.updatedAt, changes, risks: risksOf(p) };
}

/** Repositories a PR reaches: through contracts, and through linked pull requests. */
function relatedOf(pr: DemoPr): Related[] {
  const rel = contractRelated(pr);
  for (const lp of linkedPRs(pr)) {
    let entry = rel.find((r) => r.repo === full(lp.repo));
    if (!entry) {
      entry = { repo: full(lp.repo), dirs: { down: false, up: false, linked: false }, hits: [], prs: [] };
      rel.push(entry);
    }
    entry.dirs.linked = true;
    entry.prs.push(linkedPr(lp));
  }
  return rel;
}

function summary(pr: DemoPr): PrSummary {
  let a = 0;
  let d = 0;
  for (const c of Object.values(pr.changes)) {
    a += c[0];
    d += c[1];
  }
  const now = Date.now();
  return {
    id: `${full(pr.repo)}#${pr.n}`,
    owner: SAMPLE_OWNER,
    repo: pr.repo,
    number: pr.n,
    title: pr.title,
    url: '',
    author: pr.author,
    branch: pr.branch,
    base: 'master',
    status: pr.status,
    ci: pr.ci,
    additions: a,
    deletions: d,
    changedFiles: Object.keys(pr.changes).length,
    updatedAt: new Date(now - pr.agoH * 3600_000).toISOString(),
    createdAt: new Date(now - pr.openedH * 3600_000).toISOString(),
    headSha: 'sample',
    reach: contractRelated(pr).map((r) => ({ repo: r.repo, down: r.dirs.down, up: r.dirs.up })),
    linked: linkedPRs(pr).map((p) => ({ repo: full(p.repo), number: p.n })),
    riskItems: risksOf(pr).map((r) => ({ id: r.id, sev: r.sev, done: r.done })),
  };
}

export function sampleRepoChoices(): RepoChoice[] {
  return Object.keys(REPOS).map((r) => ({
    name: full(r),
    language: { '.ts': 'TypeScript', '.tsx': 'TypeScript', '.go': 'Go', '.py': 'Python' }[Object.values(REPOS[r].ext)[0]] || null,
    pushedAt: null,
    openPrs: PRS.filter((p) => p.repo === r).length,
    isPrivate: false,
    components: graphOf(r).nodes.length,
  }));
}

const sampleSync = { lastSync: Date.now(), syncingUntil: 0 };

export function sampleSyncNow(): void {
  sampleSync.syncingUntil = Date.now() + 1200;
  setTimeout(() => {
    sampleSync.lastSync = Date.now();
  }, 1200);
}

export function sampleDashboard(setup: Setup): Dashboard {
  const watched = new Set(setup.repos);
  return {
    sample: true,
    user: setup.user,
    repos: setup.repos,
    prs: PRS.filter((p) => watched.has(full(p.repo))).map(summary),
    syncing: Date.now() < sampleSync.syncingUntil,
    syncStep: Date.now() < sampleSync.syncingUntil ? 'Syncing sample data' : null,
    lastSync: sampleSync.lastSync,
    errors: [],
    links: LINKS.length,
  };
}

/** The design's illustrative hunks: a component's +/- lines split across its symbols. */
function hunksFor(spec: RepoSpec, id: string, c: Change): SymbolChange[] {
  const names = (spec.syms || {})[id] || [id];
  const W = [[1], [0.65, 0.35], [0.55, 0.3, 0.15], [0.45, 0.3, 0.15, 0.1], [0.4, 0.25, 0.15, 0.12, 0.08]];
  const w = W[Math.min(names.length, 5) - 1];
  const split = (total: number) => {
    const parts = w.map((f) => Math.floor(total * f));
    parts[0] += total - parts.reduce((x, y) => x + y, 0);
    return parts;
  };
  const adds = split(c[0]);
  const dels = split(c[1]);
  const base = id.split('/').pop()!.replace(/[^A-Za-z0-9]/g, '');
  const out: SymbolChange[] = [];
  names.slice(0, 5).forEach((name, i) => {
    const a = adds[i];
    const d = dels[i];
    if (a === 0 && d === 0) return;
    const kind: ChangeKind = c[2];
    const at = 12 + ((name.length * 7) % 90);
    const tail = kind === 'A' ? 'add' : kind === 'D' ? 'del' : 'ctx';
    const L: SymbolChange['lines'] = [];
    L.push({ t: 'meta', s: `@@ -${at},${3 + d} +${at},${3 + a} @@ ${name}` });
    L.push({ t: tail, s: `export function ${name}(input, options) {` });
    if (d > 0) {
      L.push({ t: 'del', s: `  const result = ${base}Legacy(input)` });
      if (d > 4) L.push({ t: 'del', s: `  if (!result) throw new Error('${name} failed')` });
    }
    if (a > 0) {
      L.push({ t: 'add', s: `  const result = await ${name}Checked(input, options)` });
      if (a > 4) L.push({ t: 'add', s: `  logger.debug('${name}', { ...result })` });
      if (a > 40) L.push({ t: 'add', s: '  options.onChange?.(result)' });
    }
    L.push({ t: tail, s: '  return result' });
    L.push({ t: tail, s: '}' });
    const shown = L.length - 1;
    const total = a + d + 3;
    if (total > shown) L.push({ t: 'meta', s: `… ${total - shown} more lines in this hunk` });
    out.push({ name, qname: name, kind, type: 'function', add: a, del: d, lines: L });
  });
  return out;
}

export function sampleReview(repo: string, number: number): ReviewData | null {
  const pr = PRS.find((p) => p.repo === repo && p.n === number);
  const spec = REPOS[repo];
  if (!pr || !spec) return null;
  const { nodes } = graphOf(repo, new Set(Object.keys(pr.changes)));
  const changes: Record<string, FileChange> = {};
  for (const [id, c] of Object.entries(pr.changes)) changes[pathOf(spec, id)] = { status: c[2], add: c[0], del: c[1], symbols: hunksFor(spec, id, c) };
  const related: RelatedGraph[] = relatedOf(pr).map((r) => {
    const name = r.repo.split('/')[1];
    const g = graphOf(name);
    return { ...r, nodes: g.nodes, totalFiles: g.nodes.length };
  });
  return {
    pr: { ...summary(pr), headSha: 'sample', baseSha: 'sample', body: DESCRIPTIONS[pr.n] || '' },
    snapshot: { ref: 'master', sha: 'sample', sample: true, totalFiles: nodes.length, shownFiles: nodes.length },
    layers: Object.keys(spec.gl).map((g) => ({ id: g, label: spec.gl[g] })),
    nodes,
    changes,
    related,
    risks: risksOf(pr),
    warnings: [],
  };
}
