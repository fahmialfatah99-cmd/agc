import { startMockLlm } from './helpers/mock-llm.js';

const port = parseInt(process.env.MOCK_PORT ?? '4599', 10);
startMockLlm(port).then(() => console.log(`mock LLM on :${port}`));
