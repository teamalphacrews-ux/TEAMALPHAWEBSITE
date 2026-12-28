const router = require("express").Router();
const {
  acceptedQuote,
  projectView,
  messages,
  saveMessage,
  assertClientChat,
} = require("../services/clientProject");
const wrap = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (error) {
    res
      .status(error.status || 503)
      .json({
        error: error.status
          ? error.message
          : "Your project could not be loaded. Please retry.",
      });
  }
};
router.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  res.set("Referrer-Policy", "no-referrer");
  next();
});
router.get(
  "/:token/project",
  wrap(async (req, res) =>
    res.json(await projectView(await acceptedQuote(req.params.token, true))),
  ),
);
router.get(
  "/:token/messages",
  wrap(async (req, res) => {
    const quote = await acceptedQuote(req.params.token);
    await assertClientChat(quote);
    res.json(await messages(quote._id, req.query?.before));
  }),
);
router.post(
  "/:token/messages",
  wrap(async (req, res) =>
    res
      .status(201)
      .json(
        await saveMessage(
          await acceptedQuote(req.params.token),
          "client",
          req.body,
        ),
      ),
  ),
);
const agreements = require('../services/projectAgreement');
router.post('/:token/contract/code', wrap(async (req, res) => {
  const { token } = req.params;
  res.json(await agreements.issueCode(await acceptedQuote(token), token, req.body));
}));
router.post('/:token/contract/sign', wrap(async (req, res) => {
  const { token } = req.params;
  res.json(await agreements.sign(await acceptedQuote(token), token, req.body));
}));
router.post('/:token/planner', wrap(async (req, res) => {
  const quote = await acceptedQuote(req.params.token, true);
  await assertClientChat(quote);
  res.json(await require('../services/weddingPlanner').submit(quote, req.body));
}));
router.post('/:token/crew-brief', wrap(async (req, res) => {
  res.json(await require('../services/crewBrief').read(req.params.token, req.body?.proof));
}));
module.exports = router;
