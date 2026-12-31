import { startShvaScheduler } from './services/shvaWeb';
import { UPLOAD_DIR } from './uploads';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import morgan from 'morgan';
import rateLimit from 'express-rate-limit';
import dotenv from 'dotenv';
import { testConnection } from './db/connection';

// Routes
import authRoutes      from './routes/auth';
import menuRoutes      from './routes/menu';
import ordersRoutes    from './routes/orders';
import dashboardRoutes from './routes/dashboard';
import employeeRoutes  from './routes/employees';
import attendanceRoutes from './routes/attendance';
import snookerRoutes from './routes/snooker';
import tablesRoutes from './routes/tables';
import adminRoutes from './routes/admin';
import printerRoutes from './routes/printers';
import vatRoutes from './routes/vat';
import customerRoutes, { publicStatementRouter } from './routes/customers';
import deliveryRoutes from './routes/delivery';
import compRoutes from './routes/comp';
import inventoryRoutes, { modulesRouter } from './routes/inventory';
import salesRoutes from './routes/sales';
import recipesRoutes from './routes/recipes';
import purchasingRoutes from './routes/purchasing';
import inboundRoutes from './routes/inbound';
import { slipPublicRouter } from './routes/cardTerminals';
import { publicReportRouter, cleanSharedReports } from './services/reportShare';
import documentRoutes, { publicRouter as publicDocRoutes, payRouter } from './routes/documents';
import settingsRoutes from './routes/settings';
import taresRoutes from './routes/tares';
import printPreviewRoutes from './routes/printPreview';
import discountRoutes from './routes/discounts';
import kitchenRoutes from './routes/kitchen';
import migrationRoutes from './routes/migration';
import { startMigrationWatcher } from './migration/service';
import eodRoutes       from './routes/eod';
import relayRoutes     from './routes/relay';
import devicePrintRoutes from './routes/devicePrint';
import analyticsRoutes from './routes/analytics';
import aiRoutes from './routes/ai';
import cardTerminalRoutes from './routes/cardTerminals';
import cardAgentRoutes from './routes/cardAgent';
import { gizraWebhook, startGizraPoller } from './services/gizra';
import { startPlatformCloser } from './services/platformBilling';
import { startOpsWatch } from './services/opsAlerts';
import opsAlertRoutes from './routes/opsAlerts';
import { woltWebhook } from './services/wolt';
import { startReportMailer } from './services/reportMail';

dotenv.config();

const app = express();
const PORT = process.env.PORT || 3001;

// ── Security & Middleware ─────────────────────────────────────────────────
app.use(helmet({ crossOriginResourcePolicy: { policy: 'cross-origin' } }));   // pictures (/uploads) are loaded by the APK from another origin
// Who may call the API from a browser/WebView: the configured front-end(s), the installed Android app
// (Capacitor serves it from http://localhost) and pages opened from another device on the local network.
// Auth is by bearer token (no cookies), so this does not widen access to data.
const extraOrigins = (process.env.FRONTEND_URL || 'http://localhost:5173').split(',').map((s) => s.trim());
const lanOrigin = /^https?:\/\/(localhost|127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)(:\d+)?$/;
app.use(cors({
  origin: (origin, cb) =>
    cb(null, !origin || extraOrigins.includes(origin) || lanOrigin.test(origin) || origin === 'capacitor://localhost'),
  credentials: true,
}));
app.use(express.json({ limit: '5mb', verify: (req: any, _res, buf) => { if (String(req.url).startsWith('/api/webhooks/')) req.rawBody = buf; } }));
app.use(morgan('dev'));

// Rate limit auth endpoint
app.use('/api/auth/login', rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 20,
  message: { error: 'Too many login attempts, please try again later' },
}));

// ── Routes ────────────────────────────────────────────────────────────────
app.use('/uploads', express.static(UPLOAD_DIR, { maxAge: '1h' }));
app.use('/api/auth',      authRoutes);
app.use('/api/menu',      menuRoutes);
app.use('/api/orders',    ordersRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/employees', employeeRoutes);
app.use('/api/attendance', attendanceRoutes);
app.use('/api/eod',       eodRoutes);
app.use('/api/tables',    tablesRoutes);
app.use('/api/snooker',   snookerRoutes);
app.use('/api/migration', migrationRoutes);
app.use('/api/admin',     adminRoutes);
app.use('/api/kitchen',   kitchenRoutes);
app.use('/api/discounts', discountRoutes);
app.use('/api/settings',  settingsRoutes);
app.use('/api/tares',     taresRoutes);
app.use('/api/printers',  printerRoutes);
app.use('/api/ops-alerts', opsAlertRoutes);
app.use('/api/relay',     relayRoutes);
app.use('/api/device-print', devicePrintRoutes);
app.use('/api/analytics', analyticsRoutes);
app.use('/api/ai', aiRoutes);
app.use('/api/card-terminals', cardTerminalRoutes);
app.use('/api/card-agent', cardAgentRoutes);
app.use('/api/delivery', deliveryRoutes);
app.use('/api/comp', compRoutes);
app.use('/api/modules', modulesRouter);
app.use('/api/inventory', inventoryRoutes);
app.use('/api/inventory', purchasingRoutes);
app.use('/api/inventory/recipes', recipesRoutes);
app.use('/api/inventory/sales', salesRoutes);
app.use('/api/inbound', inboundRoutes);
app.use('/api/webhooks/gizra', gizraWebhook);
app.use('/api/webhooks/wolt', woltWebhook);
app.use('/api/print-preview', printPreviewRoutes);
app.use('/api/vat',       vatRoutes);
app.use('/api/documents', documentRoutes);
app.use('/api/customers', customerRoutes);
app.use('/d',             publicDocRoutes);
app.use('/r',             publicReportRouter);
app.use('/slip',          slipPublicRouter);   // not under /s: that path belongs to customer statements
app.use('/pay',           payRouter);
app.use('/s',             publicStatementRouter);

// Health check
app.get('/api/ping', (_, res) => res.json({ ok: true, app: 'iMenu25' }));   // used by the app's "Server" setting
app.get('/health', (_, res) => res.json({ status: 'ok', ts: new Date().toISOString() }));

// 404 handler
app.use((req, res) => res.status(404).json({ error: `Route ${req.method} ${req.path} not found` }));

// Global error handler
app.use((err: any, _req: any, res: any, _next: any) => {
  console.error('Unhandled error:', err);
  res.status(500).json({ error: 'Internal server error' });
});

// ── Start ─────────────────────────────────────────────────────────────────
async function main() {
  await testConnection();
  startShvaScheduler();
  app.listen(PORT, () => {
    console.log(`\n🚀 iMenu25 API running on http://localhost:${PORT}`);
    console.log(`   Accepting requests from: ${process.env.FRONTEND_URL || 'http://localhost:5173'}`);
    console.log(`   Environment: ${process.env.NODE_ENV || 'development'}\n`);
    startMigrationWatcher();
    startReportMailer();
    startGizraPoller();
    startPlatformCloser();
    startOpsWatch();
  });
}

main().catch(console.error);

export default app;
