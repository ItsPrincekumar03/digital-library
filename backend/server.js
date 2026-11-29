require('./src/config/env');
const app = require('./src/app');
const { testConnection } = require('./src/config/database');
const logger = require('./src/utils/logger');

const PORT = Number(process.env.PORT) || 5000;
const HOST = process.env.HOST || '0.0.0.0';

async function startServer() {
    // In production or cold-wake environments (like Enzonic free tier), give sleeping DB up to 3 retries (15s total)
    const isProduction = process.env.NODE_ENV === 'production';
    const retries = isProduction ? 3 : 1;
    const delayMs = 5000;

    const dbStatus = await testConnection({ retries, delayMs });

    if (!dbStatus.success) {
        logger.error('Startup aborted: could not connect to MySQL.', dbStatus.error);
        process.exit(1);
    }

    logger.info(dbStatus.message);

    app.listen(PORT, HOST, () => {
        logger.info(`Server running on http://${HOST}:${PORT}`);
    });
}

startServer();
