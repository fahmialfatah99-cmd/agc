// Must run BEFORE app modules are imported (see vitest.config.ts setupFiles).
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = 'file:./test.db';
process.env.FILE_STORAGE_PATH = './data-test/uploads';
process.env.JWT_SECRET = 'test-secret';
process.env.ENCRYPTION_KEY = '1111111111111111111111111111111111111111111111111111111111111111';
process.env.SANDBOX_MODE = 'process';
process.env.SEED_DEMO = 'false';
