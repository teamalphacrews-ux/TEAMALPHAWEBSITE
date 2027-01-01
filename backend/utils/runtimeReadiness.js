function createRuntimeReadiness({
    connect,
    getConnectionState,
    models,
    logger = console,
    release,
    environment = process.env.NODE_ENV || 'production',
}) {
    let initialized = false;
    let initialization;
    const isReady = () => initialized && getConnectionState() === 1;

    function initialize(startWorkers = () => {}) {
        if (!initialization) {
            initialization = (async () => {
                let phase = 'connect';
                try {
                    await connect();
                    if (getConnectionState() !== 1) throw new Error('Database unavailable');
                    // createIndexes adds declared indexes; it never removes existing indexes.
                    // Await every model before admitting requests or starting delivery jobs.
                    for (const model of models) {
                        phase = /^[A-Za-z][A-Za-z0-9]{0,64}$/.test(model.modelName || '') ? 'indexes ' + model.modelName : 'indexes';
                        await model.createIndexes();
                    }
                    phase = 'workers';
                    if (getConnectionState() !== 1) throw new Error('Database unavailable');
                    await startWorkers();
                    initialized = true;
                    return isReady();
                } catch (error) {
                    initialized = false;
                    // Never expose URI, document values or raw driver output.
                    const code = Number.isSafeInteger(error?.code) ? error.code : 'unavailable';
                    const limit = code === 8000 && /collection(?:s)? (?:limit|quota)|\d+ collections? (?:of|out of|allowed)|maximum (?:number of |\d+ )?collections|cannot create a new collection/i.test(String(error?.errmsg || error?.message || ''));
                    logger.error('Studio API initialization failed during ' + phase + ' (code ' + code +
                        (limit ? ', collection capacity' : '') + '). Verify database access and index configuration.');
                    return false;
                }
            })();
        }
        return initialization;
    }

    function health(_req, res) {
        const ready = isReady();
        res.set('Cache-Control', 'no-store');
        if (/^[0-9a-f]{40}$/.test(release)) res.set('X-Studio-Release', release.slice(0, 12));
        return res.status(ready ? 200 : 503).json({
            status: ready ? 'Online' : 'Unavailable',
            ready,
            environment,
            database: getConnectionState() === 1 ? 'Connected' : 'Disconnected',
            timestamp: new Date().toISOString(),
        });
    }

    function requireReady(_req, res, next) {
        if (isReady()) return next();
        res.set('Cache-Control', 'no-store');
        res.set('Retry-After', '30');
        return res.status(503).json({
            error: 'Studio services are temporarily unavailable. Please retry shortly.',
            ready: false,
        });
    }

    return { initialize, isReady, health, requireReady };
}

module.exports = { createRuntimeReadiness };
