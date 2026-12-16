// Only initialise the isolated container created by the Studio OS checks job.
const { MongoClient } = require('mongoose').mongo;
const { setTimeout: wait } = require('node:timers/promises');

async function start() {
  if (process.env.GITHUB_ACTIONS !== 'true') throw new Error('Only available in GitHub Actions.');
  const host = '127.0.0.1:27017';
  const client = new MongoClient('mongodb://' + host, { directConnection: true, serverSelectionTimeoutMS: 30000 });
  try {
    await client.connect();
    const admin = client.db('admin');
    const options = await admin.command({ getCmdLineOpts: 1 });
    if (options.parsed?.replication?.replSet !== 'studioCI') throw new Error('Unexpected test database.');
    await admin.command({ replSetInitiate: { _id: 'studioCI', members: [{ _id: 0, host }] } });
    for (let check = 0; check < 60; check++) {
      if ((await admin.command({ hello: 1 })).isWritablePrimary) return;
      await wait(500);
    }
    throw new Error('Test database did not elect a primary.');
  } finally {
    await client.close();
  }
}
start().catch(error => { console.error(error.message); process.exitCode = 1; });
