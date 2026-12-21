import type { NextConfig } from 'next';
import path from 'node:path';
import app from '../next.config';

const config: NextConfig = {
  outputFileTracingRoot: path.resolve(__dirname, '..'),
  poweredByHeader: false,
  headers: app.headers,
};
export default config;
