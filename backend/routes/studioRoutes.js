const express = require("express");
const bcrypt = require("bcryptjs");
const Quotation = require("../models/Quotation");
const AssetRecord = require("../models/AssetRecord");
const StudioConfig = require("../models/StudioConfig");
const Lead = require("../models/Lead");
const User = require("../models/User");
const Finance = require("../models/Finance");
const Invoice = require("../models/Invoice");
const auth = require("../middleware/auth");
const requireAdmin = require("../middleware/requireAdmin");
const validate = require("../utils/studioRecords");
const modules = require('../utils/moduleAccess');
const { protectQuoteReminders, protectReminderDefaults } = require('../saas/reminderAccess');
const { currentWorkspace } = require('../saas/tenantContext');
const { hasFeature } = require('../saas/entitlements');
const router = express.Router();
router.use(auth, requireAdmin);
const wrap = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (error) {
    if (require('../saas/recordLimits').sendLimit(res, error)) return;
    res
      .status(
        error.status ||
          (error.code === 11000
            ? 409
            : error.name === "ValidationError" || error.name === "CastError"
              ? 400
              : 500),
      )
      .json({
        ...(error.code === 'PLAN_UPGRADE_REQUIRED' && { code: error.code, feature: error.feature, requiredPlan: error.requiredPlan }),
        error: error.status
          ? error.message
          : error.code === 11000
            ? "A record with this email already exists"
            : "Unable to complete this operation",
      });
  }
};
const project = async (id) => {
  if (id && !(await Lead.exists({ _id: id })))
    throw Object.assign(new Error("Project not found"), { status: 400 });
};
const uniqueClientEmail = async (email, id) => {
  const pattern = email.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const filter = {
    email: new RegExp("^" + pattern + "$", "i"),
    ...(id ? { _id: { $ne: id } } : {}),
  };
  if (await User.exists(filter))
    throw Object.assign(
      new Error("A client account already exists with this email"),
      { status: 409 },
    );
};
const notFound = () =>
  Object.assign(new Error("Record not found"), { status: 404 });
function authorizeQuoteDeliveryTasks(values, user, current = false) {
  if (values.autoCreateDeliveryTasks === undefined || modules.hasModule(user, "production")) return;
  if (values.autoCreateDeliveryTasks !== current)
    throw Object.assign(new Error("Production access is required to change automatic delivery tasks."), { status: 403 });
  delete values.autoCreateDeliveryTasks;
}
const payments = require('../services/paymentReconciliation');
const canMatch = user => ['finance', 'enquiries', 'invoices'].every(id => modules.hasModule(user, id));
router.post(
  "/booking-payments/:id/reconcile",
  wrap(async (req, res) => {
    if (!canMatch(req.user) || (req.saas && !['owner', 'admin'].includes(req.workspaceRole)))
      return res.status(403).json({ error: 'Finance, Enquiries and Invoices write access is required.' });
    const result = await payments.reconcilePayment(req.params.id, req.body, req.user.id);
    res.json(result);
  }),
);
router.patch(
  "/booking-payments/:id",
  wrap(async (req, res) => {
    const values = validate.bookingPayment(req.body);
    const filter = { _id: req.params.id, status: "Converted" };
    if (req.body.updatedAt) filter.updatedAt = new Date(req.body.updatedAt);
    const record = await Lead.findOneAndUpdate(
      filter,
      { $set: values },
      { new: true, runValidators: true },
    ).select("name totalAmount depositAmount paymentStatus status");
    if (!record && filter.updatedAt)
      return res.status(409).json({ error: 'This booking changed. Reload Finance before recording a payment.' });
    if (!record) throw notFound();
    res.json(record);
  }),
);
const crewPayments = require('../services/crewPayments');
router.get('/finance/crew', wrap(async (req, res) => res.json(await crewPayments.choices(req))));
router.post('/finance/crew', wrap(async (req, res) => res.status(201).json(await crewPayments.addFee(req))));
router.put('/finance/crew/:id', wrap(async (req, res) => res.json(await crewPayments.reviseFee(req))));
router.post('/finance/crew/:id/payments', wrap(async (req, res) => res.json(await crewPayments.recordPayout(req))));
router.get(
  "/finance",
  wrap(async (req, res) => {
    const matching = canMatch(req.user);
    const showProjects = modules.hasModule(req.user, 'projects');
    const crewAccess = crewPayments.canView(req.user);
    const entriesQuery = Finance.find().sort({ date: -1 });
    if (crewAccess) entriesQuery.select('+crewFeeId +crewFee');
    const [leads, invoices, entries] = await Promise.all([
      modules.hasModule(req.user,'enquiries') ? Lead.find()
        .select("name status totalAmount depositAmount paymentStatus eventDate updatedAt" + (matching ? " studioProjectId contactId" : ""))
        .lean() : [],
      modules.hasModule(req.user,'invoices') ? Invoice.find()
        .select("clientName invoiceDate total advancePaid status documentStatus dueDate paymentScheduleEnabled paymentSchedule currency documentNumber title editVersion" +
          (matching ? " taxAmount leadId studioProjectId contactId updatedAt" : ""))
        .sort({ invoiceDate: -1 })
        .lean() : [],
      (matching ? entriesQuery.select('+paymentInvoiceId +paymentBookingId') : entriesQuery).lean(),
    ]);
    const matches = matching && payments.matchPayments(leads, invoices, entries,
      showProjects && hasFeature(currentWorkspace(), 'financeReports'));
    if (matching) {
      if (showProjects) {
        const byBooking = new Map(leads.map(lead => [String(lead._id), lead.studioProjectId]));
        for (const row of matches) row.projectId = byBooking.get(row.bookingId);
      }
      for (const record of [...leads, ...invoices]) {
        delete record.contactId;
        delete record.leadId;
        if (!showProjects) delete record.studioProjectId;
      }
      for (const entry of entries) {
        if (entry.paymentInvoiceId || entry.paymentBookingId) entry.matchedReceipt = true;
        delete entry.paymentInvoiceId;
        delete entry.paymentBookingId;
      }
    }
    for (const entry of entries) {
      if (!showProjects) delete entry.studioProjectId;
      if (!crewAccess) {
        delete entry.crewFeeId;
        delete entry.crewFee;
      }
    }
    res.json({ leads, invoices, entries, ...(matching && { matches }) });
  }),
);
router.post(
  "/ledger",
  wrap(async(req,res)=>{
    const values=validate.ledger(req.body);
    if(values.studioProjectId&&!await require('../models/StudioProject').exists({_id:values.studioProjectId}))throw Object.assign(new Error('Project not found'),{status:400});
    res.status(201).json(await Finance.create(values));
  }),
);
router.put(
  "/ledger/:id",
  wrap(async (req, res) => {
    const values = validate.ledger(req.body);
    if(values.studioProjectId&&!await require('../models/StudioProject').exists({_id:values.studioProjectId}))throw Object.assign(new Error('Project not found'),{status:400});
    if (values.type !== "expense")
      throw Object.assign(
        new Error("An expense cannot change transaction type"),
        { status: 400 },
      );
    const result = await Finance.findOneAndUpdate(
      { _id: req.params.id, type: "expense", crewFeeId: null },
      { $set: values },
      { new: true, runValidators: true },
    );
    if (!result) throw notFound();
    res.json(result);
  }),
);
router.delete(
  "/ledger/:id",
  wrap(async (req, res) => {
    const result = await require('../services/studioRecovery').recoverableDelete({ Model: Finance, filter: { _id: req.params.id, type: 'expense', crewFeeId: null }, actorId: req.user.id });
    if (!result) throw notFound();
    res.json({ removed: true });
  }),
);
router.get(
  "/settings",
  wrap(async (req, res) =>
    res.json(
      (await StudioConfig.findOne({ key: "studio" })) || new StudioConfig(),
    ),
  ),
);
router.put(
  "/settings",
  wrap(async (req, res) => {
    if (req.body?.security !== undefined || req.body?.backups !== undefined)
      await require('../services/studioSecurity').assertOwner(req.user.id);
    const modules = require('../utils/moduleAccess');
    let values;
    if (!modules.hasFullAccess(req.user)) {
      const allowed = new Set(['studioName','legalName','gstin','profilePhotoUrl','logoUrl','whatsappNumber','whatsappMessage','instagramUrl','facebookUrl','email','phone','website','address','coverImage','colorTheme','fontTheme']);
      if (!req.body || Object.keys(req.body).some(key => !allowed.has(key))) return res.status(403).json({ error: 'Scoped settings access can change studio profile and branding only.' });
      const existing = await StudioConfig.findOne({ key: 'studio' }) || new StudioConfig();
      // Scoped profile updates cannot change payment details. Skip validating
      // legacy values that these users cannot see or correct.
      const parsed = validate.settings({ ...(existing.toObject?.() || existing), ...req.body, upiId: undefined, bankDetails: undefined });
      values = Object.fromEntries(Object.entries(parsed).filter(([key]) => Object.hasOwn(req.body, key)));
    } else {
      const { quotePresets, ...settings } = validate.settings(req.body);
      const presetUpdates = Object.entries(quotePresets || {}).map(([group, list]) => [`quotePresets.${group}`, list]);
      values = { ...settings, ...Object.fromEntries(presetUpdates) };
      // The personal time zone picker does not edit the studio’s time zone.
      if (currentWorkspace()) delete values.timezone;
      if (values.automation && (!hasFeature(currentWorkspace(), 'quoteReminders') || !hasFeature(currentWorkspace(), 'paymentReminders'))) {
        const previous = await StudioConfig.findOne({ key: 'studio' }, 'automation');
        protectReminderDefaults(values, previous?.automation);
      }
    }
    // The editor saves the full template array. A second browser editing an
    // older copy must not overwrite a teammate's newly saved template.
    const filter = { key: "studio" };
    if (currentWorkspace() && values.productionDefaults && typeof req.body.updatedAt === "string")
      filter.updatedAt = new Date(req.body.updatedAt);
    const saved = await StudioConfig.findOneAndUpdate(
      filter,
      { $set: values },
      { upsert: !filter.updatedAt, new: true, runValidators: true },
    );
    if (!saved) return res.status(409).json({ error: "Studio settings changed. Reload before editing production templates." });
    res.json(saved);
  }),
);
router.get(
  "/clients",
  wrap(async (req, res) =>
    res.json(
      await User.find({ role: "client" })
        .select("firstName lastName email leadId cloudLink createdAt updatedAt")
        .populate(
          "leadId",
          "name status eventDate eventType eventLocation totalAmount paymentStatus",
        )
        .sort({ createdAt: -1 }),
    ),
  ),
);
router.post(
  "/clients",
  wrap(async (req, res) => {
    const values = validate.client(req.body, true);
    await project(values.leadId);
    await uniqueClientEmail(values.email);
    const password = await bcrypt.hash(values.password, 10);
    const user = await User.create({ ...values, password, role: "client" });
    res.status(201).json({
      _id: user._id,
      firstName: user.firstName,
      lastName: user.lastName,
      email: user.email,
      leadId: user.leadId,
      cloudLink: user.cloudLink,
      createdAt: user.createdAt,
    });
  }),
);
router.patch(
  "/clients/:id",
  wrap(async (req, res) => {
    const values = validate.client(req.body);
    await uniqueClientEmail(values.email, req.params.id);
    await project(values.leadId);
    const user = await User.findOneAndUpdate(
      { _id: req.params.id, role: "client" },
      { $set: values },
      { new: true, runValidators: true },
    )
      .select("firstName lastName email leadId cloudLink createdAt updatedAt")
      .populate(
        "leadId",
        "name status eventDate eventType eventLocation totalAmount paymentStatus",
      );
    if (!user) throw notFound();
    res.json(user);
  }),
);
router.get(
  "/quotations",
  wrap(async (req, res) =>
    res.json(
      await Quotation.find()
        .populate("lead", "name email eventDate")
        .sort({ updatedAt: -1 }),
    ),
  ),
);
router.post(
  "/quotations",
  wrap(async (req, res) => {
    if (["Sent", "Accepted"].includes(req.body?.status)) throw Object.assign(new Error("Use Share for client review. Acceptance is recorded from the client link."), { status: 400 });
    const studio = await StudioConfig.findOne({ key: "studio" }) || {};
    const { quoteDefaults, clientLinkOptions } = require("../utils/documentDefaults");
    const { invoiceIssuer } = require("../utils/invoiceBranding");
    const values = validate.quotation({ ...quoteDefaults(studio, req.body.issueDate || new Date()), ...req.body });
    protectQuoteReminders(values);
    authorizeQuoteDeliveryTasks(values, req.user);
    if (values.discountPaise > 0) await require('../services/studioSecurity').assertPermission(req.user.id, 'discounts');
    if (["Sent", "Accepted"].includes(values.status))
      throw Object.assign(
        new Error(
          "Use Share for client review. Acceptance is recorded from the client link.",
        ),
        { status: 400 },
      );
    if (!require('../utils/moduleAccess').hasModule(req.user, 'invoices')) values.autoCreateInvoice = false;
    await require("./quoteWorkflowRoutes").references(values);
    const create = async session => {
      const documentNumber = values.documentNumber || await require("../services/documentNumbering").nextDocumentNumber("quotation", studio, values.issueDate, Quotation, session);
      const draft = {
        ...values,
        documentNumber,
        issuer: values.issuer || invoiceIssuer(studio),
        clientLinkOptions: clientLinkOptions(studio),
        issueDate: values.issueDate || new Date().toISOString().slice(0,10),
        timeline: [{kind:"created",message:"Draft quote created.",at:new Date()}],
        history: [
          {
            revision: 1,
            status: values.status,
            totalPaise: values.totalPaise,
            changedAt: new Date(),
          },
        ],
      };
      const quote = session ? (await Quotation.create([draft], { session }))[0] : await Quotation.create(draft);
      await require("../services/enquiryPipeline").syncQuote(quote, session);
      return quote;
    };
    res.status(201).json(currentWorkspace() ? await Quotation.db.transaction(create) : await create());
  }),
);
router.put(
  "/quotations/:id",
  wrap(async (req, res) => {
    let previous, draftFilter;
    let input = req.body;
    if (req.museDraft) {
      previous = await Quotation.findById(req.params.id);
      if (!previous) throw notFound();
      draftFilter = await require('../services/muse/documentReview').editable('quote', previous, req.body);
      // The assistant accepts a partial edit. Preserve recipient, references,
      // issuer and settings when passing through the full native validator.
      input = require('./quoteWorkflowRoutes').valuesFromQuote(previous, req.body);
    }
    const values = validate.quotation(input);
    if (["Sent", "Accepted"].includes(values.status))
      throw Object.assign(
        new Error(
          "Use Share for client review. Acceptance is recorded from the client link.",
        ),
        { status: 400 },
      );
    if (!require('../utils/moduleAccess').hasModule(req.user, 'invoices')) values.autoCreateInvoice = false;
    // Atomic revision guard prevents one editor from overwriting another's saved proposal.
    if (!Number.isSafeInteger(req.body.revision))
      throw Object.assign(new Error("A revision is required"), { status: 400 });
    previous ||= await Quotation.findById(req.params.id);
    if (!previous) throw notFound();
    protectQuoteReminders(values, previous);
    authorizeQuoteDeliveryTasks(values, req.user, previous.autoCreateDeliveryTasks === true);
    await require("./quoteWorkflowRoutes").references(values);
    if (previous.discountType !== values.discountType || Number(previous.discountValue || 0) !== Number(values.discountValue || 0) || Number(previous.discountPaise || 0) !== Number(values.discountPaise || 0))
      await require('../services/studioSecurity').assertPermission(req.user.id, 'discounts');
    const quote = await Quotation.findOneAndUpdate(
      {
        _id: req.params.id,
        revision: req.body.revision,
        status: { $ne: "Accepted" },
        acceptedAt: {$exists:false},
        ...draftFilter,
      },
      {
        $set: {
          ...values,
          status: ["Archived","Cancelled","Declined"].includes(values.status) ? values.status : "Draft",
        },
        $unset: { shareToken: 1, shareTokenHash: 1, sharedAt: 1, expiredNotifiedAt:1 },
        $inc: { revision: 1 },
        $push: {
          timeline: {kind:"revised",message:"Quotation revised.",at:new Date()},
          history: {
            $each: [
              {
                revision: req.body.revision + 1,
                status: values.status,
                totalPaise: values.totalPaise,
                changedAt: new Date(),
              },
            ],
            $slice: -30,
          },
        },
      },
      { new: true, runValidators: true },
    );
    if (!quote)
      throw Object.assign(
        new Error("This quotation changed. Refresh and try again."),
        { status: 409 },
      );
    await require("../services/enquiryPipeline").syncQuote(quote);
    res.json(quote);
  }),
);

router.get(
  "/assets",
  wrap(async (req, res) =>
    res.json(
      await AssetRecord.find({ archived: false })
        .populate("lead", "name eventDate")
        .sort({ updatedAt: -1 }),
    ),
  ),
);
router.post(
  "/assets",
  wrap(async (req, res) => {
    const values = validate.asset(req.body);
    await require("./quoteWorkflowRoutes").references(values);
    res.status(201).json(await AssetRecord.create(values));
  }),
);
router.put(
  "/assets/:id",
  wrap(async (req, res) => {
    const values = validate.asset(req.body);
    await require("./quoteWorkflowRoutes").references(values);
    const previous = await AssetRecord.findOne({
      _id: req.params.id,
      archived: false,
    });
    if (
      previous &&
      previous.backupStatus === "Verified" &&
      values.backupStatus === "Verified" &&
      values.storageLocation === previous.storageLocation &&
      values.backupLocation === previous.backupLocation
    )
      values.verifiedAt = previous.verifiedAt;
    const record = await AssetRecord.findOneAndUpdate(
      { _id: req.params.id, archived: false },
      { $set: values },
      { new: true, runValidators: true },
    );
    if (!record) throw notFound();
    res.json(record);
  }),
);
router.delete(
  "/assets/:id",
  wrap(async (req, res) => {
    await require('../services/studioSecurity').assertPermission(req.user.id, 'deletion');
    const record = await AssetRecord.findOneAndUpdate(
      { _id: req.params.id, archived: false },
      { $set: { archived: true } },
      { new: true },
    );
    if (!record) throw notFound();
    res.json({ archived: true });
  }),
);
module.exports = router;
