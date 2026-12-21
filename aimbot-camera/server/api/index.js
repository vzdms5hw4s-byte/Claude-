import { createApi } from '../lib/api.js';
import { store } from '../lib/store.js';
export const config = { maxDuration: 30 };
export default { fetch: createApi({ store, env: process.env }) };
