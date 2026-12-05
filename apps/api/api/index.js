// Vercel serverless function: every path is rewritten here (vercel.json) and handed to the compiled Nest app.
// `npm run build:api` (the Vercel build command) produces ../dist/serverless.js before this function is bundled.
module.exports = require('../dist/serverless').default;
