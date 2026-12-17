const { SupportAudit, SupportIssue, DAY, keys } = require('./supportCore');

async function metrics(req, now = new Date()) {
  keys(req.query, []);
  await SupportAudit.create({
    actor: req.operator.actorId,
    action: 'metrics.read',
    target: '30d',
    outcome: 'aggregate',
  });
  const count = (condition) => ({ $sum: { $cond: [condition, 1, 0] } });
  const urgent = { $eq: ['$priority', 'urgent'] };
  const routine = { $eq: ['$priority', 'normal'] };
  const resolved = {
    $and: [routine, { $in: ['$resolution', ['verified', 'confirmed']] }, { $not: ['$submittedAt'] }],
  };
  const [result] = await SupportIssue.aggregate([
    { $match: { createdAt: { $gte: new Date(+now - 30 * DAY) } } },
    {
      $group: {
        _id: null,
        routine: count(routine),
        urgent: count(urgent),
        resolved: count(resolved),
        verified: count({ $and: [resolved, { $eq: ['$resolution', 'verified'] }] }),
        confirmed: count({ $and: [resolved, { $eq: ['$resolution', 'confirmed'] }] }),
        repeat: count('$repeat'),
        failedRepairs: count('$failedRepair'),
        abandoned: count({
          $and: [
            { $eq: ['$resolution', ''] },
            { $not: ['$submittedAt'] },
            { $lt: ['$lastActivity', new Date(+now - DAY)] },
          ],
        }),
        escalated: count('$firstEligibleAt'),
        tickets: count('$submittedAt'),
        meanEscalationSeconds: { $avg: { $divide: [{ $subtract: ['$firstEligibleAt', '$createdAt'] }, 1000] } },
        satisfactionPositive: count('$satisfaction'),
        satisfactionTotal: count({ $in: ['$satisfaction', [true, false]] }),
      },
    },
    { $unset: '_id' },
  ]).option({ maxTimeMS: 5000 });
  return (
    result || {
      routine: 0,
      urgent: 0,
      resolved: 0,
      verified: 0,
      confirmed: 0,
      repeat: 0,
      failedRepairs: 0,
      abandoned: 0,
      escalated: 0,
      tickets: 0,
      meanEscalationSeconds: null,
      satisfactionPositive: 0,
      satisfactionTotal: 0,
    }
  );
}
module.exports = { metrics };
