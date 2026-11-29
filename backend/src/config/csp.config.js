'use strict';

// Module 27 SEC-02 — Reader-compatible Content Security Policy.
// Module 30.5.5.4 — Google Identity Services (GIS) CSP alignment.
//
// Official Google Identity Services requirements:
//  - script-src: 'self' https://accounts.google.com/gsi/client
//  - style-src:  'self' 'unsafe-inline' https://accounts.google.com/gsi/style
//                (GIS dynamically injects button layout/hover styles and fetches gsi/style)
//  - frame-src:  'self' blob: https://accounts.google.com/gsi/
//  - connect-src:'self' https://accounts.google.com/gsi/ https://oauth2.googleapis.com
//
// In development and production, helmet applies these strict scoped directives.

const DIRECTIVES = {
    defaultSrc: ["'self'"],
    scriptSrc: ["'self'", "https://accounts.google.com/gsi/client", "https://accounts.google.com"],
    scriptSrcAttr: ["'none'"],
    styleSrc: ["'self'", "'unsafe-inline'", "https://accounts.google.com/gsi/style"],
    imgSrc: ["'self'", 'blob:', 'data:'],
    fontSrc: ["'self'"],
    connectSrc: ["'self'", "https://accounts.google.com/gsi/", "https://oauth2.googleapis.com"],
    workerSrc: ["'self'", 'blob:'],
    frameSrc: ["'self'", 'blob:', "https://accounts.google.com/gsi/", "https://accounts.google.com"],
    mediaSrc: ["'none'"],
    objectSrc: ["'none'"],
    frameAncestors: ["'none'"],
    baseUri: ["'self'"],
    formAction: ["'self'"],
    upgradeInsecureRequests: [],
};

/**
 * Returns a Helmet-compatible contentSecurityPolicy options object.
 *
 * @param {boolean} isProduction
 * @returns {object}
 */
function buildCspConfig(isProduction) {
    if (!isProduction) {
        // Development: enforce but allow localhost API calls and relaxed
        // upgrade-insecure-requests (HTTP is acceptable locally).
        const devDirectives = {
            ...DIRECTIVES,
            upgradeInsecureRequests: null, // do not set in dev (HTTP is fine)
        };
        return {
            directives: devDirectives,
            reportOnly: false, // enforce even in dev to catch violations early
        };
    }

    return {
        directives: DIRECTIVES,
        reportOnly: false,
    };
}

module.exports = { buildCspConfig };