import { defineConfig } from 'astro/config';
import react from '@astrojs/react';

// The availability/admin backend the admin and availability pages call (see src/services/*Api.ts).
const API_ORIGIN = (process.env.PUBLIC_AVAILABILITY_API_BASE_URL || 'https://1hybk78wc9.execute-api.ap-southeast-1.amazonaws.com').replace(/\/+$/, '');

// Google Analytics 4 (GoogleAnalytics.astro), per Google's CSP guidance for gtag.js. A wildcard
// only matches subdomains, so the bare hosts are listed too: gtag.js sends page views to
// https://analytics.google.com/g/collect.
const GOOGLE_ANALYTICS = [
  'https://*.googletagmanager.com',
  'https://*.google-analytics.com',
  'https://analytics.google.com',
  'https://*.analytics.google.com',
];

export default defineConfig({
  integrations: [react()],
  site: 'https://www.ceylonsharks.com',
  build: {
    // CSS as files, never inline <style>: Astro then adds no style hashes to the CSP, which
    // keeps 'unsafe-inline' working for the style="..." attributes React renders on the server.
    inlineStylesheets: 'never',
  },
  security: {
    // A Content-Security-Policy <meta> on every page (GitHub Pages can't send headers).
    // Scripts are strict: Astro hashes its own inline scripts; otherwise only this site and Google's tag.
    csp: {
      directives: [
        "default-src 'self'",
        `connect-src 'self' ${API_ORIGIN} ${GOOGLE_ANALYTICS.join(' ')}`,
        // blob: and data: for the admin panel's photo previews; Unsplash for placeholder player photos.
        `img-src 'self' data: blob: https://images.unsplash.com ${GOOGLE_ANALYTICS.join(' ')}`,
        "font-src 'self' https://fonts.gstatic.com",
        "object-src 'none'",
        "base-uri 'self'",
        "form-action 'self'",
      ],
      scriptDirective: {
        resources: ["'self'", 'https://*.googletagmanager.com'],
      },
      styleDirective: {
        resources: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
      },
    },
  },
});
