// Install before compiling operational models: a verified workspace selects its own database.
require('./saas/tenantModels').installTenantModels();
const express = require('express');
const mongoose = require('mongoose');
const archiveGate = require('./services/studioArchiveGate');
archiveGate.installWriteFence(mongoose);
const bcrypt = require('bcryptjs');
const cors = require('cors');
const jwt = require('jsonwebtoken');
const path = require('path');
let compression;
try {
    compression = require('compression');
} catch (error) {
    console.warn('⚠️ Performance warning: `compression` module not found. Run `npm install compression` in the backend directory.');
}
require('dotenv').config();

const User = require('./models/User');
const { createRuntimeReadiness } = require('./utils/runtimeReadiness');
const leadRoutes = require('./routes/leadroutes');
const galleryRoutes = require('./routes/galleryRoutes');
const financeRoutes = require('./routes/financeRoutes');
const calendarRoutes = require('./routes/calendarRoutes');
const photographerRoutes = require('./routes/photographerRoutes');
const taskRoutes = require('./routes/taskRoutes');
const invoiceRoutes = require('./routes/invoiceRoutes');
const notificationRoutes = require('./routes/notificationRoutes');
const dashboardRoutes = require('./routes/dashboardRoutes');
const { initCronJobs } = require('./services/ReminderService');
const auth = require('./middleware/auth');
const requireAdmin = require('./middleware/requireAdmin');
const { parseProfileUpdate } = require('./utils/profileUpdate');
const chatRoutes = require('./routes/chatRoutes');

const app = express();
if (/^[12]$/.test(process.env.SAAS_TRUST_PROXY_HOPS || '')) app.set('trust proxy', Number(process.env.SAAS_TRUST_PROXY_HOPS));
const commercial = process.env.SAAS_ENABLED === 'true';
// The pilot and the subscriber rollout have separate opt-ins and database checks.
const studioMeta = commercial && require('./saas/metaRegistry').connectionMode(process.env)
    ? require('./routes/metaBusiness').createMetaBusiness() : null;
const help = commercial ? require('./saas/platformSupport') : null;
const registration = commercial ? require('./saas/registrationPolicy') : null;
const readiness = createRuntimeReadiness({
    release: process.env.SAAS_ENABLED === 'true' ? process.env.RENDER_GIT_COMMIT : undefined,
    connect: async () => {
        await mongoose.connect(process.env.MONGO_URI, { family: 4 });
        await require('./utils/manualCreation').prepareManualCreation();
    },
    getConnectionState: () => mongoose.connection.readyState,
    models: ['Lead', 'Quotation', 'Invoice', 'StudioContact', 'StudioProject',
        'ContactDocument', 'ProjectMessage', 'QuoteDelivery', 'GmailConnection', 'GmailOAuthNonce',
        'StudioArchive', 'StudioArchiveChunk', 'StudioArchiveState', 'DriveBackupConnection', 'DriveBackupOAuthNonce',
        'AdminSession', 'StudioBackup', 'RecoveryRecord', 'StudioProfileImage', 'DocumentCounter', 'Task', 'Notification', 'StudioOperationLease',
        'EnquiryForm', 'ClientDispatch', 'WhatsAppOptOut', 'WhatsAppConnection', 'WhatsAppConversation', 'WhatsAppMessage', 'WhatsAppReceipt', 'WabbMessageAttempt', 'StudioPushDevice', 'FinanceReceipt'].map(name => require(`./models/${name}`)).concat(Object.values(require('./saas/models')))
        .concat(commercial ? [registration.RegistrationPolicy, registration.RegistrationRequest, require('./models/MuseOperation'),
            help.PlatformTicket, help.PlatformBulletin,
            ...(require('./saas/supportCore').enabled() ? [require('./saas/supportCore').SupportIssue,
                require('./saas/supportCore').SupportAudit, require('./saas/supportArticles').SupportArticle] : []), require('./saas/platformHistory').PlatformHistory] : [])
});
app.use(compression()); // Compress all responses
const server = require('http').createServer(app);
const io = require('socket.io')(server, {
    cors: { origin: "*", methods: ["GET", "POST", "PATCH"] }
});
const workspaceRealtime = require('./saas/realtime').createWorkspaceRealtime(io);
const scopedIO = workspaceRealtime.scoped;

// Tracks online users for WhatsApp-style ticks
const onlineUsers = new Map();
app.set('onlineUsers', onlineUsers);

// CRITICAL: Attach io instance so routes can access it for real-time broadcasts
app.set('io', scopedIO);

// The signed Business callback uses raw bytes and resolves the studio from the sender.
if (studioMeta) app.use('/api/studio-connect/webhook', readiness.requireReady, studioMeta.webhook);
if (commercial) app.use('/api/studio-whatsapp/webhook', readiness.requireReady, require('./routes/studioWhatsAppWebhook'));

const defaultJson = express.json({
    verify: (req, _res, buffer) => {
        // Verify provider signatures against the original bytes on webhook routes only.
        const pathname = req.originalUrl.split('?')[0].replace(/\/$/, '');
        if (req.method === 'POST' && (['/api/integrations/whatsapp/webhook', '/api/saas/billing/webhook'].includes(pathname) ||
            /^\/api\/invoice-payments\/razorpay\/test\/(?:legacy|[a-f0-9]{24})\/webhook$/.test(pathname)))
            req.rawBody = Buffer.from(buffer);
    }
});
const skipForStudioSend = studioMeta && require('./routes/metaBusiness').isMessageSend;
app.use(skipForStudioSend ? (req, res, next) => skipForStudioSend(req) ? next() : defaultJson(req, res, next) : defaultJson);
// Do not surface malformed signup bodies (which may include a one-use code).
if (studioMeta) app.use('/api/studio-connect', (error, _req, res, _next) => {
    res.set('Cache-Control', 'no-store').status(error.status === 413 ? 413 : 400).end();
});
const allowedOrigins = [
    "https://team-alpha-d64k.onrender.com",
    "https://team-alpha-studio.onrender.com",
    "https://teamalpha.photography",
    process.env.FRONTEND_URL ? process.env.FRONTEND_URL.replace(/\/$/, "") : null
].filter(Boolean);

const studioCors = cors({
    origin: (origin, callback) => {
        if (!origin) return callback(null, true);

        // Normalize origin for comparison (remove trailing slash)
        const normalizedOrigin = origin.replace(/\/$/, "");

        // SMART CORS: Allow if in allowedOrigins OR if it's a local network IP (192.168.x.x, 10.x.x.x, 172.x.x.x, localhost)
        const isLocal = normalizedOrigin.match(/^http:\/\/(localhost|127\.0\.0\.1|192\.168\.|10\.|172\.(1[6-9]|2[0-9]|3[0-1]))(:[0-9]+)?$/);

        if (allowedOrigins.includes(normalizedOrigin) || isLocal || allowedOrigins.includes("*")) {
            callback(null, true);
        } else {
            console.log(`Blocked by CORS: ${normalizedOrigin}`);
            callback(new Error('Not allowed by CORS'));
        }
    },
    methods: ["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"],
    allowedHeaders: ["Content-Type", "x-auth-token", "Authorization", "x-sheet-id", "x-sheet-name", "X-Support-Action", "X-Studio-Device"],
    credentials: true
});
app.use((req, res, next) => {
    // Apple's authorization response is a top-level form POST, not a CORS API call.
    // Only this exact callback bypasses CORS; the one-use state and verified token
    // are still mandatory, and browser proof is required before issuing a session.
    if (req.method === 'POST' && req.path === '/api/saas/oauth/apple/callback') return next();
    return studioCors(req, res, next);
});

// Health remains reachable while the database/indexes initialize; other APIs fail closed.
app.get('/api/health', readiness.health);
app.use('/api', readiness.requireReady);
const muse = commercial && require('./routes/museRoutes').createMuseRoutes({ onWorkspace: workspaceRealtime.ensureWorkspace });
if (commercial) {
    app.use('/api', require('./saas/platformMetrics').observe);
    // The connector handles only scoped bearer grants. Browser endpoints below
    // still require an independent, verified Studio X OS owner session.
    app.use('/api/muse/v1', muse.api);
    // Platform sessions use a separate credential and never enter a studio context.
    app.use('/api/platform', require('./saas/platform').createPlatformRouter({ authLimit: require('./saas/routes').authLimit }));
}
// The signed webhook selects its own studio and acquires that studio's maintenance lease.
app.post('/api/invoice-payments/razorpay/test/:workspaceId/webhook', require('./routes/invoicePayments').webhook);
app.use('/api', require('./saas/access').createWorkspaceMiddleware({ onWorkspace: workspaceRealtime.ensureWorkspace }));
app.use('/api', require('./saas/publicTokens').createPublicWorkspaceMiddleware({ Workspace: require('./saas/models').Workspace }));
// Sign-in, Calendar and Gmail can share the commercial OAuth client's return
// address. Each flow verifies its own state, browser proof and scopes.
const { createGoogleOAuthHandlers } = require('./utils/oauthState');
const { scopedCalendarReturn } = require('./saas/calendarConnection');
const { createGoogleCallbackDispatcher } = require('./saas/googleOAuthCallbacks');
const gmailRoutes = require('./routes/gmailRoutes');
const googleOAuth = createGoogleOAuthHandlers({ User, onConnected: async (user, req) => {
    const { setupGoogleWebhook, pollGoogleCalendar } = require('./services/googleCalendarService');
    if (!require('./saas/tenantContext').currentWorkspace()) await setupGoogleWebhook(user);
    pollGoogleCalendar(user, scopedIO, true).catch(() => console.error('Initial Google Calendar synchronization failed.'));
} });
const commercialCalendar = process.env.SAAS_ENABLED === 'true';
if (commercialCalendar) {
    // Gmail returns use a one-time workspace state rather than a signed-in session.
    app.get('/api/integrations/gmail/begin', gmailRoutes.oauth.begin);
    app.get('/api/integrations/gmail/callback', gmailRoutes.oauth.callback);
    app.get('/api/auth/google/begin', scopedCalendarReturn(googleOAuth.begin, 'ticket'));
    app.get('/api/saas/oauth/google/callback', createGoogleCallbackDispatcher({
        gmail: gmailRoutes.oauth.sharedGoogleCallback,
        calendar: scopedCalendarReturn(googleOAuth.callback, 'state'),
    }));
}
app.use('/api', archiveGate.middleware());
if (commercialCalendar) app.post('/api/calendar/connect', auth, requireAdmin, (req, res) => {
    if (req.saas?.membership.role !== 'owner') return res.status(403).json({ message: 'Only the studio owner can connect its Google calendar.' });
    return googleOAuth.start(req, res);
});
// The personal website retains shared support modules without publishing SaaS APIs.
if (commercial) app.use('/api/saas/help', help.createMemberRouter());
if (process.env.SAAS_ENABLED === 'true') app.use('/api/saas', require('./saas/routes'));

// --- Socket.IO Middleware ---
// Attach socket instance to req so routes can emit events
app.use((req, res, next) => {
    req.io = scopedIO;
    next();
});


const { registerStudioSockets } = require('./realtime/studioSocket');
registerStudioSockets(io, {
    User,
    Message: require('./models/Message'),
    ChatRoom: require('./models/ChatRoom'),
    onlineUsers
});

app.set('io', scopedIO);

app.use('/uploads', express.static(path.join(__dirname, 'uploads'), {
    maxAge: '7d', // Cache for 7 days
    etag: true
}));

readiness.initialize(() => {
    console.log("Database connection and index initialization complete.");
    initCronJobs();
    require('./services/quoteWorkflow').startQuoteWorker();
    const { forEachWorkspace } = require('./saas/workers');
    // These scans only read until a fenced model write or a nested provider
    // call. Keep the integration pause check even when there is no work.
    require('node-cron').schedule('* * * * *', () => forEachWorkspace(workspace => archiveGate.withShared(
        () => require('./services/invoiceDelivery').runInvoiceDeliveryJobs(), { integrations: true, deferEffects: !!workspace },
    )).catch(() => console.error('Invoice delivery worker failed.')));
    let deliveryTaskSweepRunning = false;
    const settingsJobs = () => {
        forEachWorkspace(workspace => workspace
            ? archiveGate.withShared(() => require('./saas/service').expireInvitations(workspace._id), { deferEffects: true })
            : Promise.resolve()).catch(() => console.error('Studio invitation cleanup failed.'));
        forEachWorkspace(workspace => archiveGate.withShared(() => require('./services/studioRecovery').runBackupJobs(), { deferEffects: !!workspace })).catch(() => console.error('Studio backup job failed.'));
        forEachWorkspace(workspace => archiveGate.withShared(() => require('./services/studioAutomation').runStudioAutomation(), { integrations: true, deferEffects: !!workspace })).catch(() => console.error('Studio notification job failed.'));
        if (!deliveryTaskSweepRunning) {
            deliveryTaskSweepRunning = true;
            forEachWorkspace(workspace => archiveGate.withShared(() => require('./services/quoteDeliveryTasks').reconcileQuoteDeliveryTasks(), { deferEffects: !!workspace }))
                .catch(() => console.error('Quote delivery task sync will retry.'))
                .finally(() => { deliveryTaskSweepRunning = false; });
        }
    };
    settingsJobs();
    const settingsTimer = setInterval(settingsJobs, 60000);
    settingsTimer.unref();

    // --- Google Calendar Polling ---
    const { pollGoogleCalendar } = require('./services/googleCalendarService');
    const User = require('./models/User');

    let polling = false;
    setInterval(async () => {
        if (polling) return;
        polling = true;
        try {
            await forEachWorkspace(async workspace => {
                if (commercialCalendar !== Boolean(workspace)) return;
                if (!require('./saas/entitlements').hasFeature(workspace, 'googleCalendar')) return;
                if (workspace && !['active', 'trialing'].includes(require('./saas/plans').accessStatus(workspace))) return;
                await archiveGate.withShared(async () => {
                    const filter = { googleRefreshToken: { $type: 'string', $ne: '' }, accountDisabled: { $ne: true } };
                    if (workspace) filter.studioOwner = true;
                    const users = await User.find(filter, '+googleAccessToken +googleRefreshToken');
                    for (const user of users) {
                        if (workspace && !await require('./saas/calendarConnection').activeCalendarOwner(workspace, user._id)) continue;
                        await pollGoogleCalendar(user, scopedIO);
                    }
                }, { integrations: true, deferEffects: !!workspace });
            });
        } finally { polling = false; }
    }, 60000);

});

const authRouter = express.Router();
authRouter.post('/register', async (req, res) => {
    if (process.env.SAAS_ENABLED === 'true') return res.status(409).json({ msg: 'Create a studio at /signup or use your team invitation.' });
    try {
        const { firstName, lastName, email, password } = req.body;
        let user = await User.findOne({ email });
        if (user) return res.status(400).json({ msg: "User already exists" });

        const hashedPassword = await bcrypt.hash(password, 10);
        user = new User({ firstName, lastName, email, password: hashedPassword });
        await user.save();

        const payload = { user: { id: user.id, role: user.role } };
        jwt.sign(payload, process.env.JWT_SECRET, { expiresIn: '1d' }, (err, token) => {
            if (err) throw err;
            res.status(201).json({ token, user: { id: user.id, firstName, lastName, email, role: user.role } });
        });
    } catch (error) {
        console.error(error);
        res.status(500).json({ msg: "Registration failed" });
    }
});

const { createLoginHandler } = require('./utils/adminBootstrap');
authRouter.post('/login', require('./saas/routes').authLimit, require('./saas/routes').legacyLogin, createLoginHandler({ User }));

authRouter.get('/me', auth, async (req, res) => {
    try {
        const user = await User.findById(req.user.id).select('firstName lastName email role studioOwner moduleAccess workspaceDataVersion galleryTag cloudLink leadId createdAt updatedAt');
        res.json({ ...user.toObject(), ...require('./utils/moduleAccess').accessPayload(user),
          ...(req.saas && { accountId: String(req.saas.account._id), frozen: Boolean(req.saas.account.frozen),
            workspaceRole: req.saas.membership.role, workspace: require('./saas/service').workspaceView(req.saas.workspace, req.saas.membership) }) });
    } catch (err) {
        console.error(err.message);
        res.status(500).send('Server Error');
    }
});

authRouter.put('/profile', auth, async (req, res) => {
    try {
        const updateData = parseProfileUpdate(req.body, req.user.role);
        const user = await User.findByIdAndUpdate(
            req.user.id,
            { $set: updateData },
            { new: true, runValidators: true }
        ).select('firstName lastName email role studioOwner moduleAccess workspaceDataVersion galleryTag cloudLink leadId createdAt updatedAt');
        if (!user) return res.status(404).json({ msg: "User not found" });
        res.json({ ...user.toObject(), ...require('./utils/moduleAccess').accessPayload(user) });
    } catch (err) {
        if (err.status) return res.status(err.status).json({ msg: err.message });
        console.error('Profile update failed:', err.message);
        res.status(500).json({ msg: 'Unable to update profile' });
    }
});

if (!commercialCalendar) {
    authRouter.get('/google', auth, requireAdmin, googleOAuth.start);
    authRouter.get('/google/begin', (req, res) => googleOAuth.begin(req, res));
    authRouter.get('/google/callback', (req, res) => googleOAuth.callback(req, res));
}

authRouter.post('/google/webhook', async (req, res) => {
    if (commercialCalendar) return res.sendStatus(404);
    const resourceId = req.headers['x-goog-resource-id'];
    const channelId = req.headers['x-goog-channel-id'];
    const syncState = req.headers['x-goog-resource-state'];

    console.log(`📩 Google Webhook Received: [Resource: ${resourceId}] [State: ${syncState}]`);

    if (syncState === 'sync') {
        return res.sendStatus(200); // Initial sync notification
    }

    try {
        const { pollGoogleCalendar } = require('./services/googleCalendarService');
        const user = await User.findOne({ googleResourceId: resourceId, googleWebhookId: channelId }, '+googleAccessToken +googleRefreshToken');
        if (user) {
            console.log(`🔄 Triggering Instant Sync for ${user.email} (via Webhook)`);
            await pollGoogleCalendar(user, req.app.get('io'));
        }
        res.sendStatus(200);
    } catch (error) {
        console.error('Webhook processing error:', error.message);
        res.sendStatus(500);
    }
});



app.use('/api/auth', authRouter);
if (studioMeta) app.use('/api/studio-connect', studioMeta.management);
if (commercial) app.use('/api/integrations/muse', muse.management);
app.use('/api/integrations/assistants', require('./routes/studioAssistantRoutes'));
app.use('/api/integrations/drive-backups', require('./routes/driveBackupRoutes'));
app.use('/api/integrations/gmail', gmailRoutes);
app.use('/api/integrations/whatsapp', require('./routes/whatsappRoutes'));
app.use('/api/studio/security', require('./routes/studioArchiveRoutes'));
app.use('/api/studio/security', require('./routes/studioSecurityRoutes'));
app.use('/api/studio', require('./routes/studioPreferencesRoutes'));
app.use('/api/studio', require('./routes/studioProfileRoutes'));
app.use('/api/studio', require('./routes/studioCommunicationRoutes'));
if (commercial) {
    const intake = require('./routes/enquiryForms');
    app.use('/api/enquiry-forms', intake.publicForm);
    app.use('/api/studio/settings/enquiry-form', intake.manage);
    app.post('/api/leads/:id/whatsapp-permission', auth, requireAdmin, intake.recordPermission);
    app.post('/api/leads/:id/stop-whatsapp', auth, requireAdmin, intake.stopWhatsApp);
}
app.use('/api/quotes', require('./routes/publicQuoteRoutes'));
app.use('/api/studio', require('./routes/documentCoverRoutes'));
app.use('/api/studio', require('./routes/quoteWorkflowRoutes'));
app.use('/api/studio/search', require('./routes/workspaceSearchRoutes'));
app.use('/api/studio/devices', require('./routes/studioDeviceRoutes'));
app.use('/api/studio', require('./routes/receiptRoutes'));
app.use('/api/studio', require('./routes/studioRoutes'));
app.use('/api/public-invoices', require('./routes/publicInvoiceRoutes'));
app.use('/api/webhooks', require('./routes/webhookRoutes'));
app.use('/api/chats', chatRoutes);
if (commercial) app.use('/api/team-chat', auth, requireAdmin,
    require('./middleware/requireTeamChat'), require('./routes/teamChatRoutes'));
app.use('/api/project-support', require('./routes/projectSupportRoutes'));
app.use('/api/leads', leadRoutes);
app.use('/api/gallery', galleryRoutes);
app.use('/api/finance', financeRoutes);
app.use('/api/calendar', calendarRoutes);
app.use('/api/photographers', photographerRoutes);
app.use('/api/tasks', taskRoutes);
app.use('/api/invoices', invoiceRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/google-sheets', require('./routes/googleSheetRoutes'));
app.use('/api/media', require('./routes/media'));
app.use('/api/drive-gallery', require('./routes/driveGalleryRoutes'));
app.use('/api/admin-users', require('./routes/adminUserRoutes'));
app.use('/api', require('./routes/contactRoutes'));

// --- Standalone API Configuration ---
// Root route for initial verification
app.get('/', (req, res) => {
    res.json({
        message: "🚀 Team Alpha API is running successfully!",
        version: "1.0.0",
        documentation: "/api/health"
    });
});

const PORT = process.env.PORT || 5000;
// Stop admitting new work before disconnecting the database. Otherwise even
// a routine rolling deploy can leave unexpired readers behind.
if (process.env.SAAS_ENABLED === 'true') process.once('SIGTERM', async () => {
    const timeout = setTimeout(() => process.exit(1), 25000);
    timeout.unref();
    try {
        const drained = archiveGate.startDrain();
        const closed = new Promise(resolve => io.close(resolve));
        await Promise.all([drained, closed]);
        await mongoose.disconnect();
        console.log('Studio shutdown complete. Requests and jobs drained, database disconnected.');
        process.exit(0);
    } catch {
        console.error('Studio server shutdown did not complete.');
        process.exit(1);
    }
});
server.listen(PORT, '0.0.0.0', () => {
    console.log('-------------------------------------------');
    console.log(`🚀 API Server running on port ${PORT}`);
    console.log(`🔗 CORS configured for: ${allowedOrigins.join(', ')}`);
    console.log('-------------------------------------------');
});
