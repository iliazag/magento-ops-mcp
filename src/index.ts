#!/usr/bin/env node
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { loadConfig } from './config.js';
import { createServer } from './server.js';

// stdout carries the MCP protocol, so everything for people goes to stderr.
try {
  const config = loadConfig();
  const { protocol, hostname } = new URL(config.baseUrl);
  if (protocol === 'http:' && !['localhost', '127.0.0.1', '[::1]'].includes(hostname)) {
    console.error('Warning: MAGENTO_BASE_URL uses http, so credentials and customer data are sent unencrypted.');
  }
  const handle = serveStdio(() => createServer(config));
  process.once('SIGINT', () => void handle.close());
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
