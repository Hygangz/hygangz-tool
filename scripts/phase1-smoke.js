#!/usr/bin/env node
'use strict';

// Read-only smoke checks. This script never writes to Firebase or application data.
const baseUrl = (process.env.BASE_URL || 'http://127.0.0.1:10000').replace(/\/$/, '');
const checks = [
  { path: '/healthz', type: 'text' },
  { path: '/', type: 'html' },
  { path: '/api/public-notice', type: 'json' },
  { path: '/api/public-pricing', type: 'json' },
  { path: '/api/tool-settings', type: 'json' }
];

async function run() {
  let failed = 0;
  for (const check of checks) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      const response = await fetch(baseUrl + check.path, {
        method: 'GET',
        redirect: 'manual',
        signal: controller.signal,
        headers: { accept: check.type === 'json' ? 'application/json' : 'text/html,text/plain' }
      });
      const body = await response.text();
      if (!response.ok) throw new Error('HTTP ' + response.status);
      if (check.type === 'json') {
        const parsed = JSON.parse(body);
        if (!parsed || typeof parsed !== 'object') throw new Error('JSON response is not an object');
      } else if (check.type === 'html' && !/<!doctype html|<html[\s>]/i.test(body)) {
        throw new Error('Response does not look like HTML');
      } else if (check.type === 'text' && body.trim() !== 'ok') {
        throw new Error('Unexpected health response: ' + body.slice(0, 80));
      }
      console.log('PASS ' + check.path + ' (' + response.status + ')');
    } catch (error) {
      failed++;
      console.error('FAIL ' + check.path + ': ' + (error.message || error));
    } finally {
      clearTimeout(timer);
    }
  }
  console.log('\n' + (checks.length - failed) + '/' + checks.length + ' read-only checks passed.');
  if (failed) process.exitCode = 1;
}
run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
